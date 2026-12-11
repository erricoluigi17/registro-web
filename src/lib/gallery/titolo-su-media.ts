import { NextResponse } from 'next/server';
import type { createAdminClient } from '@/lib/supabase/server-client';
import type { AppUser } from '@/lib/auth/predicati-ruolo';
import { assertRigaDiAnnoScrivibile, scuoleDiUtente } from '@/lib/auth/scope';
import { ancheNelCestino, colonnaCestinoAssente, viveAncheProgrammate } from '@/lib/gallery/cestino';
import { logEvento } from '@/lib/logging/logger';
import { rispostaGuastoDb } from '@/lib/db/guasto';

/**
 * CHI PUÒ ELIMINARE QUESTO MEDIA — la regola in un posto solo.
 *
 * Stava dentro `gallery:DELETE`. Le azioni sui contenuti programmati («Cambia orario», «Pubblica subito»,
 * `PATCH /api/gallery/programmate`) devono essere permesse ESATTAMENTE alle stesse persone, e una seconda copia di questo
 * blocco è la copia che un giorno diverge: la maestra di Aversa che riprogramma una foto di Cesa. Quindi il blocco si è
 * SPOSTATO qui senza essere riscritto (stesse query, stessi messaggi, stessi log), e il DELETE lo chiama.
 *
 * Non fa niente di più di ciò che il DELETE faceva: non guarda lo stato della riga (cestino, programmata, già uscita),
 * che è una domanda dell'operazione e non del titolo.
 */

type SupabaseAdmin = Awaited<ReturnType<typeof createAdminClient>>;

/** La riga di `galleria_media_v2` come questa regola la legge: solo i campi che decidono il titolo. */
export interface MediaPerTitolo {
    uploaded_by: string;
    anno_id?: string | null;
    scuola_id?: string | null;
    target_classes?: string[] | null;
    tag_students?: string[] | null;
}

// Il tipo minimo della lettura dei tag viva: il builder reale di PostgREST, con una select di una colonna sola e due
// filtri, manda TypeScript in TS2589 «Type instantiation is excessively deep» se lo si passa a una funzione generica
// di ordine superiore; qui la forma che questo file legge davvero è scritta a mano.
type EsitoTagVivi = {
    data: Array<{ tag_students: string[] | null }> | null;
    error: { code?: string } | null;
};
interface QueryTagVivi extends PromiseLike<EsitoTagVivi> {
    is(colonna: string, valore: boolean | null): QueryTagVivi;
    not(colonna: string, operatore: string, valore: unknown): QueryTagVivi;
    lt(colonna: string, valore: unknown): QueryTagVivi;
}

/**
 * Gli alunni che questo docente ha taggato nei propri media — SOLO quelli VIVI.
 *
 * È la lettura da cui DELETE e PATCH deducono «quali sono le classi di questa
 * maestra», e da lì se può toccare il media di un'altra. Filtrarla col cestino
 * non è un dettaglio di coerenza: una foto eliminata è una foto che la scuola ha
 * deciso di non avere più, e continuare a dedurne dei PERMESSI significa che un
 * tag sbagliato — cancellato proprio per quello — resta a concedere accessi per
 * sempre. Nei 30 giorni del cestino la riga c'è ancora, quindi senza questo
 * filtro il comportamento non cambierebbe di un giorno: cambierebbe per sempre,
 * perché la purga cancella la riga ma non il permesso già concesso nel frattempo.
 *
 * Stava scritta due volte, identica, in due handler: ora è una funzione, come il
 * gate dei tag (`assertTagStudentsInScope`) dopo che la sua copia nella POST ha
 * lasciato il PATCH scoperto per tre giorni.
 *
 * ⚠️ E CONTROLLA `{ error }`, che prima nessuna delle due copie faceva.
 * PostgREST non lancia: un guasto di lettura usciva come `data: null`, cioè
 * «questo docente non ha classi», cioè un **403 senza una riga di log** — il
 * silenzio che non distingue «non ne ha titolo» da «non sono riuscito a
 * chiederlo».
 */
export async function alunniTaggatiNeiMieiMediaVivi(
    supabase: SupabaseAdmin,
    userId: string,
    operazione: string,
): Promise<string[]> {
    // Si RICOSTRUISCE, non si riusa: `is()` ritorna `this`, quindi il primo
    // tentativo ha già mutato il builder e il filtro è già dentro l'URL. È la
    // stessa ragione per cui `buildMedia` della GET nomina la tabella tre volte.
    //
    // ⚠️ Qui NON si usa `leggiVive` di `@/lib/gallery/cestino`, che fa esattamente
    // questo ritentativo — e non per scelta di stile: il suo tipo
    // (`<T>(costruisci: (vive: FiltroVive) => PromiseLike<T>)`) combina una
    // generica di ordine superiore con il vincolo ricorsivo `Q extends
    // Filtrabile<Q>`, e su un `PostgrestFilterBuilder` reale TypeScript ci
    // risponde **TS2589 «Type instantiation is excessively deep»**. Misurato, non
    // supposto — ed è lo stesso motivo per cui `viveAncheProgrammate` qui sotto riceve il
    // parametro di tipo `QueryTagVivi` scritto a mano: su `select('*')` l'inferenza
    // regge (`buildMedia`), su `select('tag_students').eq(…).not(…)` no.
    // ⚠️ Il tipo si dichiara con un CAST sull'argomento, non con `soloVive<…>(…)`:
    // il riconoscitore del lock legge il nome della funzione a ritroso da `(` e su
    // `viveAncheProgrammate<QueryTagVivi>(` trova `>`, non il nome — cioè la query risulta
    // NON dichiarata. Con l'inferenza dall'argomento il nome resta attaccato alla
    // parentesi e la garanzia è identica.
    // `viveAncheProgrammate` e non `soloVive`: si deducono le classi di una docente dai
    // SUOI media, non da ciò che le famiglie vedono (il comportamento è quello di sempre).
    let res: EsitoTagVivi = await viveAncheProgrammate(
        supabase
            .from('galleria_media_v2')
            .select('tag_students')
            .eq('uploaded_by', userId)
            .not('tag_students', 'is', null) as unknown as QueryTagVivi,
        'le classi di una docente si deducono da ciò che ha caricato lei: un contenuto ancora programmato è già suo e non deve farle perdere la classe taggata',
    );
    // DB E2E della CI non migrato: le colonne del cestino non esistono (42703).
    // Qui si degrada senza guard di sede perché questa lettura non isola niente —
    // è l'elenco dei tag di CHI CHIEDE, non di un plesso — ma `warn`, perché su un
    // impianto migrato vorrebbe dire che un media cestinato concede ancora permessi.
    if (colonnaCestinoAssente(res.error)) {
        logEvento('galleria', 'warn', {
            operazione,
            esito: 'degrado-cestino-colonna-assente',
        });
        res = await ancheNelCestino(
            supabase
                .from('galleria_media_v2')
                .select('tag_students')
                .eq('uploaded_by', userId)
                .not('tag_students', 'is', null),
            'ritentativo senza filtro dopo un 42703: su un database senza le colonne del cestino non esiste nessuna riga cestinata da escludere',
        );
    }
    if (res.error) {
        logEvento('galleria', 'warn', {
            operazione,
            esito: 'classi-docente-illeggibili',
        }, res.error);
        return [];
    }
    return ((res.data ?? []) as Array<{ tag_students: string[] | null }>)
        .flatMap((m) => m.tag_students ?? [])
        .filter(Boolean);
}

/**
 * Chi opera ha titolo a gestire (eliminare, riprogrammare, pubblicare) questo media?
 *
 * `ok: true` porta anche `ruolo` e `sedeMedia`, che il DELETE usa dopo per l'audit e per i log (la sede dell'eliminazione è
 * quella della foto, non la sede primaria di chi opera). Altrimenti `response` è la risposta HTTP già pronta: 403 per
 * sede o titolo mancante, la risposta di guasto per una lettura di supporto fallita.
 *
 * `operazione` è il nome che va nei log (`'gallery:DELETE'`, `'gallery/programmate:PATCH'`).
 *
 * `senzaControlloAnno` è RISERVATO a `PATCH /api/gallery/programmate`, e solo per decidere quale rifiuto mostrare: la
 * route chiama prima questa funzione CON il controllo dell'anno, e scrive soltanto sugli id che lo passano; la seconda
 * chiamata, senza controllo, serve a distinguere «non hai titolo» da «l'anno è chiuso» e non porta mai a una scrittura.
 * Chi lo passa per poi scrivere scavalca la guardia dell'anno chiuso: il DELETE non lo passa e non deve passarlo.
 */
export async function titoloAGestireMedia(
    supabase: SupabaseAdmin,
    args: { utente: AppUser; media: MediaPerTitolo; operazione: string; /** Salta il controllo dell'anno chiuso: serve a chi vuole sapere se il TITOLO c'è a prescindere dall'anno. */ senzaControlloAnno?: boolean },
): Promise<{ ok: true; ruolo: string | undefined; sedeMedia: string } | { ok: false; response: NextResponse }> {
    const { utente, media, operazione } = args;
    const userId = utente.id;

    // Isolamento per sede, PRIMA di qualunque valutazione dei permessi.
    // L'autorizzazione qui sotto si basa sull'INTERSEZIONE DEI NOMI di classe
    // fra il media e le classi del docente: con tre sedi «2 ANNI» esiste sia
    // ad Aversa sia a Cesa, quindi la maestra di Aversa risultava autorizzata
    // a modificare (e cancellare) le foto dei bambini di Cesa. Il media ha la
    // sua `scuola_id`: si confronta quella, e i nomi contano solo dopo.
    const plessi = await scuoleDiUtente(supabase, utente);
    // `sedeMedia` è la sede che l'audit registra sulla riga di
    // `audit_scritture_docente` e che il log di successo scrive. Dedurla una
    // seconda volta da `utente.scuola_id` significherebbe attribuire
    // l'eliminazione alla sede PRIMARIA di chi opera invece che a quella della
    // foto — e per un admin di tre plessi sono cose diverse.
    const sedeMedia = media.scuola_id ?? null;
    // Sede assente ⇒ si NEGA, come in `assertPagamentoInScope`: una riga
    // senza plesso non è attribuibile a nessuno. Il test era
    // `sedeMedia !== null && !plessi.includes(sedeMedia)`, cioè il
    // contrario del commento che gli stava sopra: con `scuola_id` nullo
    // la condizione è falsa e il controllo NON scattava per nessuno,
    // rimandando l'autorizzazione all'intersezione dei nomi di classe —
    // esattamente il meccanismo che questo blocco esiste per sostituire.
    if (sedeMedia === null || !plessi.includes(sedeMedia)) {
        logEvento('galleria', 'warn', {
            operazione,
            esito: sedeMedia === null ? 'media-senza-sede' : 'media-fuori-sede',
        });
        return { ok: false, response: NextResponse.json({ error: 'Media fuori dal tuo plesso', codice: 'SEDE_NON_ACCESSIBILE' }, { status: 403 }) };
    }
    // Una foto di un anno `in_chiusura` o `chiuso` non la elimina un docente, neanche chi l'ha caricata (lotto 8).
    if (!args.senzaControlloAnno) {
        const annoChiusoDelete = await assertRigaDiAnnoScrivibile(supabase, utente, media, operazione);
        if (annoChiusoDelete) return { ok: false, response: annoChiusoDelete };
    }

    // 2. Recupera il ruolo dell'utente da utenti
    const { data: utentiRecord, error: errRuolo } = await supabase
        .from('utenti')
        .select('ruolo, scuola_id')
        .eq('id', userId)
        .maybeSingle();
    // Le quattro letture di qui in giù DECIDONO l'autorizzazione: un guasto letto come
    // «nessun ruolo» o «nessuna classe» diventerebbe un 403 «non sei autorizzato» detto a chi
    // lo è. Si risponde 500, e il media resta com'è.
    if (errRuolo) return { ok: false, response: rispostaGuastoDb(operazione, 'db:utenti', errRuolo) };

    const role = utentiRecord?.ruolo;
    const userScuolaId = utentiRecord?.scuola_id;

    const isAdmin = ['admin', 'segreteria', 'direzione', 'segretaria'].includes(role ?? '');
    const isCoordinator = ['coordinator', 'coordinatore'].includes(role ?? '');
    const isEducator = ['educator', 'maestra'].includes(role ?? '');

    let authorized = false;

    if (isAdmin) {
        // Admin/Segreteria/Direzione possono eliminare qualsiasi media
        authorized = true;
    } else if (isCoordinator) {
        // I coordinatori possono eliminare i media nel proprio plesso/scuola
        const { data: uploaderRecord, error: errUploader } = await supabase
            .from('utenti')
            .select('scuola_id')
            .eq('id', media.uploaded_by)
            .maybeSingle();
        if (errUploader) return { ok: false, response: rispostaGuastoDb(operazione, 'db:utenti', errUploader) };

        if (uploaderRecord?.scuola_id === userScuolaId) {
            authorized = true;
        }
    } else if (isEducator) {
        // L'insegnante può eliminare se l'ha caricato lui stesso
        if (media.uploaded_by === userId) {
            authorized = true;
        } else {
            // Oppure se il media riguarda le sue classi
            // Ricaviamo le sezioni del docente dagli alunni che ha taggato nei suoi media precedenti
            // (solo dai media VIVI: vedi `alunniTaggatiNeiMieiMediaVivi`).
            const myTaggedStudentIds = await alunniTaggatiNeiMieiMediaVivi(
                supabase, userId, operazione,
            );

            let myClassNames: string[] = [];

            if (myTaggedStudentIds.length > 0) {
                // `.in('scuola_id', plessi)`: un vecchio tag su un bambino di
                // un altro plesso faceva entrare il NOME della SUA classe fra
                // «le classi del docente», e da lì autorizzava sull'omonima.
                // Stesso presidio già in `educator-sections`.
                const { data: myStudents, error: errMieiAlunni } = await supabase
                    .from('alunni')
                    .select('classe_sezione')
                    .in('id', myTaggedStudentIds)
                    .in('scuola_id', plessi);
                if (errMieiAlunni) return { ok: false, response: rispostaGuastoDb(operazione, 'db:alunni', errMieiAlunni) };

                myClassNames = [...new Set(
                    (myStudents ?? []).map((s: { classe_sezione: string }) => s.classe_sezione).filter(Boolean)
                )];
            }

            // Verifica se la classe del media interseca con quelle del docente
            const hasClassIntersection = media.target_classes?.some((c: string) => myClassNames.includes(c));

            let hasStudentIntersection = false;
            if (media.tag_students && media.tag_students.length > 0) {
                const { data: taggedStudents, error: errTaggati } = await supabase
                    .from('alunni')
                    .select('classe_sezione')
                    .in('id', media.tag_students)
                    .in('scuola_id', plessi);
                if (errTaggati) return { ok: false, response: rispostaGuastoDb(operazione, 'db:alunni', errTaggati) };

                hasStudentIntersection = taggedStudents?.some(
                    (s: { classe_sezione: string }) => myClassNames.includes(s.classe_sezione)
                ) ?? false;
            }

            if (hasClassIntersection || hasStudentIntersection) {
                authorized = true;
            }
        }
    }

    if (!authorized) {
        return {
            ok: false,
            response: NextResponse.json(
                { error: 'Non sei autorizzato a eliminare questo media', codice: 'GALLERIA_MEDIA_NON_AUTORIZZATO' },
                { status: 403 }
            ),
        };
    }

    return { ok: true, ruolo: role, sedeMedia };
}
