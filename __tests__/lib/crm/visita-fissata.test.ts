import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { creaFintoSupabase, type DBFinto, type ErrorePostgrest, type Riga } from '../../fixtures/finto-supabase'
import { SEDE_A, SEDE_B, SEDE_E2E } from '../../fixtures/sedi'

/**
 * La visita fissata detta a Meta e a Google (spec dei tracciamenti del 10/12/2026, «Visita fissata, dal server»).
 * `decidiVisitaFissata` è la tabella delle otto righe; `comunicaVisitaFissata` legge il CRM (finto, che applica
 * davvero i filtri), decide e spedisce (fetch finta). Mai un nome, un numero in chiaro o un segreto nei log.
 */
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message?: string }>,
  log: [] as unknown[][],
  dopo: [] as (() => unknown)[],
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => creaFintoSupabase(h.db as DBFinto, [], { errori: h.errori as Record<string, ErrorePostgrest> }),
}))
vi.mock('next/server', async (originale) => ({
  ...(await originale<typeof import('next/server')>()),
  after: (giro: () => unknown) => { h.dopo.push(giro) },
}))
vi.mock('@/lib/logging/logger', async (originale) => ({
  ...(await originale<typeof import('@/lib/logging/logger')>()),
  logEvento: (...a: unknown[]) => { h.log.push(a) },
  logErrore: (...a: unknown[]) => { h.log.push(a) },
}))

const { annunciaVisitaFissata, comunicaVisitaFissata, decidiVisitaFissata, interruttoreNumeroCifrato } =
  await import('@/lib/crm/visita-fissata')

const SCHEDA = '30000000-0000-4000-8000-00000000000a'
const SCHEDA_DUE = '30000000-0000-4000-8000-00000000000c'
const VISITA = '40000000-0000-4000-8000-000000000001'
const VISITA_VECCHIA = '40000000-0000-4000-8000-000000000000'
const NUMERO = '3330000001'
const impronta = (v: string) => createHash('sha256').update(v).digest('hex')

const scheda = (o: Riga = {}): Riga => ({
  id: SCHEDA, scuola_id: SEDE_A, origine: 'sito', telefoni_norm: [NUMERO], email_norm: ['prova@example.invalid'],
  anonimizzata_il: null, genitore_nome: 'Famiglia Prova', ...o,
})
const appuntamento = (o: Riga = {}): Riga => ({
  id: VISITA, scuola_id: SEDE_A, scheda_id: SCHEDA, stato: 'in_programma', creato_il: '2026-12-10T09:00:00.000Z', ...o,
})
let n = 0
const richiesta = (dati: Riga, creato_il = '2026-12-09T09:00:00.000Z', o: Riga = {}): Riga => ({
  id: `50000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, scuola_id: SEDE_A, scheda_id: SCHEDA,
  tipo: 'richiesta_sito', autore_via: 'sistema', creato_il, dati, ...o,
})
const CODICI = { fbp: 'fb.1.1700000000000.1', fbc: 'fb.1.1700000000000.AbCdEf', ga: '1234567890.1700000000', ga_sessione: '1765360000' }

const V = { scuolaId: SEDE_A, schedaId: SCHEDA, appuntamentoId: VISITA, via: 'segreteria' as const }

let rete: ReturnType<typeof vi.spyOn>
const chiamate = () => (rete.mock.calls as [string, RequestInit][]).map(([url, init]) => ({
  host: new URL(url).host, url, corpo: JSON.parse(String(init.body)),
}))
const aMeta = () => chiamate().filter((c) => c.host === 'graph.facebook.com')
const aGoogle = () => chiamate().filter((c) => c.host === 'region1.google-analytics.com')
const riga = () => h.log.map((a) => a[2] as Record<string, unknown>).find((c) => c?.operazione === 'crm/visita-fissata')

beforeEach(() => {
  h.errori = {}
  h.log = []
  h.dopo = []
  h.db = {
    schools: [
      { id: SEDE_A, nome: 'Kidville Cesa' },
      { id: SEDE_B, nome: 'Kidville Aversa' },
      { id: SEDE_E2E, nome: 'Kidville E2E' },
    ],
    crm_schede: [scheda()],
    crm_appuntamenti: [appuntamento()],
    crm_eventi: [],
  }
  vi.stubEnv('META_CAPI_TOKEN', 'GETTONE-PROVA')
  vi.stubEnv('GA4_MP_SECRET', 'SEGRETO-PROVA')
  vi.stubEnv('META_VISITE_NUMERO_CIFRATO', '')
  vi.stubEnv('META_TEST_EVENT_CODE', '')
  rete = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ events_received: 1 }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

// ─────────────────────────────────────────────────────────────────────────────────────
describe('decidiVisitaFissata · la tabella', () => {
  const F = {
    collaudo: false, codiceProva: null, anonimizzata: false, primoAppuntamento: true, scelta: null,
    codici: null, interruttore: false, haContatti: true, nonComunicare: false,
  } as const

  it.each([
    ['collaudo senza codice di prova', { collaudo: true }, { meta: false, google: false, motivo: 'collaudo' }],
    ['scheda anonimizzata', { anonimizzata: true, scelta: 'si', codici: CODICI }, { meta: false, google: false, motivo: 'anonimizzata' }],
    ['non è il primo appuntamento', { primoAppuntamento: false, scelta: 'si', codici: CODICI }, { meta: false, google: false, motivo: 'non-prima' }],
    ['senza numeri né email', { haContatti: false, scelta: 'si', codici: CODICI }, { meta: false, google: false, motivo: 'senza-contatti' }],
    ['scelta no, anche con l’interruttore', { scelta: 'no', interruttore: true }, { meta: false, google: false, motivo: 'scelta-no' }],
    ['scelta si con ga', { scelta: 'si', codici: CODICI }, { meta: 'con-codici', google: true, motivo: 'scelta-si' }],
    ['scelta si senza ga', { scelta: 'si', codici: { fbp: CODICI.fbp } }, { meta: 'con-codici', google: false, motivo: 'scelta-si' }],
    ['scelta si senza codici', { scelta: 'si', codici: null }, { meta: 'con-codici', google: false, motivo: 'scelta-si' }],
    ['nessuna scelta, spento', {}, { meta: false, google: false, motivo: 'senza-scelta-spento' }],
    ['nessuna scelta, acceso', { interruttore: true }, { meta: 'solo-contatti', google: false, motivo: 'senza-scelta-acceso' }],
    ['collaudo col codice di prova: valgono le altre righe', { collaudo: true, codiceProva: 'TEST1', scelta: 'si', codici: CODICI },
      { meta: 'con-codici', google: true, motivo: 'scelta-si' }],
    ['collaudo col codice di prova e scelta no', { collaudo: true, codiceProva: 'TEST1', scelta: 'no' },
      { meta: false, google: false, motivo: 'scelta-no' }],
    // La spunta «non comunicare a Meta e Google» sulla scheda (regia, 11/12/2026): vince su tutto.
    ['non comunicare vince su «Accetto»', { nonComunicare: true, scelta: 'si', codici: CODICI },
      { meta: false, google: false, motivo: 'non-comunicare' }],
    ['non comunicare vince sull’interruttore del numero cifrato', { nonComunicare: true, interruttore: true },
      { meta: false, google: false, motivo: 'non-comunicare' }],
    ['non comunicare vince sulla sede di collaudo col codice di prova',
      { nonComunicare: true, collaudo: true, codiceProva: 'TEST1', scelta: 'si', codici: CODICI },
      { meta: false, google: false, motivo: 'non-comunicare' }],
    ['non comunicare viene prima anche del collaudo senza codice', { nonComunicare: true, collaudo: true },
      { meta: false, google: false, motivo: 'non-comunicare' }],
  ] as const)('%s', (_n, fatti, atteso) => {
    expect(decidiVisitaFissata({ ...F, ...fatti })).toEqual(atteso)
  })
})

describe('interruttoreNumeroCifrato', () => {
  it.each([['si', true], [' si ', true], ['', false], ['1', false], ['true', false], ['SI', false], ['sì', false]])(
    '«%s» → %s', (valore, atteso) => {
      vi.stubEnv('META_VISITE_NUMERO_CIFRATO', valore)
      expect(interruttoreNumeroCifrato()).toBe(atteso)
    })
  it('assente → spento', () => {
    delete process.env.META_VISITE_NUMERO_CIFRATO
    expect(interruttoreNumeroCifrato()).toBe(false)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────
describe('comunicaVisitaFissata', () => {
  it('«Accetto» con i codici → Meta (Schedule, con fbp/fbc) e Google', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', eta: 'nido', codici: CODICI }))
    await comunicaVisitaFissata(V)
    const [m] = aMeta()
    expect(aMeta()).toHaveLength(1)
    expect(m.corpo.access_token).toBe('GETTONE-PROVA')
    const d = m.corpo.data[0]
    expect(d).toMatchObject({ event_name: 'Schedule', event_id: VISITA, action_source: 'other' })
    expect(d.user_data).toEqual({
      ph: [impronta('39' + NUMERO)], em: [impronta('prova@example.invalid')], fbp: CODICI.fbp, fbc: CODICI.fbc,
    })
    expect(d.custom_data).toEqual({ sede: 'cesa', eta: 'nido', fissata_da: 'segreteria', origine: 'sito' })
    const [g] = aGoogle()
    expect(aGoogle()).toHaveLength(1)
    expect(g.corpo.client_id).toBe(CODICI.ga)
    expect(g.corpo.events[0]).toEqual({
      name: 'visita_fissata', params: { session_id: CODICI.ga_sessione, engagement_time_msec: 1, sede: 'cesa', eta: 'nido' },
    })
    expect(riga()).toMatchObject({ esito: 'scelta-si', canale: 'meta-google', entita_id: VISITA, scuola_id: SEDE_A })
  })

  it('«Accetto» senza ga → solo Meta', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', eta: null, codici: { fbp: CODICI.fbp } }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
    expect(aGoogle()).toHaveLength(0)
    expect(aMeta()[0].corpo.data[0].custom_data).not.toHaveProperty('eta')
    expect(riga()).toMatchObject({ canale: 'meta' })
  })

  it('«No» → nessuna chiamata, anche con l’interruttore acceso', async () => {
    vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
    h.db.crm_eventi.push(richiesta({ cookie: 'no', eta: 'nido' }))
    await comunicaVisitaFissata(V)
    expect(rete).not.toHaveBeenCalled()
    expect(riga()).toMatchObject({ esito: 'scelta-no', canale: 'nessuno' })
  })

  describe('nessuna richiesta dal sito', () => {
    it('interruttore spento → nessuna chiamata', async () => {
      await comunicaVisitaFissata(V)
      expect(rete).not.toHaveBeenCalled()
      expect(riga()).toMatchObject({ esito: 'senza-scelta-spento', canale: 'nessuno' })
    })

    it('interruttore acceso → solo Meta, senza fbp/fbc', async () => {
      vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
      await comunicaVisitaFissata(V)
      expect(aGoogle()).toHaveLength(0)
      expect(aMeta()).toHaveLength(1)
      expect(aMeta()[0].corpo.data[0].user_data).toEqual({ ph: [impronta('39' + NUMERO)], em: [impronta('prova@example.invalid')] })
      expect(riga()).toMatchObject({ esito: 'senza-scelta-acceso', canale: 'meta' })
    })

    it.each(['1', 'true', 'SI'])('con «%s» resta spento', async (valore) => {
      vi.stubEnv('META_VISITE_NUMERO_CIFRATO', valore)
      await comunicaVisitaFissata(V)
      expect(rete).not.toHaveBeenCalled()
    })

    it('una richiesta del sito senza la risposta sui cookie (prima della domanda) conta come nessuna scelta', async () => {
      vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
      h.db.crm_eventi.push(richiesta({ eta: 'infanzia' }))
      await comunicaVisitaFissata(V)
      expect(aMeta()).toHaveLength(1)
      expect(aMeta()[0].corpo.data[0].custom_data.eta).toBe('infanzia')
      expect(aGoogle()).toHaveLength(0)
    })
  })

  describe('con l’interruttore acceso parte per ogni origine e per tutte e due le vie', () => {
    beforeEach(() => { vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si') })
    it.each([
      ['whatsapp', 'ai', 'chat', 'assistente'],
      ['telefonata', 'ai', 'chat', 'assistente'],
      ['passaparola', 'ai', 'chat', 'assistente'],
      ['whatsapp', 'segreteria', 'other', 'segreteria'],
      ['telefonata', 'segreteria', 'phone_call', 'segreteria'],
      ['passaparola', 'segreteria', 'other', 'segreteria'],
      ['open_day', 'segreteria', 'other', 'segreteria'],
      ['altro', 'segreteria', 'other', 'segreteria'],
    ] as const)('origine %s, via %s → action_source %s', async (origine, via, azione, fissataDa) => {
      h.db.crm_schede = [scheda({ origine })]
      await comunicaVisitaFissata({ ...V, via })
      expect(aMeta()).toHaveLength(1)
      const d = aMeta()[0].corpo.data[0]
      expect(d.action_source).toBe(azione)
      expect(d.custom_data).toMatchObject({ origine, fissata_da: fissataDa })
    })
  })

  it('un appuntamento più vecchio della stessa scheda, anche annullato → nessuna chiamata', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    h.db.crm_appuntamenti.push(appuntamento({ id: VISITA_VECCHIA, stato: 'annullato', creato_il: '2026-12-01T09:00:00.000Z' }))
    await comunicaVisitaFissata(V)
    expect(rete).not.toHaveBeenCalled()
    expect(riga()).toMatchObject({ esito: 'non-prima' })
  })

  it('l’appuntamento di un’altra scheda non conta', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    h.db.crm_schede.push(scheda({ id: SCHEDA_DUE }))
    h.db.crm_appuntamenti.push(appuntamento({ id: VISITA_VECCHIA, scheda_id: SCHEDA_DUE, creato_il: '2026-12-01T09:00:00.000Z' }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
  })

  it('la richiesta più recente dice «no», una più vecchia «si» → nessuna chiamata', async () => {
    h.db.crm_eventi.push(
      richiesta({ cookie: 'si', codici: CODICI }, '2026-12-01T09:00:00.000Z'),
      richiesta({ cookie: 'no' }, '2026-12-08T09:00:00.000Z'),
    )
    await comunicaVisitaFissata(V)
    expect(rete).not.toHaveBeenCalled()
  })

  it('al contrario (più recente «si») → parte', async () => {
    h.db.crm_eventi.push(
      richiesta({ cookie: 'no' }, '2026-12-01T09:00:00.000Z'),
      richiesta({ cookie: 'si', codici: CODICI }, '2026-12-08T09:00:00.000Z'),
    )
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
    expect(aGoogle()).toHaveLength(1)
  })

  it('le richieste di un’altra sede non contano', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }, '2026-12-09T09:00:00.000Z', { scuola_id: SEDE_B }))
    await comunicaVisitaFissata(V)
    expect(rete).not.toHaveBeenCalled()
  })

  it('due numeri e nessuna email → due impronte, nessun em', async () => {
    vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
    h.db.crm_schede = [scheda({ telefoni_norm: [NUMERO, '3330000002'], email_norm: [] })]
    await comunicaVisitaFissata(V)
    expect(aMeta()[0].corpo.data[0].user_data).toEqual({ ph: [impronta('39' + NUMERO), impronta('393330000002')] })
  })

  it('la scheda anonimizzata non parte', async () => {
    h.db.crm_schede = [scheda({ anonimizzata_il: '2026-12-09T00:00:00.000Z' })]
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    await comunicaVisitaFissata(V)
    expect(rete).not.toHaveBeenCalled()
  })

  describe('la sede di collaudo', () => {
    beforeEach(() => {
      h.db.crm_schede = [scheda({ scuola_id: SEDE_E2E })]
      h.db.crm_appuntamenti = [appuntamento({ scuola_id: SEDE_E2E })]
      h.db.crm_eventi.push(richiesta({ cookie: 'si', eta: 'nido', codici: CODICI }, undefined, { scuola_id: SEDE_E2E }))
    })
    const VE = { ...V, scuolaId: SEDE_E2E }

    it('senza META_TEST_EVENT_CODE → nessuna chiamata', async () => {
      await comunicaVisitaFissata(VE)
      expect(rete).not.toHaveBeenCalled()
      expect(riga()).toMatchObject({ esito: 'collaudo' })
    })

    it('con il codice → Meta con test_event_code, Google con debug_mode, sede «prova»', async () => {
      vi.stubEnv('META_TEST_EVENT_CODE', 'TEST123')
      await comunicaVisitaFissata(VE)
      expect(aMeta()[0].corpo.test_event_code).toBe('TEST123')
      expect(aMeta()[0].corpo.data[0].custom_data.sede).toBe('prova')
      expect(aGoogle()[0].corpo.events[0].params.debug_mode).toBe(1)
    })
  })

  it('senza gettone → solo Google; senza segreto → solo Meta', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    vi.stubEnv('META_CAPI_TOKEN', '')
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(0)
    expect(aGoogle()).toHaveLength(1)
    rete.mockClear()
    vi.stubEnv('META_CAPI_TOKEN', 'GETTONE-PROVA')
    vi.stubEnv('GA4_MP_SECRET', '')
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
    expect(aGoogle()).toHaveLength(0)
  })

  it('un guasto non si vede: rete giù, poi database in errore → si risolve, una riga error, niente in chiaro', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    rete.mockRejectedValue(new TypeError('fetch failed'))
    await expect(comunicaVisitaFissata(V)).resolves.toBeUndefined()
    h.errori = { crm_schede: { code: '08006', message: 'connessione persa' } }
    await expect(comunicaVisitaFissata(V)).resolves.toBeUndefined()
    const errori = h.log.filter((a) => a[1] === 'error' || (a[0] as Record<string, unknown>)?.livello === 'error')
    expect(h.log.some((a) => (a[2] as Record<string, unknown>)?.esito === 'visita-non-comunicata' && a[1] === 'error')).toBe(true)
    expect(errori.length).toBeGreaterThan(0)
    const tutto = JSON.stringify([
      h.log.map((a) => a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : x))),
      // Il gettone di Meta viaggia per contratto nel corpo (`access_token`, come il «contatto»): tolto quello, nei
      // corpi non deve esserci altro di segreto né di leggibile.
      chiamate().map(({ corpo }) => ({ ...corpo, access_token: undefined })),
    ])
    for (const vietato of ['GETTONE-PROVA', 'SEGRETO-PROVA', NUMERO, 'Famiglia Prova', 'prova@example.invalid']) {
      expect(tutto).not.toContain(vietato)
    }
  })
})

describe('annunciaVisitaFissata', () => {
  it('mette la comunicazione dopo la risposta, e non lancia', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    expect(() => annunciaVisitaFissata(V)).not.toThrow()
    expect(rete).not.toHaveBeenCalled()
    expect(h.dopo).toHaveLength(1)
    await h.dopo[0]()
    expect(aMeta()).toHaveLength(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Regia, 11/12/2026: il «No» dato nel riquadro DOPO l'invio arriva alla scheda (evento `modificata`, `dati.campi`
// `cookie`, scritto dal sistema), e la spunta «non comunicare a Meta e Google» la mette la segreteria.
const noDopo = (creato_il: string, o: Riga = {}): Riga => ({
  id: `60000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, scuola_id: SEDE_A, scheda_id: SCHEDA,
  tipo: 'modificata', autore: null, autore_via: 'sistema', creato_il, dati: { campi: 'cookie', scelta: 'no' }, ...o,
})
const VIE = [['dall’agenda (segreteria)', 'segreteria'], ['dall’assistente', 'ai']] as const

describe('comunicaVisitaFissata · «No» dopo l’invio', () => {
  it.each(VIE)('«Accetto» nel modulo, poi «No» nel riquadro → visita fissata %s: niente a nessuno', async (_n, via) => {
    vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }, '2026-12-09T09:00:00.000Z'), noDopo('2026-12-09T09:05:00.000Z'))
    await comunicaVisitaFissata({ ...V, via })
    expect(rete).not.toHaveBeenCalled()
    expect(riga()).toMatchObject({ esito: 'scelta-no', canale: 'nessuno' })
  })

  it('un «No» più vecchio dell’ultimo modulo con «Accetto» non conta: la scelta nuova è quella del modulo', async () => {
    h.db.crm_eventi.push(noDopo('2026-12-08T09:00:00.000Z'), richiesta({ cookie: 'si', codici: CODICI }, '2026-12-09T09:00:00.000Z'))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
    expect(aGoogle()).toHaveLength(1)
    expect(riga()).toMatchObject({ esito: 'scelta-si' })
  })

  it('il «No» di un’altra scheda non conta', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }), noDopo('2026-12-09T10:00:00.000Z', { scheda_id: SCHEDA_DUE }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
  })

  it('un altro cambio della scheda (non il «No» della pagina) non conta', async () => {
    h.db.crm_eventi.push(
      richiesta({ cookie: 'si', codici: CODICI }),
      noDopo('2026-12-09T10:00:00.000Z', { dati: { campi: 'telefono1' }, autore_via: 'segreteria' }),
    )
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
  })
})

describe('comunicaVisitaFissata · spunta «non comunicare a Meta e Google»', () => {
  it.each(VIE)('spunta messa, «Accetto» e interruttore acceso → visita fissata %s: niente a nessuno', async (_n, via) => {
    vi.stubEnv('META_VISITE_NUMERO_CIFRATO', 'si')
    h.db.crm_schede = [scheda({ non_comunicare_annunci: true, non_comunicare_annunci_il: '2026-12-09T08:00:00.000Z' })]
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    await comunicaVisitaFissata({ ...V, via })
    expect(rete).not.toHaveBeenCalled()
    expect(riga()).toMatchObject({ esito: 'non-comunicare', canale: 'nessuno' })
  })

  it('anche nella sede di collaudo col codice di prova', async () => {
    vi.stubEnv('META_TEST_EVENT_CODE', 'TEST123')
    h.db.crm_schede = [scheda({ scuola_id: SEDE_E2E, non_comunicare_annunci: true })]
    h.db.crm_appuntamenti = [appuntamento({ scuola_id: SEDE_E2E })]
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }, undefined, { scuola_id: SEDE_E2E }))
    await comunicaVisitaFissata({ ...V, scuolaId: SEDE_E2E })
    expect(rete).not.toHaveBeenCalled()
    expect(riga()).toMatchObject({ esito: 'non-comunicare' })
  })

  it('messa dopo una visita già comunicata: non si richiama niente, e da lì non parte più nulla', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
    expect(aGoogle()).toHaveLength(1)
    const prima = rete.mock.calls.length

    h.db.crm_schede = [scheda({ non_comunicare_annunci: true })]
    // La stessa visita annunciata di nuovo (per esempio da un secondo giro) e una seconda visita: nessuna chiamata,
    // né per mandare né per chiedere di togliere quella già partita.
    await comunicaVisitaFissata(V)
    h.db.crm_appuntamenti.push(appuntamento({ id: '40000000-0000-4000-8000-000000000002', creato_il: '2026-12-11T09:00:00.000Z' }))
    await comunicaVisitaFissata({ ...V, appuntamentoId: '40000000-0000-4000-8000-000000000002' })
    expect(rete.mock.calls.length).toBe(prima)
  })

  it('tolta la spunta, si torna alla scelta della famiglia', async () => {
    h.db.crm_schede = [scheda({ non_comunicare_annunci: false, non_comunicare_annunci_il: null })]
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
  })

  it('prima della migrazione (la scheda non ha la colonna) nessuno può averla messa: si va avanti come prima', async () => {
    h.db.crm_schede = [scheda()]
    h.db.crm_eventi.push(richiesta({ cookie: 'si', codici: CODICI }))
    await comunicaVisitaFissata(V)
    expect(aMeta()).toHaveLength(1)
  })
})
