// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { creaFintoSupabase, type DBFinto, type ErrorePostgrest, type Riga } from '../fixtures/finto-supabase'

/**
 * `POST /api/public/visita` — il modulo della pagina delle visite. Risponde SEMPRE con un 303 verso una pagina (grazie,
 * grazie con l'avviso d'errore, o il modulo con l'avviso dei dati): lo posta un browser, spesso senza JavaScript, e una
 * risposta JSON sul telefono di un genitore sarebbe un vicolo cieco. Dati tutti sintetici.
 */
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  lette: [] as string[],
  rpc: vi.fn(),
  email: vi.fn(),
  clientRotto: false,
  tetto: { ok: true, remaining: 9, retryAfterMs: 0 },
  dopo: [] as (() => unknown)[],
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => {
    if (h.clientRotto) throw new Error('Your project URL and Key are required')
    return creaFintoSupabase(h.db as DBFinto, h.lette, {
    errori: h.errori as Record<string, ErrorePostgrest>, rpc: { crm_sito_richiesta: h.rpc },
  })
  },
}))
vi.mock('@/lib/email/send', () => ({ sendEmailDetailed: h.email }))
vi.mock('@/lib/security/rate-limit', () => ({
  rateLimit: async () => h.tetto,
  clientIp: () => '203.0.113.9',
}))
vi.mock('next/server', async (originale) => ({
  ...(await originale<typeof import('next/server')>()),
  after: (giro: () => unknown) => { h.dopo.push(giro) },
}))
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>) => { h.log.push({ evento, livello, campi }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

const { POST } = await import('@/app/api/public/visita/route')
const { FRASE_CONSENSO, VERSIONE_PAGINA } = await import('@/lib/landing/contenuti')

const GIUGLIANO = '90000000-0000-4000-8000-000000000001'
const AVERSA = '90000000-0000-4000-8000-000000000002'
const CESA = '90000000-0000-4000-8000-000000000003'
const DEMO = 'e2e00000-0000-4000-8000-0000000000de'
const SCHEDA = '91000000-0000-4000-8000-000000000001'
const NOME = 'Nome Prova'
const CELL = '+39 333 000 0001'
const CELL_NORM = '3330000001'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const BUONO = { sede: 'cesa', per: 'nido', nome: NOME, cellulare: CELL, v: VERSIONE_PAGINA, sito_web: '' }

function invia(campi: Record<string, string>, intestazioni: Record<string, string> = {}) {
  return POST(new Request('https://app.invalid/api/public/visita', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Telefono di prova', ...intestazioni },
    body: new URLSearchParams(campi).toString(),
  }))
}
const dove = (r: Response) => r.headers.get('location') ?? ''
async function eseguiDopo() {
  const giri = h.dopo.splice(0)
  for (const g of giri) await g()
}
const testoDeiLog = () => JSON.stringify(h.log)

beforeEach(() => {
  h.db = {
    schools: [
      { id: AVERSA, nome: 'Kidville Aversa' }, { id: CESA, nome: 'Kidville Cesa' },
      { id: DEMO, nome: 'Kidville Demo' }, { id: GIUGLIANO, nome: 'Kidville Giugliano' },
    ] as Riga[],
    scuole: [{ id: AVERSA, attiva: true }, { id: CESA, attiva: true }, { id: GIUGLIANO, attiva: true }] as Riga[],
  }
  h.errori = {}
  h.lette = []
  h.dopo = []
  h.log = []
  h.tetto = { ok: true, remaining: 9, retryAfterMs: 0 }
  h.clientRotto = false
  h.rpc.mockReset().mockResolvedValue({ data: { scheda_id: SCHEDA, creata: true }, error: null })
  h.email.mockReset().mockResolvedValue({ ok: true, error: null })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/public/visita · la richiesta buona', () => {
  it('crea la scheda nella sede scelta e porta a grazie con sede, età e un identificativo casuale', async () => {
    const r = await invia({ ...BUONO, utm_source: 'facebook', utm_campaign: 'campagna-prova', fbclid: 'clic-di-prova' })
    expect(r.status).toBe(303)
    const [percorso, query] = dove(r).split('?')
    expect(percorso).toBe('/visita/grazie')
    const q = new URLSearchParams(query)
    expect([...q.keys()]).toEqual(['sede', 'per', 'r'])
    expect(q.get('sede')).toBe('cesa')
    expect(q.get('per')).toBe('nido')
    expect(q.get('r')).toMatch(UUID)
    expect(dove(r)).not.toContain('Prova')
    expect(dove(r)).not.toContain('333')

    expect(h.rpc).toHaveBeenCalledTimes(1)
    const args = h.rpc.mock.calls[0][0]
    expect(args).toMatchObject({ p_scuola_id: CESA, p_telefono: CELL, p_telefono_norm: CELL_NORM, p_genitore_nome: NOME })
    expect(args.p_dati).toEqual({
      eta: 'nido', versione: VERSIONE_PAGINA, evento: q.get('r'),
      utm: { source: 'facebook', campaign: 'campagna-prova' }, fbclid: 'clic-di-prova',
      consenso: { testo: FRASE_CONSENSO, il: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) },
    })
  })

  it('il testo del consenso è quello della pagina, non quello che manda il browser', async () => {
    await invia({ ...BUONO, consenso: 'testo inventato' })
    expect(h.rpc.mock.calls[0][0].p_dati.consenso.testo).toBe(FRASE_CONSENSO)
  })

  it('avvisa la segreteria per posta, dopo la risposta, con un mittente che non è quello dei moduli del sito', async () => {
    const r = await invia(BUONO)
    expect(h.email).not.toHaveBeenCalled()
    await eseguiDopo()
    expect(h.email).toHaveBeenCalledTimes(1)
    const posta = h.email.mock.calls[0][0]
    expect(posta.to).toEqual(['info@kidville.it'])
    expect(posta.subject).toBe('Richiesta di visita dal sito · Kidville Cesa · Nido')
    expect(posta.text).toContain(NOME)
    expect(posta.text).toContain(CELL)
    expect(posta.text).toContain('scheda nuova')
    expect(posta.chiaveIdempotenza).toBe('visita-' + new URLSearchParams(dove(r).split('?')[1]).get('r'))
    expect(posta).not.toHaveProperty('from')
  })

  it('il numero già nel CRM: nessuna scheda nuova, la mail lo dice', async () => {
    h.rpc.mockResolvedValue({ data: { scheda_id: SCHEDA, creata: false }, error: null })
    const r = await invia(BUONO)
    expect(dove(r)).toMatch(/^\/visita\/grazie\?/)
    await eseguiDopo()
    expect(h.email.mock.calls[0][0].text).toContain('già nel CRM')
  })

  it('il battito: una riga `visita` di successo, senza nome né numero nei log', async () => {
    await invia(BUONO)
    await eseguiDopo()
    expect(h.log).toContainEqual(expect.objectContaining({
      evento: 'visita', livello: 'info',
      campi: expect.objectContaining({ esito: 'richiesta-ricevuta', stato: 'nuova', grado: 'nido', scuola_id: CESA }),
    }))
    expect(testoDeiLog()).not.toContain('Prova')
    expect(testoDeiLog()).not.toContain(CELL_NORM)
  })

  it('il numero scritto in un altro modo è lo stesso numero', async () => {
    await invia({ ...BUONO, cellulare: '0039 333-000-0001' })
    expect(h.rpc.mock.calls[0][0].p_telefono_norm).toBe(CELL_NORM)
  })

  it('la sede di prova si sceglie solo col suo nome, e va alla sede Demo', async () => {
    await invia({ ...BUONO, sede: 'prova' })
    expect(h.rpc.mock.calls[0][0].p_scuola_id).toBe(DEMO)
  })
})

describe('POST /api/public/visita · quando il CRM non risponde la richiesta non si perde', () => {
  it('funzione non ancora installata (database non migrato): mail subito, «da inserire a mano», grazie', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    const r = await invia(BUONO)
    expect(h.email).toHaveBeenCalledTimes(1)
    expect(h.email.mock.calls[0][0].text).toContain('da inserire a mano')
    expect(dove(r)).toMatch(/^\/visita\/grazie\?sede=cesa&per=nido&r=/)
    expect(h.log).toContainEqual(expect.objectContaining({ evento: 'visita', livello: 'error', campi: expect.objectContaining({ esito: 'crm-non-installato' }) }))
  })

  it('due schede con lo stesso numero: la sceglie una persona', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'AMBIGUITA_CONTATTO' } })
    const r = await invia(BUONO)
    expect(h.email.mock.calls[0][0].text).toContain('da inserire a mano')
    expect(dove(r)).toMatch(/^\/visita\/grazie\?/)
    expect(h.log).toContainEqual(expect.objectContaining({ livello: 'warn', campi: expect.objectContaining({ esito: 'ambiguita-contatto' }) }))
  })

  it('il client del database non si crea nemmeno (configurazione mancante): mail subito, grazie, mai un 500', async () => {
    h.clientRotto = true
    const r = await invia(BUONO)
    expect(r.status).toBe(303)
    expect(dove(r)).toMatch(/^\/visita\/grazie\?sede=cesa&per=nido&r=/)
    expect(h.email.mock.calls[0][0].text).toContain('da inserire a mano')
    expect(h.log).toContainEqual(expect.objectContaining({ livello: 'error', campi: expect.objectContaining({ esito: 'crm-eccezione' }) }))
  })

  it('sede non trovata nel database: niente scrittura, mail subito', async () => {
    h.db.schools = h.db.schools.filter((s) => s.id !== CESA)
    const r = await invia(BUONO)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.email.mock.calls[0][0].subject).toContain('Kidville Cesa')
    expect(dove(r)).toMatch(/^\/visita\/grazie\?/)
  })

  it('CRM e posta falliti: grazie con l’avviso, WhatsApp e numero (mai una pagina bianca)', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'guasto' } })
    h.email.mockResolvedValue({ ok: false, error: '503' })
    const r = await invia(BUONO)
    expect(r.status).toBe(303)
    expect(dove(r)).toBe('/visita/grazie?sede=cesa&per=nido#non-riuscito')
    expect(h.log).toContainEqual(expect.objectContaining({ livello: 'error', campi: expect.objectContaining({ esito: 'richiesta-persa' }) }))
  })
})

describe('POST /api/public/visita · dati da rifiutare', () => {
  it.each([
    { caso: 'numero troppo corto', campi: { ...BUONO, cellulare: '333 12' }, torna: '/visita?sede=cesa&per=nido#modulo-errore' },
    { caso: 'nome vuoto', campi: { ...BUONO, nome: '   ' }, torna: '/visita?sede=cesa&per=nido#modulo-errore' },
    { caso: 'Aversa non ha la primaria', campi: { ...BUONO, sede: 'aversa', per: 'primaria' }, torna: '/visita?sede=aversa#modulo-errore' },
    { caso: 'sede che non esiste', campi: { ...BUONO, sede: 'napoli' }, torna: '/visita?per=nido#modulo-errore' },
    { caso: 'età che non esiste', campi: { ...BUONO, per: 'liceo' }, torna: '/visita?sede=cesa#modulo-errore' },
  ])('$caso → torna al modulo con l’avviso, senza scrivere niente', async ({ campi, torna }) => {
    const r = await invia(campi)
    expect(r.status).toBe(303)
    expect(dove(r)).toBe(torna)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.email).not.toHaveBeenCalled()
  })

  it('l’esca piena: grazie come sempre, ma niente scritture', async () => {
    const r = await invia({ ...BUONO, sito_web: 'https://example.invalid' })
    expect(dove(r)).toMatch(/^\/visita\/grazie\?/)
    await eseguiDopo()
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.email).not.toHaveBeenCalled()
    expect(h.log).toContainEqual(expect.objectContaining({ livello: 'warn', campi: expect.objectContaining({ esito: 'esca' }) }))
  })

  it('tetto per IP superato: avviso con WhatsApp, e il corpo non si legge nemmeno', async () => {
    h.tetto = { ok: false, remaining: 0, retryAfterMs: 60_000 }
    const richiesta = new Request('https://app.invalid/api/public/visita', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(BUONO).toString(),
    })
    const r = await POST(richiesta)
    expect(dove(r)).toBe('/visita/grazie#non-riuscito')
    expect(richiesta.bodyUsed).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('un corpo che non viene da un modulo risponde 400', async () => {
    const r = await POST(new Request('https://app.invalid/api/public/visita', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(BUONO),
    }))
    expect(r.status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('POST /api/public/visita · Conversions API di Meta', () => {
  const GETTONE = 'gettone-finto-di-prova'

  function reteMeta() {
    return vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ events_received: 1 }))
  }

  it('col consenso e col gettone: il «contatto» parte dal server con lo stesso identificativo della pagina di grazie', async () => {
    vi.stubEnv('META_CAPI_TOKEN', GETTONE)
    const rete = reteMeta()
    const r = await invia(BUONO, { cookie: 'kv_consenso=si; _fbp=fb.1.1700000000000.123' })
    const id = new URLSearchParams(dove(r).split('?')[1]).get('r')
    await eseguiDopo()
    const chiamata = rete.mock.calls.find(([url]) => String(url).includes('graph.facebook.com'))
    expect(chiamata).toBeDefined()
    expect(String(chiamata![0])).not.toContain(GETTONE)
    const corpo = JSON.parse(String(chiamata![1]?.body))
    expect(corpo.access_token).toBe(GETTONE)
    expect(corpo.data[0]).toMatchObject({
      event_name: 'Lead', event_id: id, action_source: 'website',
      user_data: { ph: [createHash('sha256').update('39' + CELL_NORM).digest('hex')], fbp: 'fb.1.1700000000000.123' },
      custom_data: { sede: 'cesa', eta: 'nido' },
    })
    expect(JSON.stringify(corpo)).not.toContain(NOME)
  })

  it.each([
    { caso: 'senza consenso', cookie: 'kv_consenso=no', gettone: GETTONE },
    { caso: 'senza scelta', cookie: '', gettone: GETTONE },
    { caso: 'senza gettone', cookie: 'kv_consenso=si', gettone: '' },
  ])('$caso: niente a Meta dal server', async ({ cookie, gettone }) => {
    vi.stubEnv('META_CAPI_TOKEN', gettone)
    const rete = reteMeta()
    await invia(BUONO, cookie ? { cookie } : {})
    await eseguiDopo()
    expect(rete.mock.calls.filter(([url]) => String(url).includes('graph.facebook.com'))).toEqual([])
  })
})
