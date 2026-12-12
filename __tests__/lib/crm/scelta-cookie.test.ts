import { beforeEach, describe, expect, it, vi } from 'vitest'
import { creaFintoSupabase, type DBFinto, type ErrorePostgrest, type Riga } from '../../fixtures/finto-supabase'
import { SEDE_A, SEDE_B, SEDE_E2E } from '../../fixtures/sedi'

/**
 * La scelta sui cookie di una scheda e il «No» dato dopo l'invio (regia, 11/12/2026). `sceltaDellaScheda` è pura;
 * `registraNoDopoInvio` cerca la richiesta dal suo identificativo casuale e scrive l'evento sulla scheda (CRM finto, che
 * applica davvero i filtri). Vale solo da «sì» a «no». Mai l'identificativo, un nome o un numero nei log.
 */
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message?: string }>,
  /** Il guasto che c'è solo alla PRIMA connessione (revisione finale: un tentativo in più). */
  erroriPrimaVolta: null as Record<string, { code: string; message?: string }> | null,
  log: [] as unknown[][],
  scritture: [] as { tabella: string; operazione: string; valori: Record<string, unknown>[] }[],
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => {
    const errori = h.erroriPrimaVolta ?? h.errori
    h.erroriPrimaVolta = null
    return creaFintoSupabase(h.db as DBFinto, [], { errori: errori as Record<string, ErrorePostgrest>, scritture: h.scritture as never })
  },
}))
vi.mock('@/lib/logging/logger', async (originale) => ({
  ...(await originale<typeof import('@/lib/logging/logger')>()),
  logEvento: (...a: unknown[]) => { h.log.push(a) },
  logErrore: (...a: unknown[]) => { h.log.push(a) },
}))

const { sceltaDellaScheda, registraNoDopoInvio, DATI_NO_DOPO_INVIO } = await import('@/lib/crm/scelta-cookie')

const SCHEDA = '30000000-0000-4000-8000-00000000000a'
const R = '5f1e2d3c-4b5a-4968-8777-8930795b0a1f'
const R_ALTRO = '6a1e2d3c-4b5a-4968-8777-8930795b0a2e'

let n = 0
const richiesta = (dati: Riga, creato_il = '2026-12-09T09:00:00.000Z', o: Riga = {}): Riga => ({
  id: `50000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, scuola_id: SEDE_A, scheda_id: SCHEDA,
  tipo: 'richiesta_sito', autore: null, autore_via: 'sistema', creato_il, dati, testo: null, ...o,
})
const noDopo = (creato_il: string): Riga => ({
  id: `60000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, scuola_id: SEDE_A, scheda_id: SCHEDA,
  tipo: 'modificata', autore: null, autore_via: 'sistema', creato_il, dati: { ...DATI_NO_DOPO_INVIO }, testo: null,
})
const scritti = () => h.scritture.filter((w) => w.tabella === 'crm_eventi' && w.operazione === 'insert').flatMap((w) => w.valori)
const esito = () => h.log.map((a) => a[2] as Record<string, unknown>).filter((c) => c?.operazione === 'crm/scelta-cookie:no-dopo-invio').map((c) => c.esito)

beforeEach(() => {
  h.errori = {}
  h.erroriPrimaVolta = null
  h.log = []
  h.scritture = []
  h.db = {
    schools: [
      { id: SEDE_A, nome: 'Kidville Cesa' },
      { id: SEDE_B, nome: 'Kidville Aversa' },
      { id: SEDE_E2E, nome: 'Kidville E2E' },
    ],
    crm_schede: [{ id: SCHEDA, scuola_id: SEDE_A, anonimizzata_il: null, genitore_nome: 'Famiglia Prova', telefoni_norm: ['3330000001'] }],
    crm_eventi: [],
  }
})

// ─────────────────────────────────────────────────────────────────────────────────────
describe('sceltaDellaScheda', () => {
  const r = (cookie: unknown, creato_il: string) => ({ dati: cookie === undefined ? {} : { cookie }, creato_il })

  it.each([
    ['nessuna richiesta', [], null, null],
    ['richieste senza scelta', [r(undefined, '2026-12-09T09:00:00Z')], null, null],
    ['l’ultima che sceglie: «si»', [r(undefined, '2026-12-10T09:00:00Z'), r('si', '2026-12-09T09:00:00Z')], null, 'si'],
    ['«si» poi «No» dopo l’invio', [r('si', '2026-12-09T09:00:00Z')], '2026-12-09T09:05:00Z', 'no'],
    ['«No» nello stesso istante: vince il «No»', [r('si', '2026-12-09T09:00:00Z')], '2026-12-09T09:00:00Z', 'no'],
    ['«No» più vecchio del modulo nuovo con «si»', [r('si', '2026-12-10T09:00:00Z')], '2026-12-09T09:00:00Z', 'si'],
    ['«no» nel modulo resta «no»', [r('no', '2026-12-09T09:00:00Z')], '2026-12-08T09:00:00Z', 'no'],
    ['orario che non si legge: nel dubbio «no»', [r('si', 'non-una-data')], '2026-12-09T09:00:00Z', 'no'],
  ] as const)('%s', (_n, richieste, ultimoNo, atteso) => {
    expect(sceltaDellaScheda(richieste as never, ultimoNo).scelta).toBe(atteso)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────
describe('registraNoDopoInvio', () => {
  it('«Accetto» nel modulo, poi «No» → un evento `modificata` del sistema sulla scheda, nella sua sede', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }))
    await registraNoDopoInvio(R)
    expect(scritti()).toEqual([
      expect.objectContaining({
        scheda_id: SCHEDA, scuola_id: SEDE_A, tipo: 'modificata', autore: null, autore_via: 'sistema',
        dati: { campi: 'cookie', scelta: 'no' }, testo: null,
      }),
    ])
    expect(esito()).toEqual(['no-registrato'])
  })

  it('vale anche per la sede di collaudo', async () => {
    h.db.crm_schede[0].scuola_id = SEDE_E2E
    h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }, undefined, { scuola_id: SEDE_E2E }))
    await registraNoDopoInvio(R)
    expect(scritti()).toHaveLength(1)
    expect(scritti()[0].scuola_id).toBe(SEDE_E2E)
  })

  it.each([
    ['identificativo che non esiste', () => h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R_ALTRO })), 'nessuna-richiesta'],
    ['richiesta con «No» nel modulo (solo da sì a no)', () => h.db.crm_eventi.push(richiesta({ cookie: 'no', evento: R })), 'niente-da-cambiare'],
    ['«No» già arrivato: non si ripete', () => h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }), noDopo('2026-12-09T10:00:00.000Z')), 'niente-da-cambiare'],
    ['il modulo più recente dice «no»', () => h.db.crm_eventi.push(
      richiesta({ cookie: 'si', evento: R }, '2026-12-08T09:00:00.000Z'),
      richiesta({ cookie: 'no', evento: R_ALTRO }, '2026-12-09T09:00:00.000Z'),
    ), 'niente-da-cambiare'],
    ['scheda anonimizzata', () => {
      h.db.crm_schede[0].anonimizzata_il = '2026-12-10T09:00:00.000Z'
      h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }))
    }, 'scheda-anonimizzata'],
    ['richiesta di una sede che non è fra quelle note', () => h.db.crm_eventi.push(
      richiesta({ cookie: 'si', evento: R }, undefined, { scuola_id: '99999999-0000-4000-8000-000000000009' }),
    ), 'nessuna-richiesta'],
    ['un evento che non è una richiesta dal sito, con lo stesso identificativo', () => h.db.crm_eventi.push(
      richiesta({ cookie: 'si', evento: R }, undefined, { tipo: 'nota' }),
    ), 'nessuna-richiesta'],
  ])('%s → nessuna scrittura', async (_n, prepara, atteso) => {
    prepara()
    const prima = h.db.crm_eventi.length
    await registraNoDopoInvio(R)
    expect(h.db.crm_eventi).toHaveLength(prima)
    expect(esito()).toEqual([atteso])
  })

  it('«No», poi un modulo nuovo con «Accetto», poi di nuovo «No» → un secondo evento', async () => {
    h.db.crm_eventi.push(
      richiesta({ cookie: 'si', evento: R_ALTRO }, '2026-12-08T09:00:00.000Z'),
      noDopo('2026-12-08T10:00:00.000Z'),
      richiesta({ cookie: 'si', evento: R }, '2026-12-09T09:00:00.000Z'),
    )
    await registraNoDopoInvio(R)
    expect(scritti()).toHaveLength(1)
  })

  it('un guasto del database non lancia e non scrive: riprova una volta, poi una riga error, senza l’identificativo né dati della famiglia', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }))
    h.errori = { crm_eventi: { code: '08006', message: 'connessione persa' } }
    await expect(registraNoDopoInvio(R)).resolves.toBeUndefined()
    expect(esito()).toEqual(['riprovo', 'no-non-registrato'])
    expect(h.log.filter((a) => a[1] === 'error')).toHaveLength(1)
    expect(scritti()).toEqual([])
  })

  // Revisione finale (11/12/2026): la famiglia ha già avuto il suo 204 e il browser ha già dimenticato l'identificativo;
  // un guasto di un attimo non deve perdere il «No».
  it.each([
    ['nella ricerca della richiesta', { crm_eventi: { code: '08006', message: 'connessione persa' } }],
    ['nella lettura della scheda', { crm_schede: { code: '57014', message: 'tempo scaduto' } }],
    ['nella scrittura dell’evento', { 'crm_eventi:insert': { code: '08006', message: 'connessione persa' } }],
  ])('un guasto di un attimo %s: si riprova una volta e il «No» arriva', async (_n, errori) => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }))
    h.erroriPrimaVolta = errori
    await registraNoDopoInvio(R)
    expect(scritti()).toEqual([expect.objectContaining({ scheda_id: SCHEDA, tipo: 'modificata', dati: DATI_NO_DOPO_INVIO })])
    expect(esito()).toEqual(['riprovo', 'no-registrato'])
    // Nessuna riga error di questa operazione (la scrittura fallita la segnala `registraEvento`, con la sua operazione).
    const erroriNostri = h.log.filter((a) => a[1] === 'error' && (a[2] as Record<string, unknown>)?.operazione === 'crm/scelta-cookie:no-dopo-invio')
    expect(erroriNostri).toEqual([])
  })

  it('nei log mai l’identificativo, il nome o il numero', async () => {
    h.db.crm_eventi.push(richiesta({ cookie: 'si', evento: R }))
    await registraNoDopoInvio(R)
    await registraNoDopoInvio(R_ALTRO)
    const tutto = JSON.stringify(h.log.map((a) => a.map((x) => (x instanceof Error ? x.message : x))))
    for (const vietato of [R, R_ALTRO, 'Famiglia Prova', '3330000001']) expect(tutto).not.toContain(vietato)
  })
})
