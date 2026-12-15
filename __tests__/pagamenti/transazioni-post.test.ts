import { it, expect, vi, beforeEach, describe } from 'vitest'

// POST /api/pagamenti/transazioni — transazione unica di famiglia (slice S4).
// Criteri chiave del piano:
//  (a) 2 voci di 2 figli + 1 ricarica mensa che quadra → 200 e RPC col payload atteso;
//  (b) non quadra → 400 (nessuna chiamata RPC);
//  (c) eccedenza senza conferma → 409 { eccedenza }; con conferma → passa;
//  (d) RPC assente (PGRST202) → 503 senza scritture parziali.
const h = vi.hoisted(() => ({
  requireStaff: vi.fn(),
  scope: vi.fn(),
  notifica: vi.fn(),
  revoca: vi.fn(),
  rpcCalls: [] as { fn: string; params: unknown }[],
  rpcResult: { data: null as unknown, error: null as { code?: string } | null },
  // `scuola_id` è entrato il 2026-07-31: la route ora carica i pagamenti delle
  // voci e nega se stanno in un altro plesso (una segreteria di Aversa incassava
  // sulle rette di Giugliano — collaudo backend, rilievo F3). Senza questo campo
  // il finto client restituirebbe `scuola_id: undefined` e ogni voce risulterebbe
  // fuori sede: i casi di quadratura qui sotto sono verdi solo se le voci ci sono
  // e sono nella sede della transazione.
  pagamentiRows: [] as { id: string; alunno_id: string; scuola_id?: string }[],
  // Dal 2026-09-26 anche le ricariche mensa hanno una sede, ed è quella
  // dell'ALUNNO (`alunni.scuola_id`): prima finivano nella sede dichiarata.
  alunniRows: [] as { id: string; scuola_id: string }[],
  // Dal 2026-12-14 la route legge anche `payment_categories` per le voci nuove:
  // una voce nuova in categoria Mensa non accredita ticket, e si rifiuta.
  categorieRows: [] as { id: string; slug: string | null }[],
  categorieErrore: null as { code?: string; message?: string } | null,
  logEvento: vi.fn(),
  inserts: [] as { table: string; row: unknown }[],
}))

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: h.requireStaff }))
// `formaConfronto` resta quello VERO: la route confronta gli uuid di sede con
// quello, e un finto che lo sostituisse deciderebbe al posto suo.
vi.mock('@/lib/auth/scope', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/scope')>()),
  resolveScuoleAttive: (...a: unknown[]) => h.scope(...a),
}))
vi.mock('@/lib/notifiche/triggers', () => ({ notificaEvento: (...a: unknown[]) => h.notifica(...a) }))
vi.mock('@/lib/pagamenti/sospensione', () => ({ verificaRevocaSospensioneMorosita: (...a: unknown[]) => h.revoca(...a) }))
vi.mock('@/lib/logging/logger', async (orig) => ({
  ...(await orig<typeof import('@/lib/logging/logger')>()),
  logEvento: (...a: unknown[]) => h.logEvento(...a),
}))
vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => ({
    rpc: async (fn: string, params: unknown) => {
      h.rpcCalls.push({ fn, params })
      return h.rpcResult
    },
    from: (table: string) => {
      const b: Record<string, unknown> & { _op?: string } = {}
      b.select = () => b
      b.eq = () => b
      b.in = async (_col: string, ids: string[]) => {
        if (table === 'pagamenti') return { data: h.pagamentiRows, error: null }
        if (table === 'alunni') return { data: h.alunniRows, error: null }
        if (table === 'payment_categories') {
          // Filtra davvero per id: un finto che restituisse sempre tutte le
          // categorie sarebbe verde anche se la route chiedesse quelle sbagliate.
          if (h.categorieErrore) return { data: null, error: h.categorieErrore }
          return { data: h.categorieRows.filter((c) => ids.includes(c.id)), error: null }
        }
        return { data: [], error: null }
      }
      b.order = () => b
      b.limit = () => b
      b.maybeSingle = async () => ({ data: null, error: null })
      b.single = async () => ({ data: { id: `${table}-new` }, error: null })
      b.insert = (row: unknown) => { h.inserts.push({ table, row }); b._op = 'insert'; return b }
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
      return b
    },
  }),
}))

import { POST } from '@/app/api/pagamenti/transazioni/route'

const URL = 'http://localhost/api/pagamenti/transazioni'
const SC = '22222222-2222-4222-8222-222222222222'
const PARENT = '33333333-3333-4333-8333-333333333333'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '44444444-4444-4444-8444-444444444444'
const AL1 = '55555555-5555-4555-8555-555555555555'
const AL2 = '66666666-6666-4666-8666-666666666666'
const CAT_MENSA = '77777777-7777-4777-8777-777777777777'
const CAT_GITA = '88888888-8888-4888-8888-888888888888'

const post = (body: unknown) =>
  new Request(URL, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user-id': 'seg-1' }, body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  h.requireStaff.mockResolvedValue({ user: { id: 'seg-1', role: 'segreteria', scuola_id: SC } })
  h.scope.mockResolvedValue([SC])
  h.notifica.mockResolvedValue(undefined)
  h.revoca.mockResolvedValue({ revocati: [] })
  h.rpcCalls = []
  h.rpcResult = { data: { transazione_id: 'tx-1', incassi: 2, ricariche: 1, eccedenza: 0 }, error: null }
  h.pagamentiRows = [
    { id: P1, alunno_id: AL1, scuola_id: SC },
    { id: P2, alunno_id: AL2, scuola_id: SC },
  ]
  h.alunniRows = [
    { id: AL1, scuola_id: SC },
    { id: AL2, scuola_id: SC },
  ]
  h.inserts = []
  h.categorieRows = [
    { id: CAT_MENSA, slug: 'mensa' },
    { id: CAT_GITA, slug: 'gita' },
  ]
  h.categorieErrore = null
})

const bodyQuadra = {
  pagante_parent_id: PARENT,
  scuola_id: SC,
  metodo: 'bonifico',
  riferimento: 'CRO-123',
  importo_totale: 250,
  voci: [
    { pagamento_id: P1, importo: 100 },
    { pagamento_id: P2, importo: 100 },
  ],
  ricariche_mensa: [{ alunno_id: AL1, importo: 50, ticket: 10 }],
  eccedenza_a_credito: 0,
}

describe('POST transazioni — quadratura, eccedenza, degradazione', () => {
  it('(a) 2 voci + 1 ricarica che quadra → 200 e RPC col payload atteso', async () => {
    const res = await POST(post(bodyQuadra))
    expect(res.status).toBe(200)
    expect(h.rpcCalls).toHaveLength(1)
    expect(h.rpcCalls[0].fn).toBe('registra_transazione_contabile')
    const p = (h.rpcCalls[0].params as { p: Record<string, unknown> }).p
    expect(p.pagante_parent_id).toBe(PARENT)
    expect(p.scuola_id).toBe(SC)
    expect(p.metodo).toBe('bonifico')
    expect(p.importo_totale).toBe(250)
    expect(p.registrato_da).toBe('seg-1')
    expect(p.voci).toEqual([
      { pagamento_id: P1, importo: 100 },
      { pagamento_id: P2, importo: 100 },
    ])
    expect(p.ricariche_mensa).toEqual([{ alunno_id: AL1, importo: 50, ticket: 10 }])
    expect(p.eccedenza_a_credito).toBe(0)
    // Una sede sola: il payload resta quello storico, senza chiavi nuove.
    expect(Object.keys(p).sort()).toEqual([
      'data_valuta', 'eccedenza_a_credito', 'importo_totale', 'metodo', 'note', 'pagante_parent_id',
      'registrato_da', 'ricariche_mensa', 'riferimento', 'scuola_id', 'voci',
    ])
    const j = await res.json()
    expect(j.data.transazione_id).toBe('tx-1')
    expect(j.data.transazioni).toEqual([
      { transazione_id: 'tx-1', scuola_id: SC, scuola_nome: null, importo_totale: 250 },
    ])
  })

  it('(b) non quadra (250 dichiarato, 200 allocati) → 400 senza chiamare la RPC', async () => {
    const res = await POST(post({ ...bodyQuadra, ricariche_mensa: [] }))
    expect(res.status).toBe(400)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('(c) eccedenza > 0 senza conferma → 409 con { eccedenza }, nessuna RPC', async () => {
    const body = {
      pagante_parent_id: PARENT,
      scuola_id: SC,
      metodo: 'bonifico',
      importo_totale: 150,
      voci: [{ pagamento_id: P1, importo: 100 }],
      ricariche_mensa: [],
      eccedenza_a_credito: 50,
    }
    const res = await POST(post(body))
    expect(res.status).toBe(409)
    const j = await res.json()
    expect(j.eccedenza).toBe(50)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('(c-bis) eccedenza con conferma_eccedenza=credito_famiglia → passa (RPC chiamata)', async () => {
    h.rpcResult = { data: { transazione_id: 'tx-2', incassi: 1, ricariche: 0, eccedenza: 50 }, error: null }
    const body = {
      pagante_parent_id: PARENT,
      scuola_id: SC,
      metodo: 'bonifico',
      importo_totale: 150,
      voci: [{ pagamento_id: P1, importo: 100 }],
      ricariche_mensa: [],
      eccedenza_a_credito: 50,
      conferma_eccedenza: 'credito_famiglia',
    }
    const res = await POST(post(body))
    expect(res.status).toBe(200)
    expect(h.rpcCalls).toHaveLength(1)
    const p = (h.rpcCalls[0].params as { p: Record<string, unknown> }).p
    expect(p.eccedenza_a_credito).toBe(50)
  })

  it('(d) RPC assente (PGRST202) → 503 senza scritture', async () => {
    h.rpcResult = { data: null, error: { code: 'PGRST202' } }
    const res = await POST(post(bodyQuadra))
    expect(res.status).toBe(503)
  })

  it('(d-bis) RPC assente (42883) → 503', async () => {
    h.rpcResult = { data: null, error: { code: '42883' } }
    const res = await POST(post(bodyQuadra))
    expect(res.status).toBe(503)
  })

  it('scuola fuori scope → 403', async () => {
    h.scope.mockResolvedValue(['99999999-9999-4999-8999-999999999999'])
    const res = await POST(post(bodyQuadra))
    expect(res.status).toBe(403)
    expect(h.rpcCalls).toHaveLength(0)
  })
})

// «Mensa = solo ticket» (14/12/2026). Una voce nuova in categoria Mensa entrava
// in contabilità già saldata ma non accreditava pasti al bambino: la transazione
// va rifiutata per intero, e la via giusta (`voci_ticket`) deve restare aperta.
describe('POST transazioni — una voce nuova in categoria Mensa è rifiutata', () => {
  const voceNuova = (categoria_id: string, importo = 4) => ({
    alunno_id: AL1,
    categoria_id,
    descrizione: 'Voce di prova',
    importo,
    scadenza: '2026-12-14',
  })
  const corpo = (voci_nuove: unknown[], importo_totale: number, extra: Record<string, unknown> = {}) => ({
    pagante_parent_id: PARENT,
    metodo: 'contanti',
    importo_totale,
    voci: [],
    ricariche_mensa: [],
    voci_nuove,
    eccedenza_a_credito: 0,
    ...extra,
  })

  it('voce nuova in categoria Mensa → 400 VOCE_MENSA_SOLO_TICKET, nessuna RPC', async () => {
    const res = await POST(post(corpo([voceNuova(CAT_MENSA)], 4)))
    expect(res.status).toBe(400)
    const j = await res.json()
    expect(j.codice).toBe('VOCE_MENSA_SOLO_TICKET')
    expect(h.rpcCalls).toHaveLength(0)
    expect(h.logEvento).toHaveBeenCalledWith(
      'pagamento',
      'warn',
      expect.objectContaining({ esito: 'voce_mensa_senza_ticket_rifiutata' }),
    )
  })

  it('una voce Mensa fra due di altre categorie ferma TUTTA la transazione', async () => {
    const res = await POST(post(corpo([voceNuova(CAT_GITA, 10), voceNuova(CAT_MENSA, 4), voceNuova(CAT_GITA, 6)], 20)))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('VOCE_MENSA_SOLO_TICKET')
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('voce nuova in un’altra categoria → 200 e la RPC riceve la voce', async () => {
    const res = await POST(post(corpo([voceNuova(CAT_GITA, 25)], 25)))
    expect(res.status).toBe(200)
    expect(h.rpcCalls).toHaveLength(1)
    const p = (h.rpcCalls[0].params as { p: { voci_nuove?: { categoria_id: string }[] } }).p
    expect(p.voci_nuove).toHaveLength(1)
    expect(p.voci_nuove![0].categoria_id).toBe(CAT_GITA)
  })

  it('la lettura delle categorie fallisce → 500, mai «lascia passare»', async () => {
    h.categorieErrore = { code: '57014', message: 'canceling statement due to statement timeout' }
    const res = await POST(post(corpo([voceNuova(CAT_GITA, 25)], 25)))
    expect(res.status).toBe(500)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('la via giusta resta aperta: un ticket mensa (voci_ticket) passa e arriva alla RPC', async () => {
    const res = await POST(post(corpo([], 4, { voci_ticket: [{ alunno_id: AL1, quantita: 1, costo_unitario: 4 }] })))
    expect(res.status).toBe(200)
    expect(h.rpcCalls).toHaveLength(1)
    const p = (h.rpcCalls[0].params as { p: { voci_ticket?: { quantita: number }[]; voci_nuove?: unknown[] } }).p
    expect(p.voci_ticket).toHaveLength(1)
    expect(p.voci_ticket![0].quantita).toBe(1)
    expect(p.voci_nuove).toBeUndefined()
  })
})
