import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { StrictMode, createElement, Fragment, type ReactNode } from 'react';

/**
 * L'ELENCO DELLE FATTURE CHIESTO IN BLOCCO.
 *
 * Ogni riga di pagamento chiedeva il proprio elenco: una richiesta al server per riga.
 * Le richieste nate nello stesso giro ora viaggiano insieme (50 pagamenti al massimo per
 * richiesta). Qui il server è simulato, secondo il suo contratto:
 *  - un solo pagamento: `pagamento_id=…` → `{ success, data: Riga[] }`, come prima;
 *  - più pagamenti: `pagamento_ids=a,b` → `{ success, data: { id: Riga[] }, negati: [] }`.
 */

const logClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logging/client', () => ({
    logClient,
    nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'errore'),
}));

import { leggiFatture, useFattureScaricabili } from '@/lib/pagamenti/scarico-fattura';

const UTENTE = 'bbbbbbbb-0000-4000-8000-000000000001';
const ALTRO_UTENTE = 'bbbbbbbb-0000-4000-8000-000000000002';

const riga = (pagamentoId: string, pdf = true) => ({
    id: `f-${pagamentoId}`,
    numero: 1,
    anno: 2026,
    quota_label: null,
    intestatario: 'Intestatario',
    pdf_disponibile: pdf,
});

const risposta = (corpo: unknown, status = 200) =>
    ({ ok: status >= 200 && status < 300, status, json: async () => corpo }) as unknown as Response;

/** Gli id chiesti, e in quale delle due forme. */
function chiesti(url: string): { ids: string[]; blocco: boolean; utente: string } {
    const q = new URL(url, 'http://localhost').searchParams;
    const tanti = q.get('pagamento_ids');
    return {
        ids: tanti !== null ? tanti.split(',') : [q.get('pagamento_id') ?? ''],
        blocco: tanti !== null,
        utente: q.get('userId') ?? '',
    };
}

/** Il server per bene: a ogni id la sua riga. `negati` = id rifiutati. */
function server(url: string, negati: string[] = []): Response {
    const { ids, blocco } = chiesti(url);
    if (!blocco) {
        return negati.includes(ids[0])
            ? risposta({ error: 'no' }, 403)
            : risposta({ success: true, data: [riga(ids[0])] });
    }
    return risposta({
        success: true,
        data: Object.fromEntries(ids.filter((id) => !negati.includes(id)).map((id) => [id, [riga(id)]])),
        negati: ids.filter((id) => negati.includes(id)),
    });
}

let rete: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
const url = (n: number) => String(rete.mock.calls[n][0]);

beforeEach(() => {
    logClient.mockReset();
    rete = vi.fn(async (u: string) => server(u));
    vi.stubGlobal('fetch', rete);
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const messaggi = () => logClient.mock.calls.map(([e]) => (e as { messaggio: string }).messaggio);

describe('leggiFatture — le richieste dello stesso giro viaggiano insieme', () => {
    it('tre pagamenti chiesti insieme → UNA richiesta con `pagamento_ids`, a ciascuno le sue righe', async () => {
        const esiti = await Promise.all(['p1', 'p2', 'p3'].map((id) => leggiFatture(id, UTENTE)));

        expect(rete).toHaveBeenCalledTimes(1);
        expect(url(0)).toBe(`/api/pagamenti/fattura/list?pagamento_ids=p1,p2,p3&userId=${UTENTE}`);
        expect(rete.mock.calls[0][1]).toEqual({ headers: { 'x-user-id': UTENTE } });
        expect(esiti.map((r) => r.map((f) => f.id))).toEqual([['f-p1'], ['f-p2'], ['f-p3']]);
        expect(logClient).not.toHaveBeenCalled();
    });

    it('un pagamento solo → la forma di prima, `pagamento_id`', async () => {
        const righe = await leggiFatture('p1', UTENTE);

        expect(rete).toHaveBeenCalledTimes(1);
        expect(url(0)).toBe(`/api/pagamenti/fattura/list?pagamento_id=p1&userId=${UTENTE}`);
        expect(rete.mock.calls[0][1]).toEqual({ headers: { 'x-user-id': UTENTE } });
        expect(righe.map((f) => f.id)).toEqual(['f-p1']);
    });

    it('lo stesso pagamento due volte nello stesso giro → una volta sola in rete, risposta a entrambi', async () => {
        const [a, b] = await Promise.all([leggiFatture('p1', UTENTE), leggiFatture('p1', UTENTE)]);

        expect(rete).toHaveBeenCalledTimes(1);
        expect(chiesti(url(0))).toMatchObject({ ids: ['p1'], blocco: false });
        expect(a).toEqual(b);
        expect(a).toHaveLength(1);
    });

    it('120 pagamenti → 3 richieste da 50 al massimo, nessuno perso', async () => {
        const ids = Array.from({ length: 120 }, (_, i) => `p${i}`);
        const esiti = await Promise.all(ids.map((id) => leggiFatture(id, UTENTE)));

        expect(rete).toHaveBeenCalledTimes(3);
        expect(rete.mock.calls.map((_, n) => chiesti(url(n)).ids.length)).toEqual([50, 50, 20]);
        expect(esiti.map((r) => r[0].id)).toEqual(ids.map((id) => `f-${id}`));
    });

    it('51 pagamenti → il resto di uno usa la forma singola', async () => {
        const ids = Array.from({ length: 51 }, (_, i) => `p${i}`);
        await Promise.all(ids.map((id) => leggiFatture(id, UTENTE)));

        expect(rete).toHaveBeenCalledTimes(2);
        expect(chiesti(url(1))).toMatchObject({ ids: ['p50'], blocco: false });
    });

    it('utenti diversi → richieste separate, ognuna col proprio `x-user-id`', async () => {
        await Promise.all([
            leggiFatture('p1', UTENTE),
            leggiFatture('p2', ALTRO_UTENTE),
            leggiFatture('p3', UTENTE),
        ]);

        expect(rete).toHaveBeenCalledTimes(2);
        expect(chiesti(url(0))).toMatchObject({ ids: ['p1', 'p3'], utente: UTENTE });
        expect(chiesti(url(1))).toMatchObject({ ids: ['p2'], utente: ALTRO_UTENTE });
        expect(rete.mock.calls[1][1]).toEqual({ headers: { 'x-user-id': ALTRO_UTENTE } });
    });

    it('una lettura successiva rifà la richiesta: nessuna cache', async () => {
        await leggiFatture('p1', UTENTE);
        rete.mockImplementationOnce(async () => risposta({ success: true, data: [] }));
        const dopo = await leggiFatture('p1', UTENTE);

        expect(rete).toHaveBeenCalledTimes(2);
        expect(dopo).toEqual([]);
    });

    it('con i timer finti la richiesta parte lo stesso, senza far avanzare l\'orologio', async () => {
        vi.useFakeTimers();
        const attesa = leggiFatture('p1', UTENTE);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();

        expect(rete).toHaveBeenCalledTimes(1);
        await expect(attesa).resolves.toHaveLength(1);
    });
});

describe('leggiFatture — i guasti', () => {
    it('id in `negati` → errore solo per quello, e una sola riga di log', async () => {
        rete.mockImplementation(async (u) => server(u, ['p2', 'p3']));
        const esiti = await Promise.allSettled(['p1', 'p2', 'p3'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti.map((e) => e.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
        expect(logClient).toHaveBeenCalledTimes(1);
        expect(logClient).toHaveBeenCalledWith({
            livello: 'warn',
            evento: 'fetch',
            messaggio: 'fattura-elenco-non-letto: negato',
        });
    });

    it('id assente sia da `data` sia da `negati` → errore, non «nessuna fattura»', async () => {
        rete.mockImplementation(async () => risposta({ success: true, data: { p1: [] }, negati: [] }));
        const esiti = await Promise.allSettled(['p1', 'p2'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti[0]).toEqual({ status: 'fulfilled', value: [] });
        expect(esiti[1].status).toBe('rejected');
        expect(messaggi()).toEqual(['fattura-elenco-non-letto: risposta-incompleta']);
    });

    it.each([
        ['`success` falso', { success: false }],
        ['`data` che è un elenco invece di una mappa', { success: true, data: [] }],
        ['corpo nullo', null],
    ])('corpo inatteso (%s) → errore per tutti, una riga di log', async (_nome, corpo) => {
        rete.mockImplementation(async () => risposta(corpo));
        const esiti = await Promise.allSettled(['p1', 'p2'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti.map((e) => e.status)).toEqual(['rejected', 'rejected']);
        expect(messaggi()).toEqual(['fattura-elenco-non-letto: risposta-incompleta']);
    });

    // Il server risponde 500 a tutto il blocco se UNA verifica non riesce, e 400 se è ancora la
    // versione di prima (rilascio o ritorno indietro): le righe sane non devono pagare per quella.
    it.each([500, 400])('blocco rifiutato con %i → si riprova voce per voce, e cade solo quella guasta', async (stato) => {
        rete.mockImplementation(async (u) => {
            const { ids, blocco } = chiesti(u);
            return blocco || ids[0] === 'p2' ? risposta({ error: 'no' }, stato) : server(u);
        });
        const esiti = await Promise.allSettled(['p1', 'p2', 'p3'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti.map((e) => e.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
        expect(rete).toHaveBeenCalledTimes(4);
        expect(messaggi()).toEqual([
            `fattura-elenco-in-blocco-non-letto: http-${stato}`,
            `fattura-elenco-non-letto: http-${stato}`,
        ]);
    });

    it.each([401, 403, 429, 503])('blocco rifiutato con %i → errore per tutti, UN log, nessun nuovo tentativo', async (stato) => {
        rete.mockImplementation(async () => risposta({ error: 'no' }, stato));
        const esiti = await Promise.allSettled(['p1', 'p2', 'p3'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti.map((e) => e.status)).toEqual(['rejected', 'rejected', 'rejected']);
        expect(rete).toHaveBeenCalledTimes(1);
        expect(messaggi()).toEqual([`fattura-elenco-non-letto: http-${stato}`]);
    });

    it('il guasto di un blocco non tocca l\'altro', async () => {
        rete.mockImplementation(async (u) =>
            chiesti(u).utente === UTENTE ? risposta({}, 503) : server(u));
        const [mio, altro] = await Promise.allSettled([
            leggiFatture('p1', UTENTE),
            leggiFatture('p2', ALTRO_UTENTE),
        ]);

        expect(mio.status).toBe('rejected');
        expect(altro.status).toBe('fulfilled');
        expect(messaggi()).toEqual(['fattura-elenco-non-letto: http-503']);
    });

    it('fetch caduta → nel log solo il NOME dell\'errore, mai il messaggio con l\'URL', async () => {
        rete.mockImplementation(async (u) => { throw new TypeError(`Load failed ${u}`); });
        const esiti = await Promise.allSettled(['p1', 'p2'].map((id) => leggiFatture(id, UTENTE)));

        expect(esiti.map((e) => e.status)).toEqual(['rejected', 'rejected']);
        expect(messaggi()).toEqual(['fattura-elenco-non-letto: TypeError']);
    });
});

describe('useFattureScaricabili — stessi stati di prima, sopra la richiesta in blocco', () => {
    const useTre = (utente = UTENTE) => [
        useFattureScaricabili('p1', utente),
        useFattureScaricabili('p2', utente),
        useFattureScaricabili('p3', utente),
    ];
    const assorbi = () => act(async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

    it('tre righe montate nello stesso commit → una richiesta; negato = fase 2 solo per lui', async () => {
        rete.mockImplementation(async (u) => server(u, ['p2']));
        const { result } = renderHook(() => useTre());

        expect(result.current.map((e) => e.caricamento)).toEqual([true, true, true]);
        await assorbi();

        expect(rete).toHaveBeenCalledTimes(1);
        expect(result.current.map((e) => e.caricamento)).toEqual([false, false, false]);
        expect(result.current.map((e) => e.scaricabili.map((f) => f.id))).toEqual([['f-p1'], [], ['f-p3']]);
    });

    it('componenti fratelli distinti finiscono nello stesso blocco', async () => {
        function Riga({ id }: { id: string }): ReactNode {
            useFattureScaricabili(id, UTENTE);
            return null;
        }
        renderHook(() => null, {
            wrapper: () => createElement(Fragment, null,
                createElement(Riga, { id: 'p1' }),
                createElement(Riga, { id: 'p2' })),
        });
        await assorbi();

        expect(rete).toHaveBeenCalledTimes(1);
        expect(chiesti(url(0)).ids).toEqual(['p1', 'p2']);
    });

    it('in StrictMode (effetti montati due volte) una richiesta e niente resta appeso', async () => {
        const { result } = renderHook(() => useTre(), { wrapper: StrictMode });
        await assorbi();

        expect(rete).toHaveBeenCalledTimes(1);
        expect(chiesti(url(0)).ids).toEqual(['p1', 'p2', 'p3']);
        expect(result.current.map((e) => e.caricamento)).toEqual([false, false, false]);
        expect(result.current.map((e) => e.scaricabili.length)).toEqual([1, 1, 1]);
    });

    it('cambio di pagamento e di utente a richiesta in corso: mai le fatture di quello prima', async () => {
        const consegne: Array<() => void> = [];
        rete.mockImplementation((u) => new Promise<Response>((risolvi) => {
            consegne.push(() => risolvi(server(u)));
        }));
        const { result, rerender } = renderHook(
            ({ pagamento, utente }) => useFattureScaricabili(pagamento, utente),
            { initialProps: { pagamento: 'p1', utente: UTENTE } },
        );
        await assorbi();
        rerender({ pagamento: 'p2', utente: ALTRO_UTENTE });
        await assorbi();
        expect(consegne).toHaveLength(2);

        // Arriva per ultima la risposta VECCHIA: non deve sovrascrivere niente.
        await act(async () => { consegne[1](); });
        await assorbi();
        await act(async () => { consegne[0](); });
        await assorbi();

        expect(result.current.caricamento).toBe(false);
        expect(result.current.scaricabili.map((f) => f.id)).toEqual(['f-p2']);
    });

    it('blocco fallito → tutte le righe in fase 2, un log solo', async () => {
        rete.mockImplementation(async () => risposta({}, 503));
        const { result } = renderHook(() => useTre());
        await assorbi();

        expect(result.current.map((e) => [e.caricamento, e.scaricabili.length, e.scarti.length]))
            .toEqual([[false, 0, 0], [false, 0, 0], [false, 0, 0]]);
        expect(messaggi()).toEqual(['fattura-elenco-non-letto: http-503']);
    });

    it('un nuovo montaggio rilegge', async () => {
        const primo = renderHook(() => useFattureScaricabili('p1', UTENTE));
        await assorbi();
        primo.unmount();
        renderHook(() => useFattureScaricabili('p1', UTENTE));
        await assorbi();

        expect(rete).toHaveBeenCalledTimes(2);
    });
});
