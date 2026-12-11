import { describe, it, expect, vi, beforeEach } from 'vitest'

/* ════════════════════════════════════════════════════════════════════════════
 * GALLERIA PROGRAMMATA — LA LETTURA DELLA ROUTE (`GET /api/gallery`)
 *
 * Tre cose, e le prove stanno sul registro delle query del finto database:
 *   (A) l'elenco «Programmate» (`stato=programmate`) per chi ha caricato o gestisce;
 *   (B) le viste «vive» (sede, classe, famiglia di riserva) portano `programmata_per IS NULL`;
 *   (C) il degrado a SCALINI su un database senza la colonna nuova: mai perdere il filtro di sede
 *       o quello del cestino prima di quello nuovo.
 * La proiezione per la famiglia ha il suo blocco in fondo (`proiettaPerGenitore`).
 *
 * Il finto PostgREST applica i filtri davvero (`.is`, `.not`, `.in`, `.order`, `.range`) e fallisce
 * con `42703` quando la query nomina una colonna che il «database» non ha. Niente dati veri: uuid
 * e nomi sono inventati (repository pubblico, minori in produzione).
 * ════════════════════════════════════════════════════════════════════════════ */

// uuid validi (z.guid: 8-4-4-4-12), tutti inventati.
const SEDE_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const SEDE_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const SEGR_A = '5e9e0000-0000-4000-8000-00000000000a'
const EDU_A = 'edu00000-0000-4000-8000-00000000000a'
const ALU_A1 = 'a1a1a1a1-1111-4111-8111-111111111111'
const ALU_B1 = 'b1b1b1b1-3333-4333-8333-333333333333'
const FOTO_A = 'f0100000-0000-4000-8000-000000000001'
const FOTO_A2 = 'f0100000-0000-4000-8000-000000000002'
const FOTO_B = 'f0200000-0000-4000-8000-00000000000b'
const CESTINATA = 'c0300000-0000-4000-8000-000000000003'


type Riga = Record<string, unknown>

const h = vi.hoisted(() => ({
    requireStaff: vi.fn(),
    requireDocente: vi.fn(),
    requireParentOfStudent: vi.fn(),
    logEvento: vi.fn(),
    // Lo stato del finto database, riscritto in `beforeEach`.
    media: [] as Array<Record<string, unknown>>,
    alunni: [] as Array<Record<string, unknown>>,
    sections: [] as Array<Record<string, unknown>>,
    utenti: [] as Array<Record<string, unknown>>,
    utentiScuole: [] as Array<Record<string, unknown>>,
    schools: [] as Array<Record<string, unknown>>,
    notifiche: [] as Array<Record<string, unknown>>,
    /** Ogni operazione di SCRITTURA eseguita, in ordine. L'unica prova che conta. */
    scritture: [] as Array<{ tabella: string; op: 'insert' | 'update' | 'delete'; patch?: Riga; toccate?: number }>,
    /** Codice PostgREST per le query che nominano una colonna del CESTINO. */
    erroreCestino: null as string | null,
    /** Codice PostgREST per le query che nominano `programmata_per` (la sola colonna nuova). */
    erroreProgrammata: null as string | null,
    /** Codice PostgREST per le query che filtrano per `scuola_id`. */
    erroreSede: null as string | null,
    /** Codice PostgREST per la lettura di UNA riga di `utenti` (il ruolo di chi opera). */
    erroreRuolo: null as string | null,
}))

// I gate: le identità si iniettano, il resto della route è reale.
// Il controllo dell'anno della riga (lotto 8) ha i suoi test in `gallery-classe-passata`: qui le righe del finto non portano `anno_id`.
vi.mock('@/lib/auth/scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/scope')>()),
  assertRigaDiAnnoScrivibile: async () => null,
}))
vi.mock('@/lib/auth/require-staff', () => ({
    requireStaff: h.requireStaff,
    requireDocente: h.requireDocente,
}))
vi.mock('@/lib/auth/require-parent', () => ({ requireParentOfStudent: h.requireParentOfStudent }))

// ⚠️ `@/lib/gallery/cestino` NON è mockato: `soloVive`/`soloNelCestino` sono
// quelli veri, quindi la condizione che finisce nella query la decide il codice
// di produzione e non questo file. Mockarli renderebbe verde una route che ha
// dimenticato il filtro — cioè esattamente il difetto da cui questo file guarda.
// Stessa cosa per `@/lib/audit/scrittura`: l'audit si verifica sulla RIGA
// scritta, non sulla chiamata, perché `logScrittura` scarta gli `entita_id` che
// non sono uuid e una riga mai scritta è già capitata in questo repo.
vi.mock('@/lib/logging/logger', async (orig) => ({
    ...(await orig<typeof import('@/lib/logging/logger')>()),
    logEvento: h.logEvento,
}))

// ─────────────────────────────────────────────────────────────────────────────
// Il finto PostgREST — piccolo, ma esegue davvero i filtri e le mutazioni.
// ─────────────────────────────────────────────────────────────────────────────
type Stato = {
    tabella: string
    op: 'select' | 'insert' | 'update' | 'delete'
    patch: Riga | null
    head: boolean
    eq: Array<[string, unknown]>
    dentro: Array<[string, unknown[]]>
    contiene: Array<[string, unknown[]]>
    gte: Array<[string, string]>
    lte: Array<[string, string]>
    lt: Array<[string, string]>
    is: Array<[string, boolean | null]>
    non: Array<[string, string, unknown]>
    or: string[]
    ordine: Array<{ col: string; asc: boolean }>
}

/** Spezza `a,and(b,c),d` sulle virgole di PRIMO livello. */
function pezzi(s: string): string[] {
    const out: string[] = []
    let prof = 0
    let corrente = ''
    for (const ch of s) {
        if (ch === '(' || ch === '{') prof++
        else if (ch === ')' || ch === '}') prof--
        if (ch === ',' && prof === 0) {
            out.push(corrente)
            corrente = ''
            continue
        }
        corrente += ch
    }
    if (corrente) out.push(corrente)
    return out
}

/** Gli elementi di `{a,b}` / `{"NOME"}`. */
function insieme(s: string): string[] {
    return s
        .replace(/^\{|\}$/g, '')
        .split(',')
        .map((v) => v.trim().replace(/^"|"$/g, ''))
        .filter(Boolean)
}

/** Valuta una condizione PostgREST come quelle che costruisce la route. */
function condizione(riga: Riga, cond: string): boolean {
    const c = cond.trim()
    if (c.startsWith('and(')) {
        return pezzi(c.slice(4, -1)).every((sub) => condizione(riga, sub))
    }
    const m = /^([a-z_]+)\.(eq|cs|ov|is)\.(.*)$/.exec(c)
    if (!m) throw new Error(`condizione non emulata dal finto DB: ${c}`)
    const [, col, op, val] = m
    const v = riga[col]
    if (op === 'eq') return String(v) === val
    if (op === 'is') return val === 'null' ? v === null || v === undefined : String(v) === val
    const attesi = insieme(val)
    const presenti = Array.isArray(v) ? (v as unknown[]).map(String) : []
    if (op === 'cs') return attesi.every((a) => presenti.includes(a))
    return attesi.some((a) => presenti.includes(a)) // ov
}

function righeDi(tabella: string): Riga[] {
    if (tabella === 'galleria_media_v2') return h.media
    if (tabella === 'alunni') return h.alunni
    if (tabella === 'sections') return h.sections
    if (tabella === 'utenti') return h.utenti
    if (tabella === 'utenti_scuole') return h.utentiScuole
    if (tabella === 'schools') return h.schools
    if (tabella === 'notifiche') return h.notifiche
    return []
}

/**
 * Le colonne che su un database NON migrato non esistono. `erroreCestino` scatta
 * SOLO se la query le nomina: è ciò che rende il degrado una misura invece di
 * un'asserzione — una query che non le nomina deve continuare a funzionare, e
 * l'isolamento di sede non deve cadere insieme a loro.
 */
const COLONNE_CESTINO = new Set(['eliminato_il', 'eliminato_da', 'file_rimosso_il'])

const COLONNE_PROGRAMMATE = new Set(['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo'])

/** Una query «nomina» la colonna nuova se la filtra o la ordina: è ciò che fa fallire un database non migrato. */
function nominaLeProgrammate(s: Stato): boolean {
    return (
        s.is.some(([c]) => COLONNE_PROGRAMMATE.has(c)) ||
        s.non.some(([c]) => COLONNE_PROGRAMMATE.has(c)) ||
        s.ordine.some(({ col }) => COLONNE_PROGRAMMATE.has(col))
    )
}

function nominaIlCestino(s: Stato): boolean {
    return (
        s.is.some(([c]) => COLONNE_CESTINO.has(c)) ||
        s.non.some(([c]) => COLONNE_CESTINO.has(c)) ||
        s.lt.some(([c]) => COLONNE_CESTINO.has(c)) ||
        s.ordine.some(({ col }) => COLONNE_CESTINO.has(col)) ||
        Object.keys(s.patch ?? {}).some((c) => COLONNE_CESTINO.has(c))
    )
}

function filtra(s: Stato): Riga[] {
    let righe = righeDi(s.tabella).slice()
    for (const [col, val] of s.eq) righe = righe.filter((r) => r[col] === val)
    for (const [col, vals] of s.dentro) righe = righe.filter((r) => vals.includes(r[col] as never))
    for (const [col, vals] of s.contiene) {
        righe = righe.filter((r) => {
            const v = Array.isArray(r[col]) ? (r[col] as unknown[]).map(String) : []
            return vals.every((x) => v.includes(String(x)))
        })
    }
    for (const [col, val] of s.gte) righe = righe.filter((r) => String(r[col]) >= val)
    for (const [col, val] of s.lte) righe = righe.filter((r) => String(r[col]) <= val)
    for (const [col, val] of s.lt) righe = righe.filter((r) => String(r[col] ?? '') < val)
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
    // `.or()` chiamata più volte ⇒ le condizioni si sommano in AND (come PostgREST).
    for (const espressione of s.or) {
        righe = righe.filter((r) => pezzi(espressione).some((c) => condizione(r, c)))
    }
    for (const { col, asc } of [...s.ordine].reverse()) {
        righe.sort((x, y) => {
            const a = String(x[col] ?? '')
            const b = String(y[col] ?? '')
            return asc ? a.localeCompare(b) : b.localeCompare(a)
        })
    }
    return righe
}

/** L'errore da restituire a questa query, se l'impianto non ha le colonne. */
function erroreDi(s: Stato): { code: string } | null {
    if (h.erroreCestino && (nominaIlCestino(s) || nominaLeProgrammate(s))) return { code: h.erroreCestino }
    if (h.erroreProgrammata && nominaLeProgrammate(s)) return { code: h.erroreProgrammata }
    if (h.erroreSede && (s.dentro.some(([c]) => c === 'scuola_id') || 'scuola_id' in (s.patch ?? {}))) {
        return { code: h.erroreSede }
    }
    return null
}

/** Esegue la query/mutazione e restituisce la risposta PostgREST. */
function esegui(s: Stato): { data: Riga[] | null; count: number | null; error: { code: string } | null } {
    const err = erroreDi(s)
    if (err) return { data: null, count: null, error: err }

    if (s.op === 'insert') {
        const riga = { id: `nuovo-${h.scritture.length}`, ...(s.patch ?? {}) }
        righeDi(s.tabella).push(riga)
        h.scritture.push({ tabella: s.tabella, op: 'insert', patch: s.patch ?? {} })
        return { data: [riga], count: 1, error: null }
    }

    const colpite = filtra(s)

    if (s.op === 'update') {
        for (const r of colpite) Object.assign(r, s.patch ?? {})
        h.scritture.push({ tabella: s.tabella, op: 'update', patch: s.patch ?? {}, toccate: colpite.length })
        return { data: colpite, count: colpite.length, error: null }
    }

    if (s.op === 'delete') {
        const tavolo = righeDi(s.tabella)
        for (const r of colpite) {
            const i = tavolo.indexOf(r)
            if (i >= 0) tavolo.splice(i, 1)
        }
        h.scritture.push({ tabella: s.tabella, op: 'delete', toccate: colpite.length })
        return { data: colpite, count: colpite.length, error: null }
    }

    // `head: true` è il conteggio senza righe (`select('id', { count, head })`).
    return { data: s.head ? null : colpite, count: colpite.length, error: null }
}

const adminClient = {
    from(tabella: string) {
        const s: Stato = {
            tabella, op: 'select', patch: null, head: false,
            eq: [], dentro: [], contiene: [], gte: [], lte: [], lt: [], is: [], non: [],
            or: [], ordine: [],
        }
        const b: Record<string, unknown> = {}
        b.select = (_cols?: string, opt?: { head?: boolean }) => {
            if (opt?.head) s.head = true
            return b
        }
        b.insert = (row: Riga) => {
            s.op = 'insert'
            s.patch = row
            return b
        }
        b.update = (row: Riga) => {
            s.op = 'update'
            s.patch = row
            return b
        }
        b.delete = () => {
            s.op = 'delete'
            return b
        }
        b.eq = (col: string, val: unknown) => { s.eq.push([col, val]); return b }
        b.in = (col: string, vals: unknown[]) => { s.dentro.push([col, vals]); return b }
        b.contains = (col: string, vals: unknown[]) => { s.contiene.push([col, vals]); return b }
        b.gte = (col: string, val: string) => { s.gte.push([col, val]); return b }
        b.lte = (col: string, val: string) => { s.lte.push([col, val]); return b }
        b.lt = (col: string, val: string) => { s.lt.push([col, val]); return b }
        b.is = (col: string, val: boolean | null) => { s.is.push([col, val]); return b }
        b.not = (col: string, op: string, val: unknown) => { s.non.push([col, op, val]); return b }
        b.or = (espressione: string) => { s.or.push(espressione); return b }
        b.order = (col: string, opt?: { ascending?: boolean }) => {
            s.ordine.push({ col, asc: opt?.ascending !== false })
            return b
        }
        b.range = async (da: number, a: number) => {
            const r = esegui(s)
            if (r.error) return r
            return { data: (r.data ?? []).slice(da, a + 1), count: r.count, error: null }
        }
        b.maybeSingle = async () => {
            if (h.erroreRuolo && s.tabella === 'utenti') return { data: null, error: { code: h.erroreRuolo } }
            const r = esegui(s)
            return { data: r.error ? null : (r.data ?? [])[0] ?? null, error: r.error }
        }
        b.single = async () => {
            const r = esegui(s)
            return { data: r.error ? null : (r.data ?? [])[0] ?? null, error: r.error }
        }
        b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve(esegui(s)).then(res, rej)
        return b
    },
    storage: {
        from: () => ({
            createSignedUrls: async (percorsi: string[]) => ({
                data: percorsi.map((p) => ({ path: p, signedUrl: `https://firmato.test/${p}`, error: null })),
                error: null,
            }),
        }),
    },
}

vi.mock('@/lib/supabase/server-client', () => ({
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
    createAdminClient: async () => adminClient,
}))


import { GET } from '@/app/api/gallery/route'
import { proiettaPerGenitore } from '@/app/api/gallery/proiezione'

const getReq = (qs: string) => new Request(`http://localhost/api/gallery${qs ? `?${qs}` : ''}`)

const SEGRETERIA_A = { id: SEGR_A, role: 'segreteria', scuola_id: SEDE_A }
const MAESTRA_A = { id: EDU_A, role: 'educator', scuola_id: SEDE_A }

const PROG_1 = 'f0300000-0000-4000-8000-000000000001' // programmata più tardi
const PROG_2 = 'f0300000-0000-4000-8000-000000000002' // programmata prima
const PROG_B = 'f0300000-0000-4000-8000-00000000000b' // programmata, altra sede
const PROG_CESTINO = 'f0300000-0000-4000-8000-000000000003' // programmata ma nel cestino

const eventi = () => h.logEvento.mock.calls.filter((c) => c[0] === 'galleria')
const esiti = () => eventi().map((c) => (c[2] as { esito?: string } | undefined)?.esito)
const ids = async (res: Response) => ((await res.json()).media as Array<{ id: string }>).map((m) => m.id)

const riga = (id: string, extra: Riga): Riga => ({
    id, scuola_id: SEDE_A, uploaded_by: EDU_A, file_url: `uploads/a/${id}.jpg`, file_type: 'foto',
    caption: null, tag_students: [], is_broadcast: false, target_classes: null,
    created_at: '2026-09-01T08:00:00.000Z', eliminato_il: null, eliminato_da: null, file_rimosso_il: null,
    programmata_per: null, pubblicata_il: null, annuncio_il: null, trattenuta_il: null, trattenuta_motivo: null,
    ...extra,
})

beforeEach(() => {
    vi.clearAllMocks()
    h.requireStaff.mockResolvedValue({ user: { ...SEGRETERIA_A } })
    h.requireDocente.mockResolvedValue({ user: { ...SEGRETERIA_A } })
    h.requireParentOfStudent.mockResolvedValue({ user: { id: 'gen-1', role: 'genitore', scuola_id: null } })
    h.erroreCestino = null
    h.erroreProgrammata = null
    h.erroreSede = null
    h.erroreRuolo = null
    h.scritture = []
    h.schools = [{ id: SEDE_A }, { id: SEDE_B }]
    h.utentiScuole = []
    h.utenti = [
        { id: SEGR_A, ruolo: 'segreteria', scuola_id: SEDE_A, nome: 'Anna', cognome: 'Inventata', first_name: null, last_name: null },
        { id: EDU_A, ruolo: 'educator', scuola_id: SEDE_A, nome: 'Maestra', cognome: 'Inventata', first_name: null, last_name: null },
    ]
    h.sections = []
    h.alunni = [
        { id: ALU_A1, nome: 'Primo', cognome: 'Della A', classe_sezione: 'GIRASOLI', section_id: null, scuola_id: SEDE_A },
        { id: ALU_B1, nome: 'Unico', cognome: 'Della B', classe_sezione: 'GIRASOLI', section_id: null, scuola_id: SEDE_B },
    ]
    h.notifiche = []
    h.media = [
        riga(FOTO_A, { tag_students: [ALU_A1], created_at: '2026-09-01T08:00:00.000Z' }),
        riga(FOTO_A2, { is_broadcast: true, target_classes: ['GIRASOLI'], created_at: '2026-09-04T08:00:00.000Z' }),
        riga(FOTO_B, { scuola_id: SEDE_B, tag_students: [ALU_B1], created_at: '2026-09-05T08:00:00.000Z' }),
        riga(CESTINATA, { eliminato_il: '2026-09-10T10:00:00.000Z', eliminato_da: SEGR_A, created_at: '2026-09-02T08:00:00.000Z' }),
        riga(PROG_1, {
            is_broadcast: true, target_classes: ['GIRASOLI'], created_at: '2026-09-20T08:00:00.000Z',
            programmata_per: '2026-12-20T07:00:00.000Z',
        }),
        riga(PROG_2, {
            tag_students: [ALU_A1], created_at: '2026-09-21T08:00:00.000Z',
            programmata_per: '2026-12-12T07:00:00.000Z',
        }),
        riga(PROG_B, { scuola_id: SEDE_B, created_at: '2026-09-22T08:00:00.000Z', programmata_per: '2026-12-11T07:00:00.000Z' }),
        riga(PROG_CESTINO, {
            created_at: '2026-09-23T08:00:00.000Z', programmata_per: '2026-12-13T07:00:00.000Z',
            eliminato_il: '2026-09-24T10:00:00.000Z', eliminato_da: SEGR_A,
        }),
    ]
})

/* ────────────────────────────────────────────────────────────────────────────
 * (A) L'ELENCO «PROGRAMMATE»
 * ──────────────────────────────────────────────────────────────────────────── */
describe('(A) GET ?stato=programmate', () => {
    it('la segreteria vede SOLO le programmate della sua sede, non cestinate, per data di uscita crescente', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        expect(res.status).toBe(200)
        const j = await res.json()
        expect((j.media as Array<{ id: string }>).map((m) => m.id)).toEqual([PROG_2, PROG_1])
        expect(j.total).toBe(2)
        expect(j).toMatchObject({ limit: 30, offset: 0 })
    })

    it('le righe portano le colonne nuove, tutte e cinque, e `created_at` è quello vero', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        const primo = (await res.json()).media[0] as Riga
        for (const c of ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo']) {
            expect(primo, c).toHaveProperty(c)
        }
        expect(primo.programmata_per).toBe('2026-12-12T07:00:00.000Z')
        expect(primo.created_at).toBe('2026-09-21T08:00:00.000Z')
    })

    it('a parità di uscita ordina per `created_at`', async () => {
        h.media.find((m) => m.id === PROG_1)!.programmata_per = '2026-12-12T07:00:00.000Z'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        // PROG_1 è stata caricata prima (20/09) di PROG_2 (21/09)
        expect(await ids(res)).toEqual([PROG_1, PROG_2])
    })

    it('`date` è ignorata: l\'elenco non si restringe a un giorno di caricamento', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate&date=2026-01-01`))
        expect(await ids(res)).toEqual([PROG_2, PROG_1])
    })

    it('resta dentro la SEDE: la programmata dell\'altro plesso non c\'è', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        expect(await ids(res)).not.toContain(PROG_B)
    })

    it('il docente con `classe` ha lo stesso perimetro della galleria di classe', async () => {
        h.requireDocente.mockResolvedValue({ user: { ...MAESTRA_A } })
        const res = await GET(getReq('classe=GIRASOLI&stato=programmate'))
        expect(res.status).toBe(200)
        const elenco = await ids(res)
        // PROG_1 è un broadcast per GIRASOLI; PROG_2 ha il tag di un bambino che il finto non lega alla classe (nessuna sezione)
        expect(elenco).toContain(PROG_1)
        expect(elenco).not.toContain(PROG_B)
        expect(elenco).not.toContain(FOTO_A2) // una viva non è mai nell'elenco delle programmate
    })

    it('`studentId` con `stato=programmate` è un 400, prima del gate', async () => {
        const res = await GET(getReq(`studentId=${ALU_A1}&stato=programmate`))
        expect(res.status).toBe(400)
        expect(h.requireParentOfStudent).not.toHaveBeenCalled()
        expect(h.requireStaff).not.toHaveBeenCalled()
        expect(h.requireDocente).not.toHaveBeenCalled()
    })

    it('anche con `scope=sede` il bambino non si mescola alle programmate: 400', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&studentId=${ALU_A1}&stato=programmate`))
        expect(res.status).toBe(400)
    })

    it('senza `classe` né `scope=sede` è un 400 e non arriva al gate', async () => {
        const res = await GET(getReq('stato=programmate'))
        expect(res.status).toBe(400)
        expect(h.requireDocente).not.toHaveBeenCalled()
        expect(h.requireStaff).not.toHaveBeenCalled()
    })

    it('un genitore non ha nessuna strada per arrivarci: `studentId` è vietato e la via di classe è del personale', async () => {
        h.requireDocente.mockResolvedValue({ response: new Response(null, { status: 403 }) })
        const res = await GET(getReq('classe=GIRASOLI&stato=programmate'))
        expect(res.status).toBe(403)
        expect(h.requireParentOfStudent).not.toHaveBeenCalled()
    })

    it('lascia la sua riga di log di vista', async () => {
        await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        const e = eventi().map((c) => c[2] as Riga).find((r) => r.esito === 'vista-programmate')
        expect(e).toMatchObject({ stato: 'programmate', sede_id: SEDE_A, n: 2, total: 2 })
    })
})

/* ────────────────────────────────────────────────────────────────────────────
 * (B) LE VISTE «VIVE» NON MOSTRANO ANCORA CIÒ CHE NON È USCITO
 * ──────────────────────────────────────────────────────────────────────────── */
describe('(B) le viste vive escludono le programmate', () => {
    it('vista di sede', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        const elenco = await ids(res)
        expect(elenco.sort()).toEqual([FOTO_A, FOTO_A2].sort())
    })

    it('vista di classe', async () => {
        h.requireDocente.mockResolvedValue({ user: { ...MAESTRA_A } })
        const res = await GET(getReq('classe=GIRASOLI'))
        const elenco = await ids(res)
        expect(elenco).toContain(FOTO_A2)
        expect(elenco).not.toContain(PROG_1)
        expect(elenco).not.toContain(PROG_2)
    })

    it('vista di famiglia «di riserva» (gate senza legame, lettura da `buildMedia`)', async () => {
        const res = await GET(getReq(`studentId=${ALU_A1}`))
        expect(res.status).toBe(200)
        const elenco = await ids(res)
        expect(elenco).toContain(FOTO_A)
        expect(elenco).not.toContain(PROG_2) // taggata, ma non ancora uscita
    })

    it('anche il cestino non mostra le programmate che non sono nel cestino', async () => {
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=cestino`))
        const elenco = await ids(res)
        expect(elenco).toContain(CESTINATA)
        expect(elenco).not.toContain(PROG_1)
    })
})

/* ────────────────────────────────────────────────────────────────────────────
 * (C) IL DEGRADO A SCALINI — il filtro nuovo cade per primo, gli altri restano
 * ──────────────────────────────────────────────────────────────────────────── */
describe('(C) database senza `programmata_per`', () => {
    it('prima risposta 42703: la seconda lettura TIENE sede e cestino e toglie solo il filtro nuovo', async () => {
        h.erroreProgrammata = '42703'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        expect(res.status).toBe(200)
        const elenco = await ids(res)
        expect(elenco, 'la sede o il cestino sono caduti prima del filtro nuovo').toEqual(
            expect.arrayContaining([FOTO_A, FOTO_A2]),
        )
        expect(elenco).not.toContain(FOTO_B) // altra sede
        expect(elenco).not.toContain(CESTINATA) // cestino ancora filtrato
        expect(esiti()).toContain('degrado-programmate-colonna-assente')
        expect(esiti()).not.toContain('degrado-cestino-colonna-assente')
        expect(esiti()).not.toContain('degrado-scuola-id-assente')
    })

    it('`PGRST204` vale come `42703`', async () => {
        h.erroreProgrammata = 'PGRST204'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        expect(res.status).toBe(200)
        expect(esiti()).toContain('degrado-programmate-colonna-assente')
    })

    it('manca anche il cestino (il DB E2E della CI): si scende ancora, ma la SEDE resta', async () => {
        h.erroreCestino = '42703'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        expect(res.status).toBe(200)
        const elenco = await ids(res)
        expect(elenco).not.toContain(FOTO_B)
        expect(elenco.length).toBeGreaterThan(0)
        expect(esiti()).toEqual(expect.arrayContaining(['degrado-programmate-colonna-assente', 'degrado-cestino-colonna-assente']))
    })

    it('manca `scuola_id` e la sede è una sola: si prosegue senza il filtro di sede, ma si tengono i filtri nuovi', async () => {
        h.erroreSede = '42703'
        h.schools = [{ id: SEDE_A }]
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        expect(res.status).toBe(200)
        const elenco = await ids(res)
        expect(elenco).not.toContain(CESTINATA)
        expect(elenco, 'il degrado della sede ha rimesso in vista una programmata').not.toContain(PROG_1)
    })

    it('`stato=programmate` su un database senza la colonna: 200, elenco vuoto e un `warn`', async () => {
        h.erroreProgrammata = '42703'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}&stato=programmate`))
        expect(res.status).toBe(200)
        const j = await res.json()
        expect(j.media).toEqual([])
        expect(j.total).toBe(0)
        const warn = h.logEvento.mock.calls.find((c) => c[0] === 'galleria' && c[1] === 'warn'
            && (c[2] as { esito?: string }).esito === 'degrado-programmate-colonna-assente')
        expect(warn, 'senza la colonna l\'elenco vuoto è la risposta vera, ma va detto').toBeDefined()
    })

    it('un errore che non è «colonna assente» non si inghiotte: 500', async () => {
        h.erroreProgrammata = '08006'
        const res = await GET(getReq(`scope=sede&scuolaId=${SEDE_A}`))
        expect(res.status).toBe(500)
    })
})

/* ────────────────────────────────────────────────────────────────────────────
 * (D) LA PROIEZIONE PER LA FAMIGLIA
 * ──────────────────────────────────────────────────────────────────────────── */
describe('(D) proiettaPerGenitore e le colonne nuove', () => {
    const media = {
        id: 'm1', tag_students: ['x'], created_at: '2026-09-01T08:00:00.000Z',
        programmata_per: '2026-12-12T07:00:00.000Z', pubblicata_il: '2026-12-12T07:00:12.000Z',
        annuncio_il: '2026-12-12T07:02:00.000Z', trattenuta_il: '2026-12-11T10:00:00.000Z', trattenuta_motivo: 'liberatoria',
    }

    it('al genitore non arriva nessuna delle cinque colonne', () => {
        const out = proiettaPerGenitore(media, true) as Record<string, unknown>
        for (const c of ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo', 'tag_students']) {
            expect(out, c).not.toHaveProperty(c)
        }
    })

    it('al genitore la data è quella di uscita (`pubblicata_il`), non quella di caricamento', () => {
        expect(proiettaPerGenitore(media, true).created_at).toBe('2026-12-12T07:00:12.000Z')
    })

    it('senza `pubblicata_il` (foto di sempre) la data resta `created_at`', () => {
        const { pubblicata_il: _p, ...vecchia } = media
        void _p
        expect(proiettaPerGenitore({ ...vecchia, pubblicata_il: null }, true).created_at).toBe('2026-09-01T08:00:00.000Z')
        expect(proiettaPerGenitore(vecchia, true).created_at).toBe('2026-09-01T08:00:00.000Z')
    })

    it('allo staff arrivano tutte le colonne e `created_at` è invariato', () => {
        const out = proiettaPerGenitore(media, false) as Record<string, unknown>
        expect(out).toEqual(media)
        expect(out.created_at).toBe('2026-09-01T08:00:00.000Z')
    })

    it('non muta l\'originale', () => {
        proiettaPerGenitore(media, true)
        expect(media.programmata_per).toBe('2026-12-12T07:00:00.000Z')
        expect(media.created_at).toBe('2026-09-01T08:00:00.000Z')
    })

    it('la famiglia di riserva, dalla route: nessuna colonna nuova e la data di uscita', async () => {
        h.media.find((m) => m.id === FOTO_A)!.pubblicata_il = '2026-09-01T09:30:00.000Z'
        const res = await GET(getReq(`studentId=${ALU_A1}`))
        const foto = ((await res.json()).media as Array<Riga>).find((m) => m.id === FOTO_A)!
        expect(foto.created_at).toBe('2026-09-01T09:30:00.000Z')
        for (const c of ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo']) {
            expect(foto, c).not.toHaveProperty(c)
        }
    })
})
