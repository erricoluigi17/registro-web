import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { creaFintoSupabase, type DBFinto, type Riga, type Scrittura } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'

/**
 * UNA VOCE DI CATEGORIA MENSA NASCE SOLO DA UNA RICARICA DI TICKET (decisione del titolare, 14/12/2026).
 *
 * IL DIFETTO. I soldi della mensa si potevano registrare in due modi che a schermo si somigliano:
 * la ricarica (`ricarica_ticket_mensa`: voce + incasso + saldo + registro, in una transazione) e una
 * voce NORMALE di categoria Mensa, che scrive solo la contabilità. La segreteria ha usato la seconda
 * 429 volte (misurato in produzione il 14/12/2026): i pasti pagati non sono mai arrivati sul saldo
 * del bambino, che è sceso sotto zero.
 *
 * COSA SI PROVA QUI. Le quattro route TypeScript che scrivono `pagamenti` con una categoria scelta
 * dal client — voce manuale, `genera`, `rate`, e la `PATCH` che sposta una voce verso Mensa —
 * rifiutano con `400 VOCE_MENSA_SOLO_TICKET` e NON scrivono. Le altre categorie passano come prima
 * (controllo positivo: senza, un rifiuto incondizionato lascerebbe verdi tutti i casi di rifiuto).
 * `transazioni` e `componi` hanno i loro casi nei file gemelli.
 *
 * ⚠️ Un errore di LETTURA della categoria non lascia passare: senza sapere che categoria è, la voce
 * non nasce (500), altrimenti la guardia si spegnerebbe in silenzio proprio quando il database arranca.
 */

const h = vi.hoisted(() => ({
    db: {} as Record<string, Record<string, unknown>[]>,
    errori: {} as Record<string, { code: string; message: string }>,
    scritture: [] as unknown[],
    tabelleLette: [] as string[],
    logEvento: vi.fn(),
    logErrore: vi.fn(),
}))

const SEG = '20000000-0000-4000-8000-000000000001'
const AL_1 = 'b0000000-0000-4000-8000-000000000001'
const AL_2 = 'b0000000-0000-4000-8000-000000000002'
const CAT_MENSA = 'd0000000-0000-4000-8000-0000000000aa'
const CAT_GITA = 'd0000000-0000-4000-8000-0000000000bb'
const VOCE_GITA = 'e0000000-0000-4000-8000-000000000001'
const VOCE_RICARICA = 'e0000000-0000-4000-8000-000000000002'

vi.mock('@/lib/auth/require-staff', () => ({
    requireStaff: () => Promise.resolve({ user: { id: SEG, role: 'segreteria', scuola_id: SEDE_A } }),
}))
vi.mock('@/lib/auth/scope', async (importActual) => {
    const vero = await importActual<typeof import('@/lib/auth/scope')>()
    return {
        ...vero,
        assertAlunnoInScope: async () => null,
        resolveScuoleAttive: async () => [SEDE_A, SEDE_B],
        scuoleDiUtente: async () => [SEDE_A],
    }
})
vi.mock('@/lib/audit/scrittura', () => ({ logScrittura: async () => {} }))
vi.mock('@/lib/notifiche/triggers', () => ({ notificaEvento: async () => {} }))
vi.mock('@/lib/supabase/server-client', () => ({
    createAdminClient: async () =>
        creaFintoSupabase(h.db as DBFinto, h.tabelleLette, { errori: h.errori, scritture: h.scritture as Scrittura[] }),
}))
vi.mock('@/lib/logging/logger', async (importActual) => {
    const vero = await importActual<typeof import('@/lib/logging/logger')>()
    return { ...vero, logEvento: h.logEvento, logErrore: h.logErrore }
})

import { POST as POST_MANUALE } from '@/app/api/pagamenti/route'
import { POST as POST_GENERA } from '@/app/api/pagamenti/genera/route'
import { POST as POST_RATE } from '@/app/api/pagamenti/rate/route'
import { PATCH as PATCH_VOCE } from '@/app/api/pagamenti/[id]/route'

const richiesta = (metodo: 'POST' | 'PATCH', url: string, corpo: unknown) =>
    new NextRequest(`http://localhost${url}`, {
        method: metodo,
        body: JSON.stringify(corpo),
        headers: { 'content-type': 'application/json' },
    })
const post = (url: string, corpo: unknown) => richiesta('POST', url, corpo)
const patch = (id: string, corpo: unknown) =>
    PATCH_VOCE(richiesta('PATCH', `/api/pagamenti/${id}`, corpo), { params: Promise.resolve({ id }) })

/** Le scritture arrivate a `pagamenti`, di qualunque genere: un rifiuto non ne lascia NESSUNA. */
const scrittureSuPagamenti = (): Scrittura[] =>
    (h.scritture as Scrittura[]).filter((s) => s.tabella === 'pagamenti')
const righeInserite = (): Riga[] =>
    scrittureSuPagamenti().filter((s) => s.operazione === 'insert').flatMap((s) => s.valori)

/** Il rifiuto: 400, il codice, nessuna scrittura, e la riga di log che dice perché. */
async function attesoRifiuto(res: Response) {
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('VOCE_MENSA_SOLO_TICKET')
    expect(scrittureSuPagamenti()).toHaveLength(0)
    expect(h.logEvento).toHaveBeenCalledWith(
        'pagamento',
        'warn',
        expect.objectContaining({ esito: 'voce_mensa_senza_ticket_rifiutata' }),
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    h.errori = {}
    h.scritture = []
    h.tabelleLette = []
    h.db = {
        alunni: [
            { id: AL_1, scuola_id: SEDE_A, classe_sezione: '3 ANNI', section_id: 'sez-1', stato: 'iscritto' },
            { id: AL_2, scuola_id: SEDE_A, classe_sezione: '3 ANNI', section_id: 'sez-1', stato: 'iscritto' },
        ],
        pagamenti: [
            {
                id: VOCE_GITA, alunno_id: AL_1, scuola_id: SEDE_A, descrizione: 'Gita', importo: 25, importo_pagato: 0,
                sconto: 0, stato: 'da_pagare', tipo: 'singolo', scadenza: '2026-10-30', categoria_id: CAT_GITA,
                creato_il: '2026-10-01T08:00:00Z',
            },
            {
                id: VOCE_RICARICA, alunno_id: AL_1, scuola_id: SEDE_A, descrizione: 'Ricarica mensa — 20 ticket',
                importo: 60, importo_pagato: 60, sconto: 0, stato: 'pagato', tipo: 'singolo', scadenza: '2026-10-30',
                categoria_id: CAT_MENSA, creato_il: '2026-10-01T08:00:00Z',
            },
        ],
        registro_modifiche: [],
        payment_categories: [
            { id: CAT_MENSA, slug: 'mensa', nome: 'Mensa', scuola_id: null },
            { id: CAT_GITA, slug: 'gita', nome: 'Gita', scuola_id: null },
        ],
    }
})

describe('voce manuale (`POST /api/pagamenti`) — la porta di «Nuovo acquisto»', () => {
    const corpo = (over: Record<string, unknown> = {}) => ({
        alunno_id: AL_1,
        descrizione: 'Mensa',
        importo: 4,
        scadenza: '2026-10-30',
        ...over,
    })

    it('categoria Mensa → 400 VOCE_MENSA_SOLO_TICKET e nessuna voce', async () => {
        await attesoRifiuto(await POST_MANUALE(post('/api/pagamenti', corpo({ categoria_id: CAT_MENSA }))))
    })

    it('un’altra categoria passa come prima (controllo positivo)', async () => {
        const res = await POST_MANUALE(post('/api/pagamenti', corpo({ descrizione: 'Gita', categoria_id: CAT_GITA })))
        expect(res.status).toBe(201)
        expect(righeInserite()).toHaveLength(1)
    })

    it('senza categoria passa come prima', async () => {
        const res = await POST_MANUALE(post('/api/pagamenti', corpo({ descrizione: 'Varie' })))
        expect(res.status).toBe(201)
        expect(righeInserite()).toHaveLength(1)
    })

    it('categoria non leggibile → 500 e nessuna voce: la guardia non si spegne da sola', async () => {
        h.errori = { 'payment_categories:select': { code: '57014', message: 'canceling statement due to statement timeout' } }
        const res = await POST_MANUALE(post('/api/pagamenti', corpo({ categoria_id: CAT_MENSA })))
        expect(res.status).toBe(500)
        expect(scrittureSuPagamenti()).toHaveLength(0)
    })
})

describe('`pagamenti/genera`', () => {
    const corpo = (categoria: string) => ({
        descrizione: 'Mensa novembre',
        importo: 60,
        scadenza: '2026-10-30',
        alunno_ids: [AL_1, AL_2],
        categoria_id: categoria,
    })

    it('categoria Mensa → 400 VOCE_MENSA_SOLO_TICKET e nessuna voce', async () => {
        await attesoRifiuto(await POST_GENERA(post('/api/pagamenti/genera', corpo(CAT_MENSA))))
    })

    it('un’altra categoria genera come prima (controllo positivo)', async () => {
        const res = await POST_GENERA(post('/api/pagamenti/genera', corpo(CAT_GITA)))
        expect(res.status).toBe(201)
        expect(righeInserite()).toHaveLength(2)
    })
})

describe('`pagamenti/rate`', () => {
    const corpo = (categoria: string) => ({
        alunno_id: AL_1,
        descrizione: 'Mensa a rate',
        importo_totale: 100,
        categoria_id: categoria,
        rate: [
            { importo: 60, scadenza: '2026-10-31' },
            { importo: 40, scadenza: '2026-11-30' },
        ],
    })

    it('categoria Mensa → 400 VOCE_MENSA_SOLO_TICKET e nessuna voce', async () => {
        await attesoRifiuto(await POST_RATE(post('/api/pagamenti/rate', corpo(CAT_MENSA))))
    })

    it('un’altra categoria crea il piano come prima (controllo positivo)', async () => {
        const res = await POST_RATE(post('/api/pagamenti/rate', corpo(CAT_GITA)))
        expect(res.status).toBe(201)
        // 1 padre + 2 rate
        expect(righeInserite()).toHaveLength(3)
    })
})

describe('`PATCH /api/pagamenti/[id]` — spostare una voce verso Mensa', () => {
    it('una voce di un’altra categoria NON diventa Mensa → 400 e nessuna modifica', async () => {
        await attesoRifiuto(await patch(VOCE_GITA, { categoria_id: CAT_MENSA }))
        expect((h.db.pagamenti as Riga[]).find((r) => r.id === VOCE_GITA)?.categoria_id).toBe(CAT_GITA)
    })

    it('una ricarica (già Mensa) si modifica ancora, anche rimandando la sua categoria', async () => {
        // La finestra «Modifica» rimanda tutti i campi, categoria compresa: rifiutarla
        // qui renderebbe intoccabili proprio le voci nate nel modo giusto.
        const res = await patch(VOCE_RICARICA, { categoria_id: CAT_MENSA, descrizione: 'Ricarica mensa — 20 ticket (nov)' })
        expect(res.status).toBe(200)
        expect((h.db.pagamenti as Riga[]).find((r) => r.id === VOCE_RICARICA)?.descrizione).toBe('Ricarica mensa — 20 ticket (nov)')
    })
})
