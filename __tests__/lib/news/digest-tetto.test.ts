import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { creaFintoSupabase, type DBFinto } from '../../fixtures/finto-supabase'
import { SEDE_A, NOME_SEDE_A, SEDE_B, NOME_SEDE_B } from '../../fixtures/sedi'

// =============================================================================
// IL TETTO DELLE EMAIL IN MASSA VALE ANCHE PER IL DIGEST.
//
// Con `EMAIL_TETTO_MASSA_GIORNO` (piano gratuito di Resend) un giro del digest tenta al
// massimo quel numero di email, poi lascia l'edizione in coda come fa sul 429. Il conto è
// del GIRO: le sedi, il mese appena chiuso e le arretrate se lo dividono. Senza la
// variabile non cambia niente.
// =============================================================================

const logEvento = vi.fn()
const logErrore = vi.fn()

/** Indirizzi che il provider rifiuta per sempre. */
let rifiutati = new Set<string>()
const inviati: string[] = []
const sendEmailDetailed = vi.fn(async (p: { to: string }) => {
  inviati.push(p.to)
  return rifiutati.has(p.to)
    ? { ok: false, error: 'finto', to: p.to }
    : { ok: true, error: null, to: p.to }
})

vi.mock('@/lib/logging/logger', () => ({
  logEvento: (...a: unknown[]) => logEvento(...a),
  logErrore: (...a: unknown[]) => logErrore(...a),
  logOk: vi.fn(),
}))
vi.mock('@/lib/email/send', () => ({
  sendEmailDetailed: (p: { to: string }) => sendEmailDetailed(p),
}))
// La pausa vera col tetto è di 550 ms: qui non si aspetta, ma `tettoMassaEmail` è quello vero.
vi.mock('@/lib/email/ritmo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email/ritmo')>()),
  pausaFraEmail: async () => undefined,
}))
vi.mock('@/lib/anagrafiche/legami', () => ({
  getGenitoriDiAlunni: vi.fn(async (_s: unknown, ids: string[]) => {
    const m = new Map<string, string[]>()
    for (const id of ids) m.set(id, [`gen-${id}`])
    return m
  }),
}))

import { generaEInviaDigest, riprendiDigestInterrotti, type GiroDigest } from '@/lib/news/digest'
import { invalidateNotificheConfigCache } from '@/lib/notifiche/config'

const email = (sede: 'a' | 'b', n: number) => `${sede}${n}@example.test`
const numeri = [1, 2, 3, 4, 5]

function post(id: string, scuolaId: string, pubblicataIl: string) {
  return {
    id, titolo: 'Gita al parco', stato: 'pubblicata', pinned: false,
    pubblicata_il: pubblicataIl, scuola_id: scuolaId, target_scope: 'globale', contenuto_testo: 'x',
  }
}

/** Cinque famiglie per sede; una o due sedi, con un post a giugno e uno a maggio. */
function db(...sedi: ('a' | 'b')[]): DBFinto {
  const dati = {
    a: { id: SEDE_A, nome: NOME_SEDE_A },
    b: { id: SEDE_B, nome: NOME_SEDE_B },
  }
  return {
    scuole: sedi.map((s) => ({ ...dati[s], attiva: true })),
    news_posts: sedi.flatMap((s) => [
      post(`p-${s}-giu`, dati[s].id, '2026-06-15T10:00:00.000Z'),
      post(`p-${s}-mag`, dati[s].id, '2026-05-15T10:00:00.000Z'),
    ]),
    news_digest_edizioni: [],
    alunni: sedi.flatMap((s) => numeri.map((n) => ({ id: `al-${s}-${n}`, scuola_id: dati[s].id, stato: 'iscritto' }))),
    utenti: sedi.flatMap((s) => numeri.map((n) => ({ id: `gen-al-${s}-${n}`, email: email(s, n) }))),
    admin_settings: [],
  }
}

const giugno = { anno: 2026, mese: 6, scuolaId: SEDE_A }
const edizioneDi = (d: DBFinto, scuolaId: string) =>
  d.news_digest_edizioni.find((e) => e.scuola_id === scuolaId) as Record<string, unknown>
const logConEsito = (esito: string) =>
  logEvento.mock.calls.filter((c) => (c[2] as { esito?: string })?.esito === esito)
const giro = async (d: DBFinto, opts: Parameters<typeof generaEInviaDigest>[1] = giugno) => {
  inviati.length = 0
  return generaEInviaDigest(creaFintoSupabase(d, []), opts)
}

beforeEach(() => {
  vi.clearAllMocks()
  invalidateNotificheConfigCache()
  inviati.length = 0
  rifiutati = new Set()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('col tetto, il giro si ferma e l’edizione resta in coda', () => {
  it('tetto 2 e 5 destinatari ⇒ 2 invii, edizione non inviata, presa lasciata', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '2')
    const d = db('a')
    const { edizioni } = await giro(d)

    expect(inviati).toEqual([email('a', 1), email('a', 2)])
    expect(edizioni[0]).toMatchObject({ inviata: false, destinatari_count: 2, errori_count: 0 })
    expect(edizioneDi(d, SEDE_A).inviata_il ?? null).toBeNull()
    expect(edizioneDi(d, SEDE_A).destinatari_count).toBe(2)
    expect(edizioneDi(d, SEDE_A).presa_scade_il).toBeNull()
    expect(edizioneDi(d, SEDE_A).presa_token).toBeNull()
  })

  it('il log ha il suo motivo: non dice «quota esaurita» né grida un errore', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '2')
    await giro(db('a'))

    const righe = logConEsito('rimandata-tetto')
    expect(righe).toHaveLength(1)
    expect(righe[0][1]).toBe('warn')
    expect(righe[0][2]).toMatchObject({ inviate: 2, mancanti: 3, tetto: 2 })
    expect(logConEsito('rimandata-quota')).toEqual([])
    expect(logConEsito('rimandata-tempo')).toEqual([])
    expect(logEvento.mock.calls.filter((c) => c[1] === 'error')).toEqual([])
    expect(logErrore).not.toHaveBeenCalled()
  })

  it('i giri dopo ripartono dal primo non spedito, senza doppioni, fino a chiudere', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '2')
    const d = db('a')
    await giro(d)
    const primo = [...inviati]
    await giro(d)
    const secondo = [...inviati]
    expect(secondo).toEqual([email('a', 3), email('a', 4)])
    const { edizioni } = await giro(d)

    expect([...primo, ...secondo, ...inviati]).toEqual(numeri.map((n) => email('a', n)))
    expect(edizioni[0]).toMatchObject({ inviata: true, destinatari_count: 5 })
    expect(edizioneDi(d, SEDE_A).inviata_il ?? null).not.toBeNull()
  })

  it('il tick dei dieci minuti NON la riprende: spedirebbe un altro tetto intero', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '2')
    const d = db('a')
    await giro(d)
    inviati.length = 0

    const r = await riprendiDigestInterrotti(creaFintoSupabase(d, []), { scadenza: Date.now() + 60_000 })

    expect(r.riprese).toBe(0)
    expect(inviati).toEqual([])
  })

  it('un rifiuto definitivo è un’email tentata: conta, e non si ritenta', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '3')
    rifiutati = new Set([email('a', 2)])
    const d = db('a')
    await giro(d)
    expect(inviati).toHaveLength(3)

    const { edizioni } = await giro(d)

    expect(inviati).toEqual([email('a', 4), email('a', 5)])
    expect(edizioni[0]).toMatchObject({ inviata: true, errori_count: 1 })
  })

  it('tetto pari ai destinatari ⇒ partono tutte e l’edizione si chiude', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '5')
    const d = db('a')
    const { edizioni } = await giro(d)

    expect(inviati).toHaveLength(5)
    expect(edizioni[0].inviata).toBe(true)
    expect(logConEsito('rimandata-tetto')).toEqual([])
  })
})

describe('il conto è del GIRO, non dell’edizione', () => {
  it('due sedi ⇒ 3 email in tutto; la seconda resta in coda e parte al giro dopo', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '3')
    const d = db('a', 'b')
    const tutte = { anno: 2026, mese: 6 }

    await giro(d, tutte)
    expect(inviati).toEqual([email('a', 1), email('a', 2), email('a', 3)])
    expect(edizioneDi(d, SEDE_B)).toMatchObject({ destinatari_count: 0, presa_scade_il: null })
    expect(edizioneDi(d, SEDE_B).inviata_il ?? null).toBeNull()

    await giro(d, tutte)
    expect(inviati).toEqual([email('a', 4), email('a', 5), email('b', 1)])
  })

  it('due chiamate con lo stesso `giro` (mese chiuso e arretrate) si dividono il tetto', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '7')
    const d = db('a')
    const condiviso: GiroDigest = {}

    await giro(d, { ...giugno, giro: condiviso })
    expect(inviati).toHaveLength(5)
    await giro(d, { ...giugno, mese: 5, giro: condiviso })
    expect(inviati).toEqual([email('a', 1), email('a', 2)])
  })

  it('il tick che riprende due edizioni interrotte non supera il tetto', async () => {
    const d = db('a', 'b')
    for (const [i, scuolaId] of [SEDE_A, SEDE_B].entries()) {
      d.news_digest_edizioni.push({
        id: `ed-${i}`, scuola_id: scuolaId, anno: 2026, mese: 6, titolo: 't', post_ids: [], html: '<p/>',
        inviata_il: null, destinatari_count: 0, errori_count: 0,
        presa_scade_il: new Date(Date.now() - 60_000 + i).toISOString(), presa_token: 'morto',
      })
    }
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '3')

    await riprendiDigestInterrotti(creaFintoSupabase(d, []), { scadenza: Date.now() + 60_000 })

    expect(inviati).toEqual([email('a', 1), email('a', 2), email('a', 3)])
  })
})

describe('senza tetto valido si spedisce come prima', () => {
  it('variabile assente ⇒ tutte le email, edizione inviata', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', '')
    const d = db('a', 'b')
    const { edizioni } = await giro(d, { anno: 2026, mese: 6 })

    expect(inviati).toHaveLength(10)
    expect(edizioni.map((e) => e.inviata)).toEqual([true, true])
    expect(logConEsito('rimandata-tetto')).toEqual([])
    expect(logConEsito('tetto-email-non-valido')).toEqual([])
  })

  it('valore non valido ⇒ senza tetto, e la riga di configurazione è UNA per giro', async () => {
    vi.stubEnv('EMAIL_TETTO_MASSA_GIORNO', 'tanto')
    await giro(db('a', 'b'), { anno: 2026, mese: 6 })

    expect(inviati).toHaveLength(10)
    expect(logConEsito('tetto-email-non-valido')).toHaveLength(1)
  })
})
