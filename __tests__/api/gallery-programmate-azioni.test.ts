import { describe, it, expect, vi, beforeEach } from 'vitest'

/* ════════════════════════════════════════════════════════════════════════════
 * `PATCH /api/gallery/programmate` — «Cambia orario» e «Pubblica subito»
 *
 * Le azioni sui contenuti programmati (Galleria — pubblicazione programmata, Task 9). Le prove che contano:
 *   1. chi può agire è chi può ELIMINARE quel media (`titoloAGestireMedia`, la stessa regola del DELETE): una
 *      maestra non riprogramma la foto di un'altra classe, la segreteria di un plesso non tocca un altro plesso;
 *   2. l'esito è PER ID: un id senza titolo o inesistente non fa fallire gli altri, e per l'id senza titolo non si
 *      scrive niente (né l'UPDATE né il rilascio);
 *   3. «Cambia orario» scrive il nuovo orario E sblocca la riga (azzera i due campi dello stato «fermo»), e solo se
 *      la riga è ancora programmata e viva — la condizione sta DENTRO l'UPDATE;
 *   4. «Pubblica subito» passa dalla porta d'uscita (`rilasciaProgrammate`), che ricontrolla la liberatoria da sola;
 *   5. un database senza le colonne/funzioni nuove risponde 503, non fa altro.
 *
 * ⚠️ IL FINTO DATABASE APPLICA I FILTRI DAVVERO (`eq`, `in`, `is`, `not`) e le mutazioni di `update`: un mock piatto
 * sarebbe verde con la correzione e senza. Il gate di identità è quello VERO (header `x-user-id`).
 * ⚠️ NIENTE DATI VERI: uuid e didascalie inventati, il repository è pubblico.
 * ════════════════════════════════════════════════════════════════════════════ */

const SEDE_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const SEDE_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const SEGR_A = '5e9e0000-0000-4000-8000-00000000000a'
const EDU_A = 'edu00000-0000-4000-8000-00000000000a'
const EDU_X = 'edu00000-0000-4000-8000-0000000000ff'
const GENITORE = '9e000000-0000-4000-8000-0000000000aa'

const PROG_1 = 'a0100000-0000-4000-8000-000000000001'
const PROG_FERMA = 'a0100000-0000-4000-8000-000000000002'
const VIVA = 'a0100000-0000-4000-8000-000000000003'
const PROG_CESTINATA = 'a0100000-0000-4000-8000-000000000004'
const PROG_SEDE_B = 'a0200000-0000-4000-8000-00000000000b'
const PROG_DI_X = 'a0300000-0000-4000-8000-0000000000ff'
const MAI_ESISTITA = 'a0900000-0000-4000-8000-000000000009'

const DIDASCALIA = 'PAROLA-CHE-NON-DEVE-FINIRE-NEI-LOG'
const ADESSO = new Date('2026-12-10T10:00:00.000Z')
const PROGRAMMATA_ORIGINALE = '2026-12-11T15:00:00.000Z'

type Riga = Record<string, unknown>

const h = vi.hoisted(() => ({
    logEvento: vi.fn(),
    logErrore: vi.fn(),
    /** Se valorizzato, l'UPDATE della riga con questo id risponde con un errore generico. */
    fallisciUpdateDa: null as string | null,
    media: [] as Riga[],
    utenti: [] as Riga[],
    /** Ogni SCRITTURA eseguita sul finto database, in ordine. */
    scritture: [] as Array<{ tabella: string; op: 'insert' | 'update'; patch: Record<string, unknown>; toccate: number }>,
    /** Le colonne nuove non esistono (database non migrato): le query che le nominano rispondono come PostgREST. */
    colonneAssenti: false,
    /** Il database non ha lo schema dell'anno (la CI): chi nomina `anno_id` riceve 42703. */
    annoAssente: false,
    /** Solo l'UPDATE di «Cambia orario» risponde `PGRST204` (colonna assente): la lettura prima ha funzionato. */
    soloUpdateColonnaAssente: false,
    /** Per id: il codice con cui il controllo dell'anno scolastico rifiuta (`SEZIONE_SOLA_LETTURA` / `SEZIONE_IN_CHIUSURA`). */
    annoRifiutatoPer: {} as Record<string, string>,
    rilascia: vi.fn(),
    annuncia: vi.fn(),
    segnalaErroreLoggato: vi.fn(),
}))

// La spia dell'«errore già registrato»: i 5xx nuovi dicono a `withRoute` che il guasto l'hanno già scritto loro.
vi.mock('@/lib/logging/context', async (orig) => ({
    ...(await orig<typeof import('@/lib/logging/context')>()),
    segnalaErroreLoggato: h.segnalaErroreLoggato,
}))

vi.mock('@/lib/logging/logger', async (orig) => ({
    ...(await orig<typeof import('@/lib/logging/logger')>()),
    logEvento: h.logEvento,
    logErrore: h.logErrore,
}))

// La porta d'uscita e l'annuncio sono i soggetti del Task 8 e hanno i loro test: qui si prova COME la route li chiama.
vi.mock('@/lib/gallery/programmate', async (orig) => ({
    ...(await orig<typeof import('@/lib/gallery/programmate')>()),
    rilasciaProgrammate: h.rilascia,
    annunciaUscite: h.annuncia,
}))

// L'anno scolastico è un'altra regola, con i suoi test: qui non si chiude, salvo per gli id che il test dichiara in
// `annoRifiutatoPer` (la risposta è quella vera: 403 con il codice `SEZIONE_*`).
vi.mock('@/lib/auth/scope', async (orig) => {
    const { NextResponse } = await import('next/server')
    return {
        ...(await orig<typeof import('@/lib/auth/scope')>()),
        assertRigaDiAnnoScrivibile: async (_s: unknown, _u: unknown, riga: { id?: string } | null) => {
            const codice = riga?.id ? h.annoRifiutatoPer[riga.id] : undefined
            return codice ? NextResponse.json({ error: 'Anno non scrivibile', codice }, { status: 403 }) : null
        },
    }
})

// ⚠️ NON si mockano: `@/lib/auth/require-staff` (il gate è il soggetto), `@/lib/gallery/cestino` (i filtri li deve
// scegliere il codice di produzione), `@/lib/gallery/titolo-su-media` (la regola del titolo è il soggetto), `@/lib/audit/scrittura`.

const COLONNE_NUOVE = ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo']

type Stato = {
    tabella: string
    op: 'select' | 'insert' | 'update'
    colonne: string
    patch: Riga | null
    eq: Array<[string, unknown]>
    dentro: Array<[string, unknown[]]>
    is: Array<[string, boolean | null]>
    non: Array<[string, string, unknown]>
}

function righeDi(tabella: string): Riga[] {
    if (tabella === 'galleria_media_v2') return h.media
    if (tabella === 'utenti') return h.utenti
    return []
}

function erroreDi(s: Stato): { code: string } | null {
    if (h.annoAssente && s.tabella === 'galleria_media_v2' && s.colonne.includes('anno_id')) return { code: '42703' }
    if (h.soloUpdateColonnaAssente && s.tabella === 'galleria_media_v2' && s.op === 'update') return { code: 'PGRST204' }
    if (!h.colonneAssenti || s.tabella !== 'galleria_media_v2') return null
    const nomina = (dove: string) => COLONNE_NUOVE.some((c) => dove.includes(c))
    if (s.op === 'update' && nomina(Object.keys(s.patch ?? {}).join(','))) return { code: 'PGRST204' }
    const lettura =
        nomina(s.colonne) ||
        s.is.some(([c]) => COLONNE_NUOVE.includes(c)) ||
        s.non.some(([c]) => COLONNE_NUOVE.includes(c))
    return lettura ? { code: '42703' } : null
}

function filtra(s: Stato): Riga[] {
    let righe = righeDi(s.tabella).slice()
    for (const [col, val] of s.eq) righe = righe.filter((r) => r[col] === val)
    for (const [col, vals] of s.dentro) righe = righe.filter((r) => vals.includes(r[col] as never))
    for (const [col, val] of s.is) {
        righe = val === null
            ? righe.filter((r) => r[col] === null || r[col] === undefined)
            : righe.filter((r) => r[col] === val)
    }
    for (const [col, op, val] of s.non) {
        if (op !== 'is') throw new Error(`.not(${col}, ${op}) non emulata dal finto DB`)
        righe = val === null
            ? righe.filter((r) => r[col] !== null && r[col] !== undefined)
            : righe.filter((r) => r[col] !== val)
    }
    return righe
}

function esegui(s: Stato): { data: Riga[] | null; error: { code: string } | null } {
    const err = erroreDi(s)
    if (err) return { data: null, error: err }
    if (s.op === 'update' && s.tabella === 'galleria_media_v2' && h.fallisciUpdateDa && s.eq.some(([c, v]) => c === 'id' && v === h.fallisciUpdateDa)) {
        return { data: null, error: { code: 'XX000' } }
    }
    if (s.op === 'insert') {
        const riga = { ...(s.patch ?? {}) }
        h.scritture.push({ tabella: s.tabella, op: 'insert', patch: riga, toccate: 1 })
        return { data: [riga], error: null }
    }
    const colpite = filtra(s)
    if (s.op === 'update') {
        for (const r of colpite) Object.assign(r, s.patch ?? {})
        h.scritture.push({ tabella: s.tabella, op: 'update', patch: { ...(s.patch ?? {}) }, toccate: colpite.length })
        return { data: colpite, error: null }
    }
    return { data: colpite.map((r) => ({ ...r })), error: null }
}

const adminClient = {
    from(tabella: string) {
        const s: Stato = { tabella, op: 'select', colonne: '', patch: null, eq: [], dentro: [], is: [], non: [] }
        const b: Record<string, unknown> = {}
        b.select = (cols?: string) => { if (cols) s.colonne = cols; return b }
        b.insert = (row: Riga) => { s.op = 'insert'; s.patch = row; return b }
        b.update = (row: Riga) => { s.op = 'update'; s.patch = row; return b }
        b.eq = (col: string, val: unknown) => { s.eq.push([col, val]); return b }
        b.in = (col: string, vals: unknown[]) => { s.dentro.push([col, vals]); return b }
        b.is = (col: string, val: boolean | null) => { s.is.push([col, val]); return b }
        b.not = (col: string, op: string, val: unknown) => { s.non.push([col, op, val]); return b }
        b.maybeSingle = async () => {
            const r = esegui(s)
            return { data: r.error ? null : (r.data ?? [])[0] ?? null, error: r.error }
        }
        b.single = b.maybeSingle
        b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve(esegui(s)).then(res, rej)
        return b
    },
    rpc: vi.fn(),
}

vi.mock('@/lib/supabase/server-client', () => ({
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
    createAdminClient: async () => adminClient,
}))

import { PATCH } from '@/app/api/gallery/programmate/route'
import { istanteProgrammato } from '@/lib/gallery/orario-programmato'

const chiama = (body: unknown, userId?: string) =>
    PATCH(
        new Request('http://localhost/api/gallery/programmate', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', ...(userId ? { 'x-user-id': userId } : {}) },
            body: JSON.stringify(body),
        }),
    )

const mediaDi = (id: string) => h.media.find((m) => m.id === id) as Riga
const scrittureSu = (tabella: string) => h.scritture.filter((w) => w.tabella === tabella)
const eventi = () => h.logEvento.mock.calls.filter((c) => c[0] === 'galleria')
const evento = (esito: string) =>
    eventi().find((c) => (c[2] as { esito?: string } | undefined)?.esito === esito)?.[2] as Riga | undefined
const tuttiILog = () => JSON.stringify(h.logEvento.mock.calls)

/** Domani alle 16:00 a Roma (dicembre = UTC+1): l'orario valido del test. */
const NUOVO_ORARIO = '2026-12-12T16:00'
const NUOVO_ISTANTE = '2026-12-12T15:00:00.000Z'

const riga = (id: string, extra: Riga): Riga => ({
    id, scuola_id: SEDE_A, uploaded_by: EDU_A, caption: DIDASCALIA, tag_students: [], target_classes: [],
    is_broadcast: false, created_at: '2026-12-09T08:00:00.000Z',
    eliminato_il: null, eliminato_da: null, file_rimosso_il: null,
    programmata_per: null, pubblicata_il: null, annuncio_il: null, trattenuta_il: null, trattenuta_motivo: null,
    ...extra,
})

beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(ADESSO)
    h.scritture = []
    h.colonneAssenti = false
    h.annoAssente = false
    h.soloUpdateColonnaAssente = false
    h.annoRifiutatoPer = {}
    h.fallisciUpdateDa = null
    h.utenti = [
        { id: SEGR_A, ruolo: 'segreteria', role: 'segreteria', scuola_id: SEDE_A, nome: 'Anna', cognome: 'Inventata' },
        { id: EDU_A, ruolo: 'educator', role: 'educator', scuola_id: SEDE_A, nome: 'Maestra', cognome: 'Inventata' },
        { id: EDU_X, ruolo: 'educator', role: 'educator', scuola_id: SEDE_A, nome: 'Altra', cognome: 'Inventata' },
        { id: GENITORE, ruolo: 'genitore', role: 'genitore', scuola_id: SEDE_A, nome: 'Genitore', cognome: 'Inventato' },
    ]
    h.media = [
        riga(PROG_1, { programmata_per: PROGRAMMATA_ORIGINALE }),
        riga(PROG_FERMA, {
            programmata_per: '2026-12-09T15:00:00.000Z',
            trattenuta_il: '2026-12-09T15:00:05.000Z', trattenuta_motivo: 'liberatoria',
        }),
        riga(VIVA, { pubblicata_il: '2026-12-09T09:00:00.000Z' }),
        riga(PROG_CESTINATA, {
            programmata_per: PROGRAMMATA_ORIGINALE, eliminato_il: '2026-12-10T08:00:00.000Z', eliminato_da: EDU_A,
        }),
        riga(PROG_SEDE_B, { scuola_id: SEDE_B, programmata_per: PROGRAMMATA_ORIGINALE }),
        riga(PROG_DI_X, { uploaded_by: EDU_X, programmata_per: PROGRAMMATA_ORIGINALE }),
    ]
    h.rilascia.mockReset()
    h.annuncia.mockReset()
    h.annuncia.mockResolvedValue({ annunciati: 1, falliti: 0 })
})

describe('PATCH /api/gallery/programmate — cambia orario', () => {
    it('scrive il nuovo orario e SBLOCCA la riga ferma: azzera trattenuta_il e trattenuta_motivo', async () => {
        const res = await chiama({ ids: [PROG_1, PROG_FERMA], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([
            { id: PROG_1, esito: 'riprogrammata' },
            { id: PROG_FERMA, esito: 'riprogrammata' },
        ])
        // L'istante atteso lo calcola la libreria dell'orario, non il test: è la STESSA conversione della POST.
        const atteso = istanteProgrammato(NUOVO_ORARIO, { ammettiPassato: false })
        expect(atteso).toEqual({ ok: true, istante: NUOVO_ISTANTE })
        for (const id of [PROG_1, PROG_FERMA]) {
            expect(mediaDi(id)).toMatchObject({ programmata_per: NUOVO_ISTANTE, trattenuta_il: null, trattenuta_motivo: null })
        }
        const update = scrittureSu('galleria_media_v2')
        expect(update).toHaveLength(2)
        for (const u of update) {
            expect(u.patch).toEqual({ programmata_per: NUOVO_ISTANTE, trattenuta_il: null, trattenuta_motivo: null })
            expect(u.toccate).toBe(1)
        }
        // Si riprogramma e basta: la porta d'uscita non si tocca e nessuno viene avvisato.
        expect(h.rilascia).not.toHaveBeenCalled()
        expect(h.annuncia).not.toHaveBeenCalled()
    })

    it('una riga già uscita, o nel cestino, NON si riprogramma: la condizione sta dentro l’UPDATE → non-programmata', async () => {
        const res = await chiama({ ids: [VIVA, PROG_CESTINATA], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([
            { id: VIVA, esito: 'non-programmata' },
            { id: PROG_CESTINATA, esito: 'non-programmata' },
        ])
        // Le due righe sono rimaste com'erano: l'UPDATE è partito ma ha toccato ZERO righe.
        expect(mediaDi(VIVA).programmata_per).toBeNull()
        expect(mediaDi(PROG_CESTINATA).programmata_per).toBe(PROGRAMMATA_ORIGINALE)
        expect(scrittureSu('galleria_media_v2').every((u) => u.toccate === 0)).toBe(true)
    })

    it.each([
        ['orario passato', { programmata_per: '2026-12-09T16:00' }],
        ['oltre 60 giorni', { programmata_per: '2027-03-01T16:00' }],
    ])('%s → 400 PROGRAMMAZIONE_ORARIO_NON_VALIDO per TUTTA la richiesta, e nessuna scrittura', async (_nome, extra) => {
        const res = await chiama({ ids: [PROG_1, PROG_FERMA], azione: 'cambia_orario', ...extra }, SEGR_A)
        expect(res.status).toBe(400)
        expect((await res.json()).codice).toBe('PROGRAMMAZIONE_ORARIO_NON_VALIDO')
        expect(h.scritture).toHaveLength(0)
    })

    it('senza programmata_per → 400; pubblica_subito CON programmata_per → 400; nessuna scrittura né rilascio', async () => {
        const senza = await chiama({ ids: [PROG_1], azione: 'cambia_orario' }, SEGR_A)
        expect(senza.status).toBe(400)
        const con = await chiama({ ids: [PROG_1], azione: 'pubblica_subito', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(con.status).toBe(400)
        expect(h.scritture).toHaveLength(0)
        expect(h.rilascia).not.toHaveBeenCalled()
    })

    it.each([
        ['nessun id', { ids: [] }],
        ['id duplicati', { ids: [PROG_1, PROG_1] }],
        ['più di 100 id', { ids: Array.from({ length: 101 }, (_, i) => `a1000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }],
        ['un id che non è un uuid', { ids: ['non-un-uuid'] }],
    ])('%s → 400', async (_nome, extra) => {
        const res = await chiama({ azione: 'pubblica_subito', ...extra }, SEGR_A)
        expect(res.status).toBe(400)
        expect(h.scritture).toHaveLength(0)
        expect(h.rilascia).not.toHaveBeenCalled()
    })

    it('l’audit registra chi ha spostato l’orario, con il prima e il dopo', async () => {
        await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        const audit = scrittureSu('audit_scritture_docente')
        expect(audit).toHaveLength(1)
        expect(audit[0].patch).toMatchObject({ entita_tipo: 'galleria_media', entita_id: PROG_1, azione: 'update', attore_id: SEGR_A })
    })
})

describe('PATCH /api/gallery/programmate — pubblica subito', () => {
    it('una chiamata alla porta d’uscita PER ID (subito, limite 1); uscita → pubblicata, trattenuta → ferma-liberatoria, nessuna riga → non-programmata', async () => {
        h.rilascia.mockImplementation(async (_s: unknown, a: { mediaId: string }) => {
            if (a.mediaId === PROG_1) return { righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] }
            if (a.mediaId === PROG_FERMA) return { righe: [{ media_id: PROG_FERMA, sede_id: SEDE_A, autore_id: EDU_A, esito: 'trattenuta' }] }
            return { righe: [] }
        })
        const res = await chiama({ ids: [PROG_1, PROG_FERMA, VIVA], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([
            { id: PROG_1, esito: 'pubblicata' },
            { id: PROG_FERMA, esito: 'ferma-liberatoria' },
            { id: VIVA, esito: 'non-programmata' },
        ])
        expect(h.rilascia.mock.calls.map((c) => c[1])).toEqual([
            { mediaId: PROG_1, subito: true, limite: 1 },
            { mediaId: PROG_FERMA, subito: true, limite: 1 },
            { mediaId: VIVA, subito: true, limite: 1 },
        ])
        // L'annuncio alle famiglie parte UNA volta sola, alla fine, per tutte le uscite della richiesta.
        expect(h.annuncia).toHaveBeenCalledTimes(1)
        expect(h.annuncia.mock.calls[0][1]).toBe('gallery/programmate:PATCH')
        // La route non scrive da sé le colonne dell'uscita: le scrive la porta d'uscita.
        expect(scrittureSu('galleria_media_v2')).toHaveLength(0)
    })

    it('con DUE uscite l’annuncio parte UNA volta sola, DOPO l’ultimo rilascio', async () => {
        const ordine: string[] = []
        h.rilascia.mockImplementation(async (_s: unknown, a: { mediaId: string }) => {
            ordine.push(`rilascia:${a.mediaId}`)
            if (a.mediaId === PROG_FERMA) return { righe: [{ media_id: a.mediaId, sede_id: SEDE_A, autore_id: EDU_A, esito: 'trattenuta' }] }
            if (a.mediaId === VIVA) return { righe: [] }
            return { righe: [{ media_id: a.mediaId, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] }
        })
        h.annuncia.mockImplementation(async () => { ordine.push('annuncia'); return { annunciati: 2, falliti: 0 } })
        const res = await chiama({ ids: [PROG_1, PROG_FERMA, PROG_DI_X, VIVA], azione: 'pubblica_subito' }, SEGR_A)
        expect((await res.json()).esiti.map((e: { esito: string }) => e.esito)).toEqual(['pubblicata', 'ferma-liberatoria', 'pubblicata', 'non-programmata'])
        expect(h.annuncia).toHaveBeenCalledTimes(1)
        expect(ordine).toEqual([`rilascia:${PROG_1}`, `rilascia:${PROG_FERMA}`, `rilascia:${PROG_DI_X}`, `rilascia:${VIVA}`, 'annuncia'])
    })

    it('guasto del rilascio al SECONDO id → 500 di sempre, log con entita_id del secondo e n_fatte 1, nessun annuncio', async () => {
        h.rilascia
            .mockResolvedValueOnce({ righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] })
            .mockResolvedValueOnce({ errore: { code: 'XX000', message: 'boom' } })
        const res = await chiama({ ids: [PROG_1, PROG_DI_X], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(500)
        expect((await res.json()).codice).toBe('SCRITTURA_FALLITA')
        const errore = h.logEvento.mock.calls.filter((c) => c[1] === 'error').map((c) => c[2] as Riga).find((c) => c.evento === 'rpc:galleria_programmate_rilascia')
        expect(errore).toMatchObject({ entita_id: PROG_DI_X, azione: 'pubblica_subito', n: 2, n_fatte: 1, n_uscite_da_annunciare: 1 })
        expect(h.annuncia).not.toHaveBeenCalled()
    })

    it('un 500 a metà elenco (rilascio e UPDATE) e il 503 «non disponibile» dicono a `withRoute` che l’errore è già registrato: niente riga doppia', async () => {
        h.rilascia.mockResolvedValueOnce({ errore: { code: 'XX000', message: 'boom' } })
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(500)
        expect(h.segnalaErroreLoggato).toHaveBeenCalledTimes(1)
        h.segnalaErroreLoggato.mockClear()
        h.fallisciUpdateDa = PROG_1
        const res2 = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res2.status).toBe(500)
        expect(h.segnalaErroreLoggato).toHaveBeenCalledTimes(1)
        h.segnalaErroreLoggato.mockClear()
        h.fallisciUpdateDa = null
        h.colonneAssenti = true
        const res3 = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res3.status).toBe(503)
        expect(h.segnalaErroreLoggato).toHaveBeenCalledTimes(1)
    })

    it('guasto dell’UPDATE di cambia_orario al SECONDO id → 500, log con entita_id del secondo e n_fatte 1', async () => {
        h.fallisciUpdateDa = PROG_DI_X
        const res = await chiama({ ids: [PROG_1, PROG_DI_X], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res.status).toBe(500)
        expect((await res.json()).codice).toBe('SCRITTURA_FALLITA')
        const errore = h.logEvento.mock.calls.filter((c) => c[1] === 'error').map((c) => c[2] as Riga).find((c) => c.evento === 'db:galleria_media_v2')
        expect(errore).toMatchObject({ entita_id: PROG_DI_X, azione: 'cambia_orario', n: 2, n_fatte: 1 })
    })

    it('se nessuna è uscita non si annuncia niente', async () => {
        h.rilascia.mockResolvedValue({ righe: [{ media_id: PROG_FERMA, sede_id: SEDE_A, autore_id: EDU_A, esito: 'trattenuta' }] })
        const res = await chiama({ ids: [PROG_FERMA], azione: 'pubblica_subito' }, SEGR_A)
        expect((await res.json()).esiti).toEqual([{ id: PROG_FERMA, esito: 'ferma-liberatoria' }])
        expect(h.annuncia).not.toHaveBeenCalled()
    })

    it('un annuncio che fallisce NON rovescia l’uscita: la risposta è 200 e il giro ritenta', async () => {
        h.rilascia.mockResolvedValue({ righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] })
        h.annuncia.mockResolvedValue({ annunciati: 0, falliti: 1 })
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([{ id: PROG_1, esito: 'pubblicata' }])
        expect(eventi().some((c) => c[1] === 'warn' && (c[2] as Riga).esito === 'annuncio-uscite-incompleto')).toBe(true)
    })
})

describe('PATCH /api/gallery/programmate — chi può agire', () => {
    it('un id senza titolo → non-autorizzata, NESSUNA scrittura su quell’id, warn nei log; un id inesistente → non-trovata; gli altri vanno avanti', async () => {
        h.rilascia.mockResolvedValue({ righe: [{ media_id: PROG_DI_X, sede_id: SEDE_A, autore_id: EDU_X, esito: 'uscita' }] })
        // EDU_X ha caricato PROG_DI_X: può. PROG_1 l'ha caricato EDU_A e non riguarda le classi di EDU_X: non può.
        const res = await chiama({ ids: [PROG_DI_X, PROG_1, MAI_ESISTITA], azione: 'pubblica_subito' }, EDU_X)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([
            { id: PROG_DI_X, esito: 'pubblicata' },
            { id: PROG_1, esito: 'non-autorizzata' },
            { id: MAI_ESISTITA, esito: 'non-trovata' },
        ])
        expect(h.rilascia).toHaveBeenCalledTimes(1)
        expect(h.rilascia.mock.calls[0][1]).toMatchObject({ mediaId: PROG_DI_X })
        expect(eventi().some((c) => c[1] === 'warn' && (c[2] as Riga).esito === 'non-autorizzata' && (c[2] as Riga).entita_id === PROG_1)).toBe(true)
    })

    it('una maestra che non ha caricato il media e non ha le sue classi non lo riprogramma (stessa regola del DELETE)', async () => {
        const res = await chiama({ ids: [PROG_1, PROG_FERMA], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, EDU_X)
        expect((await res.json()).esiti).toEqual([
            { id: PROG_1, esito: 'non-autorizzata' },
            { id: PROG_FERMA, esito: 'non-autorizzata' },
        ])
        expect(scrittureSu('galleria_media_v2')).toHaveLength(0)
        expect(mediaDi(PROG_1).programmata_per).toBe(PROGRAMMATA_ORIGINALE)
    })

    it('la segreteria di un plesso non tocca un media di un altro plesso: per lei NON ESISTE (non-trovata, non un oracolo fra sedi)', async () => {
        const res = await chiama({ ids: [PROG_SEDE_B], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect((await res.json()).esiti).toEqual([{ id: PROG_SEDE_B, esito: 'non-trovata' }])
        expect(mediaDi(PROG_SEDE_B).programmata_per).toBe(PROGRAMMATA_ORIGINALE)
        expect(scrittureSu('galleria_media_v2')).toHaveLength(0)
    })

    it('un genitore → 403 dal gate, senza leggere né scrivere niente', async () => {
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, GENITORE)
        expect(res.status).toBe(403)
        expect(h.scritture).toHaveLength(0)
        expect(h.rilascia).not.toHaveBeenCalled()
    })

    it('senza identità → 401', async () => {
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' })
        expect(res.status).toBe(401)
        expect(h.rilascia).not.toHaveBeenCalled()
    })
})

describe('PATCH /api/gallery/programmate — anno scolastico chiuso: il motivo vero', () => {
    it.each(['SEZIONE_SOLA_LETTURA', 'SEZIONE_IN_CHIUSURA'])(
        'rifiuto %s → esito `anno-chiuso` per quell’id (non «non-autorizzata»), il warn porta il codice, nessuna scrittura su di lui',
        async (codice) => {
            h.annoRifiutatoPer = { [PROG_DI_X]: codice }
            h.rilascia.mockResolvedValue({ righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] })
            const res = await chiama({ ids: [PROG_1, PROG_DI_X], azione: 'pubblica_subito' }, SEGR_A)
            expect(res.status).toBe(200)
            expect((await res.json()).esiti).toEqual([
                { id: PROG_1, esito: 'pubblicata' },
                { id: PROG_DI_X, esito: 'anno-chiuso' },
            ])
            // Per l'id dell'anno chiuso non si scrive niente: il rilascio parte solo per l'altro.
            expect(h.rilascia).toHaveBeenCalledTimes(1)
            expect(h.rilascia.mock.calls[0][1]).toMatchObject({ mediaId: PROG_1 })
            const warn = eventi().find((c) => c[1] === 'warn' && (c[2] as Riga).entita_id === PROG_DI_X)?.[2] as Riga
            expect(warn).toMatchObject({ operazione: 'gallery/programmate:PATCH', esito: 'anno-chiuso', error_code: codice })
            // e NON il vecchio esito del rifiuto per titolo
            expect(eventi().some((c) => (c[2] as Riga).esito === 'non-autorizzata' && (c[2] as Riga).entita_id === PROG_DI_X)).toBe(false)
        },
    )

    it('anche per «Cambia orario»: `anno-chiuso`, l’orario della riga non cambia', async () => {
        h.annoRifiutatoPer = { [PROG_1]: 'SEZIONE_SOLA_LETTURA' }
        const res = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect((await res.json()).esiti).toEqual([{ id: PROG_1, esito: 'anno-chiuso' }])
        expect(mediaDi(PROG_1).programmata_per).toBe(PROGRAMMATA_ORIGINALE)
        expect(scrittureSu('galleria_media_v2')).toHaveLength(0)
    })

    it('ORDINE dei controlli: l’anno viene DOPO il permesso: un contenuto non tuo, in anno chiuso, è `non-autorizzata`', async () => {
        h.annoRifiutatoPer = { [PROG_1]: 'SEZIONE_SOLA_LETTURA' }
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, EDU_X)
        expect((await res.json()).esiti).toEqual([{ id: PROG_1, esito: 'non-autorizzata' }])
        expect(eventi().some((c) => (c[2] as Riga).esito === 'anno-chiuso')).toBe(false)
        expect(h.rilascia).not.toHaveBeenCalled()
    })

    it('ORDINE dei controlli: l’anno viene DOPO «ancora programmata»: un contenuto già uscito, in anno chiuso, è `non-programmata` (niente «usciranno da soli»)', async () => {
        h.annoRifiutatoPer = { [VIVA]: 'SEZIONE_IN_CHIUSURA', [PROG_CESTINATA]: 'SEZIONE_IN_CHIUSURA' }
        const res = await chiama({ ids: [VIVA, PROG_CESTINATA], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect((await res.json()).esiti).toEqual([
            { id: VIVA, esito: 'non-programmata' },
            { id: PROG_CESTINATA, esito: 'non-programmata' },
        ])
        expect(eventi().some((c) => (c[2] as Riga).esito === 'anno-chiuso')).toBe(false)
        expect(h.scritture).toHaveLength(0)
    })

    it('un rifiuto vero (nessun titolo) resta `non-autorizzata`, con il suo warn di sempre', async () => {
        const res = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, EDU_X)
        expect((await res.json()).esiti).toEqual([{ id: PROG_1, esito: 'non-autorizzata' }])
        expect(eventi().some((c) => c[1] === 'warn' && (c[2] as Riga).esito === 'non-autorizzata' && (c[2] as Riga).entita_id === PROG_1)).toBe(true)
        expect(eventi().some((c) => (c[2] as Riga).esito === 'anno-chiuso')).toBe(false)
    })

    it('un altro 403 della regola del titolo (es. anno senza riga) NON diventa `anno-chiuso`', async () => {
        h.annoRifiutatoPer = { [PROG_1]: 'ANNO_RIGA_ASSENTE' }
        const res = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect((await res.json()).esiti).toEqual([{ id: PROG_1, esito: 'non-autorizzata' }])
    })
})

describe('PATCH /api/gallery/programmate — database non migrato', () => {
    it('colonne assenti in lettura → 503 CARICAMENTO_NON_DISPONIBILE, nessuna scrittura', async () => {
        h.colonneAssenti = true
        const res = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res.status).toBe(503)
        expect((await res.json()).codice).toBe('CARICAMENTO_NON_DISPONIBILE')
        expect(h.scritture).toHaveLength(0)
    })

    it('manca solo `anno_id` (database senza lo schema dell’anno): «Pubblica subito» funziona, e la sede resta filtrata', async () => {
        h.annoAssente = true
        h.rilascia.mockResolvedValue({ righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] })
        h.annuncia.mockResolvedValue({ annunciati: 1, falliti: 0 })
        const res = await chiama({ ids: [PROG_1, PROG_SEDE_B], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(200)
        expect((await res.json()).esiti).toEqual([
            { id: PROG_1, esito: 'pubblicata' },
            { id: PROG_SEDE_B, esito: 'non-trovata' },
        ])
        expect(h.rilascia).toHaveBeenCalledTimes(1)
        expect(evento('degrado-anno-id-assente')).toMatchObject({ operazione: 'gallery/programmate:PATCH' })
    })

    it('«Cambia orario»: l’UPDATE risponde PGRST204 (colonna assente) dopo una lettura riuscita → 503 col codice, errore già registrato, niente scritto', async () => {
        h.soloUpdateColonnaAssente = true
        const res = await chiama({ ids: [PROG_1], azione: 'cambia_orario', programmata_per: NUOVO_ORARIO }, SEGR_A)
        expect(res.status).toBe(503)
        expect((await res.json()).codice).toBe('CARICAMENTO_NON_DISPONIBILE')
        expect(h.segnalaErroreLoggato).toHaveBeenCalledTimes(1)
        expect(evento('programmate-non-disponibili')).toMatchObject({ motivo: 'scrittura-colonne-assenti' })
        expect(h.scritture).toHaveLength(0)
        expect(h.annuncia).not.toHaveBeenCalled()
    })

    it('la porta d’uscita non esiste (PGRST202) → 503 CARICAMENTO_NON_DISPONIBILE, e niente annuncio', async () => {
        h.rilascia.mockResolvedValue({ errore: { code: 'PGRST202', message: 'funzione inesistente' } })
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(503)
        expect((await res.json()).codice).toBe('CARICAMENTO_NON_DISPONIBILE')
        expect(h.annuncia).not.toHaveBeenCalled()
    })

    it('un guasto vero della porta d’uscita → 500 con codice (non 503: non è un impianto senza la funzione)', async () => {
        h.rilascia.mockResolvedValue({ errore: { code: 'XX000', message: 'boom' } })
        const res = await chiama({ ids: [PROG_1], azione: 'pubblica_subito' }, SEGR_A)
        expect(res.status).toBe(500)
        expect((await res.json()).codice).toBeTruthy()
    })
})

describe('PATCH /api/gallery/programmate — osservabilità', () => {
    it('log di successo con operazione, azione, n e n_riuscite — e senza nomi né didascalie', async () => {
        h.rilascia.mockImplementation(async (_s: unknown, a: { mediaId: string }) =>
            a.mediaId === PROG_1
                ? { righe: [{ media_id: PROG_1, sede_id: SEDE_A, autore_id: EDU_A, esito: 'uscita' }] }
                : { righe: [] })
        await chiama({ ids: [PROG_1, VIVA], azione: 'pubblica_subito' }, SEGR_A)
        const ok = eventi().find((c) => c[1] === 'info' && (c[2] as Riga).esito === 'ok')?.[2] as Riga
        expect(ok).toMatchObject({ operazione: 'gallery/programmate:PATCH', azione: 'pubblica_subito', n: 2, n_riuscite: 1 })
        expect(tuttiILog()).not.toContain(DIDASCALIA)
        expect(tuttiILog()).not.toContain('Inventata')
        expect(evento('ok')).toBeDefined()
    })
})
