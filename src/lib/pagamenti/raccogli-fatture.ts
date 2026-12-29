'use client';

/**
 * L'ELENCO DELLE FATTURE, CHIESTO IN BLOCCO.
 *
 * Ogni riga di pagamento ha bisogno del proprio elenco, e lo chiedeva da sé: una richiesta
 * al server per riga, ognuna con le sue letture sul database. Qui le richieste nate nello
 * stesso giro partono insieme con `pagamento_ids`; chi chiama continua a chiedere UN
 * pagamento e a ricevere le SUE righe.
 *
 * Qui stanno la coda, i blocchi, la distribuzione delle risposte e il log. La `fetch` no: la
 * passa `scarico-fattura.ts`, accanto al contratto della route, dove era già ed è già
 * dichiarata nei lock sul traffico di rete.
 *
 * ⚠️ NESSUNA CACHE. La coda vive fino alla spedizione e basta: chi chiede di nuovo, rilegge.
 * Una fattura appena emessa deve comparire al montaggio successivo.
 *
 * ─── PERCHÉ `queueMicrotask` E NON `setTimeout(0)` ───────────────────────────
 * React esegue tutti gli effetti di uno stesso commit in un unico passaggio sincrono, e un
 * microtask non può infilarsi in mezzo: le righe montate insieme finiscono per costruzione
 * nello stesso blocco, StrictMode compreso. `setTimeout(0)` non aggiungerebbe niente a
 * questa garanzia, e in più è un orologio: con i timer finti dei test (o rallentato in una
 * scheda in secondo piano) la richiesta resterebbe ferma in coda.
 */

import { logClient, nomeErrore } from '@/lib/logging/client';
import type { FatturaScaricabile } from '@/lib/pagamenti/scarico-fattura';

/** Il tetto della route: `pagamento_ids` accetta da 1 a 50 id. */
const MASSIMO_ID_PER_RICHIESTA = 50;

/** La GET dell'elenco: `quali` è `pagamento_id=…` oppure `pagamento_ids=…`, già codificato. */
export type ChiediElenco = (quali: string, userId: string) => Promise<Response>;

export type LeggiFatture = (pagamentoId: string, userId: string) => Promise<FatturaScaricabile[]>;

interface Attesa {
    risolvi: (righe: FatturaScaricabile[]) => void;
    rifiuta: (errore: Error) => void;
}

/** Un pagamento e tutti quelli che, in questo giro, ne aspettano le righe. */
type Voce = [pagamentoId: string, attese: Attesa[]];

/**
 * La coda davanti a una `chiedi`.
 *
 * La funzione che torna dà le righe di `fattura/list` per un pagamento, non filtrate. Rifiuta
 * quando l'elenco non è stato letto (errore HTTP, rete, pagamento negato o assente dalla
 * risposta): «non letto» non è «nessuna fattura». La riga in `app_log` è GIÀ scritta qui, una
 * per richiesta: il chiamante non la ripete.
 */
export function creaRaccoltaFatture(chiedi: ChiediElenco): LeggiFatture {
    /** utente → pagamento → chi aspetta. L'utente separa i blocchi: viaggia in `x-user-id`. */
    let coda = new Map<string, Map<string, Attesa[]>>();

    const spedisci = () => {
        const giro = coda;
        coda = new Map();
        for (const [userId, perPagamento] of giro) {
            const voci: Voce[] = [...perPagamento];
            for (let i = 0; i < voci.length; i += MASSIMO_ID_PER_RICHIESTA) {
                void leggiBlocco(chiedi, userId, voci.slice(i, i + MASSIMO_ID_PER_RICHIESTA));
            }
        }
    };

    return (pagamentoId, userId) => new Promise((risolvi, rifiuta) => {
        if (coda.size === 0) queueMicrotask(spedisci);
        const perPagamento = coda.get(userId) ?? new Map<string, Attesa[]>();
        coda.set(userId, perPagamento);
        const attese = perPagamento.get(pagamentoId) ?? [];
        perPagamento.set(pagamentoId, attese);
        attese.push({ risolvi, rifiuta });
    });
}

function nonLetto(motivo: string): void {
    logClient({ livello: 'warn', evento: 'fetch', messaggio: `fattura-elenco-non-letto: ${motivo}` });
}

function rifiutaTutti(voci: Voce[], motivo: string): void {
    nonLetto(motivo);
    for (const [, attese] of voci) {
        for (const a of attese) a.rifiuta(new Error('fattura-elenco-non-letto'));
    }
}

/**
 * Gli stati per cui un blocco si ripete voce per voce, una volta sola. 500: una sola verifica
 * non riuscita fa cadere tutta la risposta, e le righe sane non devono perdere i comandi. 400:
 * la route di prima non conosce `pagamento_ids` (scheda nuova e server vecchio, durante un
 * rilascio o un ritorno indietro). Sugli altri (sessione, ritmo, servizio giù) insistere non aiuta.
 */
const RIPROVA_VOCE_PER_VOCE: ReadonlySet<number> = new Set([400, 500]);

async function leggiBlocco(chiedi: ChiediElenco, userId: string, voci: Voce[]): Promise<void> {
    try {
        // Con un pagamento solo la richiesta è quella di sempre, risposta compresa.
        const solo = voci.length === 1 ? voci[0][0] : null;
        const quali = solo !== null
            ? `pagamento_id=${encodeURIComponent(solo)}`
            : `pagamento_ids=${voci.map(([id]) => encodeURIComponent(id)).join(',')}`;
        const res = await chiedi(quali, userId);
        if (solo === null && RIPROVA_VOCE_PER_VOCE.has(res.status)) {
            logClient({ livello: 'warn', evento: 'fetch', messaggio: `fattura-elenco-in-blocco-non-letto: http-${res.status}` });
            await Promise.all(voci.map((voce) => leggiBlocco(chiedi, userId, [voce])));
            return;
        }
        if (!res.ok) {
            // IL CODICE VA NEL MESSAGGIO, NON NEL CAMPO `stato`, ED È UNA SCELTA.
            // Dichiarare `stato` significa consegnare il livello a `livelloFetch`
            // (`client.ts`), che per ogni 4xx fuori da {408,409,413,429} risponde
            // `null`, cioè NON SPEDIRE: un 403 o un 404 di questa route non
            // produrrebbe nessuna riga. E dall'altro lato non ne produce comunque —
            // `with-route.ts` manda 401/403/404 a `info`, «mai in tabella». Delle
            // due l'una: o il codice sta qui dentro, o di questo guasto non resta
            // traccia da nessuna parte mentre al genitore i comandi della fattura
            // spariscono in silenzio. Non è il rumore che quella politica tiene
            // fuori (una sessione scaduta su una fetch qualunque): è UNA route
            // nostra, chiamata sui pagamenti che l'utente sta già guardando.
            // Sul 5xx questa riga si affianca a quella del patch di `fetch`, che
            // quel livello lo spedisce da sé: due righe, e dicono cose diverse —
            // il patch dice «la richiesta è andata male», questa dice «al genitore
            // i comandi della fattura sono spariti dallo schermo».
            rifiutaTutti(voci, `http-${res.status}`);
            return;
        }

        const corpo = (await res.json()) as { success?: boolean; data?: unknown; negati?: unknown } | null;
        const dati = corpo?.success ? corpo.data : undefined;
        const perId = (solo !== null
            ? { [solo]: dati }
            : dati && typeof dati === 'object' && !Array.isArray(dati) ? dati : {}) as Record<string, unknown>;
        const negati = new Set<unknown>(Array.isArray(corpo?.negati) ? corpo.negati : []);

        // Un solo motivo, e una sola riga, per richiesta: l'incompleta è la più grave.
        let motivo: 'negato' | 'risposta-incompleta' | null = null;
        for (const [id, attese] of voci) {
            const righe = perId[id];
            if (!negati.has(id) && Array.isArray(righe)) {
                for (const a of attese) a.risolvi(righe as FatturaScaricabile[]);
                continue;
            }
            if (!negati.has(id)) motivo = 'risposta-incompleta';
            else motivo ??= 'negato';
            for (const a of attese) a.rifiuta(new Error('fattura-elenco-non-letto'));
        }
        if (motivo) nonLetto(motivo);
    } catch (e) {
        // Solo il `name` dell'errore: il `message` di una fetch fallita si porta
        // dietro l'URL, e in quell'URL ci sono gli identificativi di una famiglia.
        rifiutaTutti(voci, nomeErrore(e));
    }
}
