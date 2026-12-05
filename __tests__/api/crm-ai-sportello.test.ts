import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as AVVISI } from '@/app/api/crm/ai/sportello/avvisi/route'
import { POST as PORTA_GENITORE } from '@/app/api/crm/ai/sportello/genitore/route'
import { POST as PRANZO } from '@/app/api/crm/ai/sportello/mensa/route'
import { POST as SALDO } from '@/app/api/crm/ai/sportello/mensa/saldo/route'
import { accendiAi, integrazioniFinte, richiestaAi, TOKEN_B, tokenAttivoFinto } from '../fixtures/crm-ai'
import { creaFintoSupabase, type DBFinto, type Riga, type RispostaRpc } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'

const h = vi.hoisted(() => ({
  db: {} as DBFinto,
  logEvento: vi.fn(),
  logErrore: vi.fn(),
  menu: { attivo: true, chiuso: false } as Record<string, unknown>,
  anno: null as null | 'guasto' | { inizio: string; fine: string },
}))

// Il vero `scala_ticket_e_prenota` è idempotente su (alunno, giorno): qui la stessa regola.
function scalaTicket(args: Riga): RispostaRpc {
  const ticket = (h.db.ticket_mensa ?? []).find((t) => t.alunno_id === args.p_alunno_id)
  const gia = (h.db.mensa_prenotazioni ?? []).find((p) =>
    p.alunno_id === args.p_alunno_id && p.data === args.p_data && p.stato === 'prenotato')
  if (gia) return { data: Number(ticket?.saldo_ticket ?? 0), error: null }
  const nuovo = Number(ticket?.saldo_ticket ?? 0) - 1
  if (ticket) ticket.saldo_ticket = nuovo
  h.db.mensa_prenotazioni.push({
    id: `pr-${h.db.mensa_prenotazioni.length + 1}`, alunno_id: args.p_alunno_id, scuola_id: args.p_scuola_id,
    data: args.p_data, stato: 'prenotato', origine: args.p_origine, prenotato_da: args.p_utente_id,
  })
  return { data: nuovo, error: null }
}

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => creaFintoSupabase(h.db, [], {
    rpc: {
      crm_ai_token_attivo: tokenAttivoFinto(() => h.db),
      figli_attivi: ({ p_utente }: Riga) => ({
        data: p_utente === GENITORE
          ? [{ alunno_id: FIGLIO, frequenza_id: 'f-1', section_id: null, scuola_id: SEDE_A }]
          : [],
        error: null,
      }),
      avvisi_visibili_genitore: ({ p_utente }: Riga) => ({
        data: p_utente === GENITORE ? (h.db.coppie_avvisi ?? []) : [],
        error: null,
      }),
      scala_ticket_e_prenota: scalaTicket,
    },
    maxRighe: 1000,
  }),
}))
vi.mock('@/lib/security/rate-limit', () => ({
  rateLimit: async () => ({ ok: true, remaining: 59, retryAfterMs: 0 }),
  rateLimitLocale: () => ({ ok: true, remaining: 299, retryAfterMs: 0 }),
  clientIp: () => '203.0.113.1',
}))
vi.mock('@/lib/logging/logger', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/logging/logger')>()),
  logErrore: h.logErrore,
  logEvento: h.logEvento,
}))
vi.mock('@/lib/mensa/server', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/mensa/server')>()),
  // La sede chiude le prenotazioni dei genitori alle 9:30: l'assistente arriva comunque alle 10:30.
  loadMensaConfig: async () => ({ cutoffOra: '09:30', giorniAttivi: [1, 2, 3, 4, 5], settimaneRotazione: 4, sogliaSaldoBasso: 5 }),
  loadResolveOptions: async () => ({}),
  resolveMenuConfigId: async () => null,
}))
vi.mock('@/lib/mensa/resolveMenu', () => ({ resolveMenuGiorno: () => h.menu }))
vi.mock('@/lib/mensa/allergie-check', () => ({ controllaAllergie: async () => {} }))
vi.mock('@/lib/mensa/prenota-server', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/mensa/prenota-server')>()),
  annoAttivoDellaSede: async () => h.anno,
}))

// Nomi e numeri inventati.
const GENITORE = '20000000-0000-4000-8000-000000000001'
const FIGLIO = '60000000-0000-4000-8000-000000000001'
const NON_FIGLIO = '60000000-0000-4000-8000-000000000002'
const TEL = '+39 333 000 0001'
const NUMERI = ['3330000001', '333 000 0001', '+39 333']

function dbBase(): DBFinto {
  return {
    crm_integrazioni: integrazioniFinte(),
    utenti: [{ id: GENITORE, cellulare: TEL, ruolo: 'genitore', attivo: true, scuola_id: SEDE_A }],
    alunni: [
      { id: FIGLIO, nome: 'Primo', cognome: 'Sintetico', scuola_id: SEDE_A, classe_sezione: 'A', section_id: null, allergies: null, allergeni: null },
      { id: NON_FIGLIO, nome: 'Altro', cognome: 'Sintetico', scuola_id: SEDE_A, classe_sezione: 'A', section_id: null, allergies: null, allergeni: null },
    ],
    student_parents: [],
    parents: [],
    ticket_mensa: [{ alunno_id: FIGLIO, saldo_ticket: 5 }, { alunno_id: NON_FIGLIO, saldo_ticket: 5 }],
    mensa_prenotazioni: [],
    avvisi: [],
    coppie_avvisi: [],
  }
}

const corpo = (campi: Riga = {}) => ({ sede: SEDE_A, telefono: TEL, ...campi })
const genitore = (campi: Riga = {}, token?: string) =>
  PORTA_GENITORE(richiestaAi('/api/crm/ai/sportello/genitore', { metodo: 'POST', token, corpo: corpo(campi) }))
const saldo = (campi: Riga = {}) =>
  SALDO(richiestaAi('/api/crm/ai/sportello/mensa/saldo', {
    metodo: 'POST', corpo: corpo({ alunno: FIGLIO, dal: '2026-12-01', al: '2026-12-31', ...campi }),
  }))
const pranzo = (campi: Riga = {}, chiave: string | null = 'chiave-pranzo-0001') =>
  PRANZO(richiestaAi('/api/crm/ai/sportello/mensa', {
    metodo: 'POST', chiave: chiave ?? undefined, corpo: corpo({ alunno: FIGLIO, data: '2026-12-02', ...campi }),
  }))
const avvisi = () => AVVISI(richiestaAi('/api/crm/ai/sportello/avvisi', { metodo: 'POST', corpo: corpo() }))

function alle(istante: string) {
  vi.setSystemTime(new Date(istante))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  alle('2026-12-02T07:00:00.000Z') // 8:00 a Roma
  accendiAi([SEDE_A, SEDE_B])
  vi.stubEnv('CRM_AI_SPORTELLO_SEDI', `${SEDE_A},${SEDE_B}`)
  h.db = dbBase()
  h.menu = { attivo: true, chiuso: false }
  h.anno = null
  h.logEvento.mockClear()
  h.logErrore.mockClear()
})

describe('cancello dello Sportello', () => {
  it('sede fuori da CRM_AI_SPORTELLO_SEDI = 403', async () => {
    vi.stubEnv('CRM_AI_SPORTELLO_SEDI', SEDE_B)
    const r = await genitore()
    expect(r.status).toBe(403)
    expect((await r.json()).codice).toBe('SEDE_NON_AMMESSA')
  })

  it('CRM_AI_SPORTELLO_SEDI vuota = 403 ovunque', async () => {
    vi.stubEnv('CRM_AI_SPORTELLO_SEDI', '')
    expect((await genitore()).status).toBe(403)
    expect((await pranzo()).status).toBe(403)
    expect(h.db.mensa_prenotazioni).toEqual([])
  })

  it('chiave di un\'altra sede con la sede nel corpo = 403', async () => {
    const r = await genitore({}, TOKEN_B)
    expect(r.status).toBe(403)
  })

  it('nessun numero nei log', async () => {
    await genitore()
    await saldo()
    await pranzo()
    await avvisi()
    const registro = JSON.stringify([h.logEvento.mock.calls, h.logErrore.mock.calls])
    for (const n of NUMERI) expect(registro).not.toContain(n)
  })
})

describe('genitore dal numero', () => {
  it('trova il genitore e dà solo i nomi di battesimo dei figli, senza il suo id', async () => {
    const r = await genitore()
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ esito: 'uno', figli: [{ alunnoId: FIGLIO, nome: 'Primo' }] })
  })

  it('un numero sconosciuto è «non-trovato»', async () => {
    const r = await genitore({ telefono: '3339999999' })
    expect(await r.json()).toEqual({ esito: 'non-trovato' })
  })

  it('due genitori con lo stesso numero non bastano', async () => {
    h.db.utenti.push({ id: '20000000-0000-4000-8000-000000000002', cellulare: '3330000001', ruolo: 'genitore', attivo: true, scuola_id: SEDE_A })
    expect(await (await genitore()).json()).toEqual({ esito: 'non-trovato' })
  })
})

describe('saldo e pranzi', () => {
  it('dà saldo, pranzi del periodo e orario limite dell\'assistente', async () => {
    h.db.mensa_prenotazioni.push(
      { id: 'p1', alunno_id: FIGLIO, data: '2026-12-03', stato: 'prenotato' },
      { id: 'p2', alunno_id: FIGLIO, data: '2027-01-08', stato: 'prenotato' },
    )
    const r = await saldo()
    expect(await r.json()).toEqual({
      esito: 'ok', saldo: 5, prenotazioni: [{ data: '2026-12-03', stato: 'prenotato' }], cutoffOra: '10:30',
    })
  })

  it('al massimo 31 giorni', async () => {
    expect((await saldo({ al: '2027-01-01' })).status).toBe(400)
    expect((await saldo({ dal: '2026-12-31', al: '2026-12-01' })).status).toBe(400)
  })

  it('un bambino che non è figlio di quel numero è «non-trovato»', async () => {
    expect(await (await saldo({ alunno: NON_FIGLIO })).json()).toEqual({ esito: 'non-trovato' })
  })
})

describe('prenota il pranzo', () => {
  it('prenota alle 10:29 e rifiuta alle 10:31 di Roma, anche se la sede chiude alle 9:30', async () => {
    alle('2026-12-02T09:29:00.000Z') // 10:29 a Roma, ora solare
    expect(await (await pranzo()).json()).toEqual({ esito: 'prenotato', saldo: 4 })
    alle('2026-12-03T09:31:00.000Z') // 10:31 a Roma
    expect(await (await pranzo({ data: '2026-12-03' }, 'chiave-pranzo-0002')).json()).toEqual({ esito: 'oltre-orario' })
    expect(h.db.mensa_prenotazioni).toHaveLength(1)
    expect(h.db.mensa_prenotazioni[0]).toMatchObject({ origine: 'assistente', prenotato_da: null, data: '2026-12-02' })
  })

  it('anche in ora legale', async () => {
    alle('2027-05-12T08:29:00.000Z') // 10:29 a Roma, ora legale
    expect((await (await pranzo({ data: '2027-05-12' })).json()).esito).toBe('prenotato')
    alle('2027-05-13T08:31:00.000Z') // 10:31 a Roma
    expect((await (await pranzo({ data: '2027-05-13' }, 'chiave-pranzo-0003')).json()).esito).toBe('oltre-orario')
  })

  it('un giorno passato è oltre l\'orario', async () => {
    expect(await (await pranzo({ data: '2026-12-01' })).json()).toEqual({ esito: 'oltre-orario' })
  })

  it('senza ticket dà senza-ticket e non scala niente', async () => {
    h.db.ticket_mensa[0].saldo_ticket = 0
    expect(await (await pranzo()).json()).toEqual({ esito: 'senza-ticket', saldo: 0 })
    expect(h.db.mensa_prenotazioni).toEqual([])
    expect(h.db.ticket_mensa[0].saldo_ticket).toBe(0)
  })

  it('stessa Idempotency-Key due volte = una sola prenotazione', async () => {
    expect((await (await pranzo()).json()).esito).toBe('prenotato')
    expect(await (await pranzo()).json()).toEqual({ esito: 'gia-prenotato', saldo: 4 })
    expect(h.db.mensa_prenotazioni).toHaveLength(1)
    expect(h.db.ticket_mensa[0].saldo_ticket).toBe(4)
  })

  it('senza Idempotency-Key = 400 e niente scritto', async () => {
    expect((await pranzo({}, null)).status).toBe(400)
    expect(h.db.mensa_prenotazioni).toEqual([])
  })

  it('mensa chiusa o fuori dall\'anno scolastico = giorno-chiuso', async () => {
    h.menu = { attivo: true, chiuso: true }
    expect(await (await pranzo()).json()).toEqual({ esito: 'giorno-chiuso' })
    h.menu = { attivo: true, chiuso: false }
    h.anno = { inizio: '2027-09-01', fine: '2028-06-30' }
    expect(await (await pranzo()).json()).toEqual({ esito: 'giorno-chiuso' })
    expect(h.db.mensa_prenotazioni).toEqual([])
  })

  it('il figlio di un altro numero non si prenota', async () => {
    expect(await (await pranzo({ alunno: NON_FIGLIO })).json()).toEqual({ esito: 'non-trovato' })
    expect(h.db.mensa_prenotazioni).toEqual([])
  })
})

describe('avvisi', () => {
  const avviso = (id: string, scadenza: string, campi: Riga = {}): Riga => ({
    id, scuola_id: SEDE_A, titolo: `Titolo ${id}`, contenuto: 'Testo inventato', giorno_competenza: '2026-12-10',
    scadenza_adesione: null, scadenza_avviso: scadenza, created_at: '2026-11-30T10:00:00.000Z', ...campi,
  })

  it('gli avvisi scaduti non compaiono, e nemmeno quelli che il genitore non vede', async () => {
    const VIVO = '80000000-0000-4000-8000-000000000001'
    const SCADUTO = '80000000-0000-4000-8000-000000000002'
    const NON_SUO = '80000000-0000-4000-8000-000000000003'
    h.db.avvisi.push(
      avviso(VIVO, '2026-12-10T22:59:59.999Z'),
      avviso(SCADUTO, '2026-12-01T22:59:59.999Z'),
      avviso(NON_SUO, '2026-12-10T22:59:59.999Z'),
    )
    h.db.coppie_avvisi.push({ avviso_id: VIVO, alunno_id: FIGLIO }, { avviso_id: SCADUTO, alunno_id: FIGLIO })
    const dati = await (await avvisi()).json()
    expect(dati.esito).toBe('ok')
    expect(dati.avvisi).toEqual([{
      id: VIVO, titolo: `Titolo ${VIVO}`, contenuto: 'Testo inventato', giorno_competenza: '2026-12-10',
      scadenza_adesione: null, alunni: [FIGLIO],
    }])
  })
})
