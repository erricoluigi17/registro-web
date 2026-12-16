// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { type DBFinto } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'

/**
 * `/api/teacher/timbrature` (GET mese, POST), `/oggi` e `/informativa`: l'insegnante timbra dalla sua app.
 * Il gate è uno finto, ma si prova COSA gli si chiede (solo `educator`); il rate limit è un finto che rispetta
 * il tetto dichiarato dalla route, così un tetto sbagliato nella route fa rosso.
 */
const h = vi.hoisted(() => ({
  requireDocente: vi.fn(),
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  rpc: vi.fn(),
  chiamate: new Map<string, number[]>(),
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
}))

vi.mock('@/lib/auth/require-staff', async (orig) => ({ ...((await orig()) as object), requireDocente: h.requireDocente }))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase: crea } = await import('../fixtures/finto-supabase')
  return {
    createAdminClient: async () =>
      crea(h.db, [], { errori: h.errori, rpc: { timbratura_registra: (args) => h.rpc(args) } }),
  }
})
vi.mock('@/lib/security/rate-limit', () => ({
  // Finestra scorrevole vera (con l'orologio finto dei test): un tetto o una finestra sbagliati nella route fanno rosso.
  rateLimit: async (key: string, opts: { limit: number; windowMs: number }) => {
    const ora = Date.now()
    const recenti = (h.chiamate.get(key) ?? []).filter((t) => ora - t < opts.windowMs)
    recenti.push(ora)
    h.chiamate.set(key, recenti)
    return { ok: recenti.length <= opts.limit, remaining: Math.max(0, opts.limit - recenti.length), retryAfterMs: 30_000 }
  },
  // Lettura del tetto: pieno se i colpi vivi della finestra sono almeno il limite. NON consuma.
  tettoRaggiunto: async (key: string, opts: { limit: number; windowMs: number }) => {
    const ora = Date.now()
    return (h.chiamate.get(key) ?? []).filter((t) => ora - t < opts.windowMs).length >= opts.limit
  },
  clientIp: () => '203.0.113.7',
}))
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>) => { h.log.push({ evento, livello, campi }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

import { GET, POST } from '@/app/api/teacher/timbrature/route'
import { GET as OGGI } from '@/app/api/teacher/timbrature/oggi/route'
import { POST as INFORMATIVA } from '@/app/api/teacher/timbrature/informativa/route'
import { codiceSchermo, finestraDi } from '@/lib/timbrature/codice'
import { VERSIONE_INFORMATIVA } from '@/lib/timbrature/informativa'

const IO = '11111111-1111-4111-8111-111111111111'
const ALTRA = '22222222-2222-4222-8222-222222222222'
const SEGRETO = 'segreto-di-prova-che-non-deve-mai-uscire'
// Martedì 10/11/2026, 08:30 a Roma (UTC+1).
const ORA = new Date('2026-11-10T07:30:07.000Z')

const sessione = (ruolo = 'educator') => ({ user: { id: IO, role: ruolo, scuola_id: SEDE_A } })
const negato = () => ({ response: NextResponse.json({ error: 'denied' }, { status: 403 }) })

const dbBase = (): DBFinto => ({
  schools: [{ id: SEDE_A, nome: 'Kidville di Prova' }, { id: SEDE_B, nome: 'Altra Sede' }],
  utenti: [
    { id: IO, nome: 'Io', cognome: 'Prova', scuola_id: SEDE_A, ruolo: 'educator', creato_il: '2026-01-01T00:00:00Z', archiviato_il: null },
    { id: ALTRA, nome: 'Altra', cognome: 'Prova', scuola_id: SEDE_A, ruolo: 'educator', creato_il: '2026-01-01T00:00:00Z', archiviato_il: null },
  ],
  anagrafica_personale: [],
  timbrature_regole: [
    { scuola_id: SEDE_A, attiva: true, attiva_dal: '2026-11-01', prova_fino_al: '2026-11-03', qr_secondi: 10, cifre_secondi: 20, responsabile_id: null },
  ],
  timbrature_schermi: [{ scuola_id: SEDE_A, segreto: SEGRETO }],
  timbrature_orari_sede: [
    { scuola_id: SEDE_A, dal: '2026-01-01', inizio: '08:00:00', fine: '16:00:00', giorni: [1, 2, 3, 4, 5], tolleranza_min: 10 },
  ],
  turni_personale: [],
  timbrature_personale: [],
  variazioni_personale: [],
  ritardi_decisioni: [],
  timbrature_chiusure: [],
  informative_personale_viste: [{ utente_id: IO, versione: VERSIONE_INFORMATIVA }],
})

const cifreOra = (indietro = 0) => codiceSchermo(SEGRETO, 'cifre', finestraDi(20, ORA) - indietro)
const qrOra = () => codiceSchermo(SEGRETO, 'qr', finestraDi(10, ORA))

const richiesta = (url: string, metodo: string, corpo?: unknown) =>
  new NextRequest(`https://app.kidville.it${url}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
const timbra = (corpo: unknown) => POST(richiesta('/api/teacher/timbrature', 'POST', corpo))

const rispostaRpc = (extra: Record<string, unknown> = {}) => ({
  data: [{ id: 'tim-1', avvenuta_il: ORA.toISOString(), gia_registrata: false, ...extra }],
  error: null,
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(ORA)
  h.requireDocente.mockReset()
  h.requireDocente.mockResolvedValue(sessione())
  h.db = dbBase()
  h.errori = {}
  h.chiamate = new Map()
  h.log = []
  h.rpc.mockReset()
  h.rpc.mockReturnValue(rispostaRpc())
})

describe('POST /api/teacher/timbrature', () => {
  it('codice a cifre giusto: 201, e la timbratura nasce con la sede riconosciuta e il metodo del canale', async () => {
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({
      id: 'tim-1',
      verso: 'entrata',
      avvenutaIl: ORA.toISOString(),
      sedeNome: 'Kidville di Prova',
      giaRegistrata: false,
    })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith({ p_utente: IO, p_scuola: SEDE_A, p_verso: 'entrata', p_metodo: 'cifre' })
    expect(h.requireDocente.mock.calls[0][1]).toEqual(['educator'])
  })

  it('il QR (16 caratteri, senza prefisso) vale con canale qr', async () => {
    h.db.timbrature_personale = [{ id: 'e1', utente_id: IO, scuola_id: SEDE_A, verso: 'entrata', avvenuta_il: '2026-11-10T06:58:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false }]
    const res = await timbra({ verso: 'uscita', canale: 'qr', codice: qrOra() })
    expect(res.status).toBe(201)
    expect(h.rpc).toHaveBeenCalledWith({ p_utente: IO, p_scuola: SEDE_A, p_verso: 'uscita', p_metodo: 'qr' })
  })

  it('timbrare in un’altra sede accesa: la timbratura nasce con la sede del codice, non con la sede madre', async () => {
    h.db.timbrature_regole.push({ scuola_id: SEDE_B, attiva: true, attiva_dal: '2026-11-01', prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: null })
    h.db.timbrature_schermi.push({ scuola_id: SEDE_B, segreto: 'segreto-della-seconda-sede' })
    const codice = codiceSchermo('segreto-della-seconda-sede', 'cifre', finestraDi(20, ORA))
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice })
    expect(res.status).toBe(201)
    expect(h.rpc).toHaveBeenCalledWith({ p_utente: IO, p_scuola: SEDE_B, p_verso: 'entrata', p_metodo: 'cifre' })
    expect((await res.json()).sedeNome).toBe('Altra Sede')
  })

  it('il codice di un altro canale non vale: le cifre non passano come QR', async () => {
    const res = await timbra({ verso: 'entrata', canale: 'qr', codice: cifreOra() })
    expect(res.status).toBe(422)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('codice scaduto: 422 CODICE_NON_VALIDO; nel log motivo e canale, mai il codice', async () => {
    const scaduto = cifreOra(3)
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: scaduto })
    expect(res.status).toBe(422)
    expect((await res.json()).codice).toBe('CODICE_NON_VALIDO')
    expect(h.rpc).not.toHaveBeenCalled()
    const riga = h.log.find((l) => l.campi.esito === 'codice-rifiutato')
    expect(riga?.campi).toMatchObject({ canale: 'cifre', motivo: 'non-riconosciuto' })
    expect(JSON.stringify(h.log)).not.toContain(scaduto)
  })

  it('il codice appena passato (finestra precedente) vale ancora', async () => {
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra(1) })
    expect(res.status).toBe(201)
  })

  it('una forma che non è un codice si rifiuta con motivo «forma»', async () => {
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: '12ab' })
    expect(res.status).toBe(422)
    expect(h.log.find((l) => l.campi.esito === 'codice-rifiutato')?.campi.motivo).toBe('forma')
  })

  it('il sesto tentativo in un minuto dà 429', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await timbra({ verso: 'entrata', canale: 'cifre', codice: '000000' })).status).toBe(422)
    }
    const sesto = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(sesto.status).toBe(429)
    expect(sesto.headers.get('retry-after')).toBe('30')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('un genitore (gate negato) prende 403 e non tocca niente', async () => {
    h.requireDocente.mockResolvedValue(negato())
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(403)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.chiamate.size).toBe(0)
  })

  it('sede spenta: 409 TIMBRATURE_SPENTE', async () => {
    h.db.timbrature_regole[0].attiva = false
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('tabelle assenti (database non migrato): funzione spenta, mai 500', async () => {
    h.errori = { timbrature_regole: { code: 'PGRST205', message: 'tabella assente' } }
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })

  it('senza presa visione dell’informativa: 409 INFORMATIVA_DA_LEGGERE', async () => {
    h.db.informative_personale_viste = []
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('INFORMATIVA_DA_LEGGERE')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('una presa visione di una versione vecchia non basta', async () => {
    h.db.informative_personale_viste = [{ utente_id: IO, versione: '2020-01' }]
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect((await res.json()).codice).toBe('INFORMATIVA_DA_LEGGERE')
  })

  it('un’ora mandata dal telefono viene ignorata: la funzione riceve solo utente, sede, verso e metodo', async () => {
    const res = await timbra({
      verso: 'entrata',
      canale: 'cifre',
      codice: cifreOra(),
      avvenutaIl: '2026-11-10T05:00:00Z',
      ora: '07:00',
      utente_id: ALTRA,
      scuola_id: SEDE_B,
    })
    expect(res.status).toBe(201)
    expect(h.rpc).toHaveBeenCalledWith({ p_utente: IO, p_scuola: SEDE_A, p_verso: 'entrata', p_metodo: 'cifre' })
    expect((await res.json()).avvenutaIl).toBe(ORA.toISOString())
  })

  it('stesso verso già registrato (GIA_TIMBRATO): 409', async () => {
    h.rpc.mockReturnValue({ data: null, error: { code: 'P0001', message: 'GIA_TIMBRATO' } })
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('GIA_TIMBRATO')
  })

  it('doppio tocco entro due minuti: 201 con giaRegistrata vero', async () => {
    h.rpc.mockReturnValue(rispostaRpc({ gia_registrata: true }))
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(201)
    expect((await res.json()).giaRegistrata).toBe(true)
  })

  it('un errore del database è 500 con codice, mai il testo dell’errore', async () => {
    h.rpc.mockReturnValue({ data: null, error: { code: 'XX000', message: 'dettaglio interno' } })
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('dettaglio interno')
  })

  it('il successo si registra nel log, senza il codice', async () => {
    const codice = cifreOra()
    await timbra({ verso: 'entrata', canale: 'cifre', codice })
    expect(h.log.some((l) => l.campi.esito === 'registrata')).toBe(true)
    expect(JSON.stringify(h.log)).not.toContain(codice)
  })

  it('«uscita» come prima riga del giorno durante il turno: 409 VERSO_NON_ATTESO, la funzione non viene chiamata e il codice non si consuma', async () => {
    const res = await timbra({ verso: 'uscita', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('VERSO_NON_ATTESO')
    expect(h.rpc).not.toHaveBeenCalled()
    expect([...h.chiamate.keys()].some((k) => k.startsWith('timbratura-rifiuti:'))).toBe(false)
  })

  it('«entrata» a giornata chiusa (uscita fatta dopo la fine del turno): 409 VERSO_NON_ATTESO', async () => {
    vi.setSystemTime(new Date('2026-11-10T15:30:00Z'))
    h.db.timbrature_personale = [
      { id: 'e1', utente_id: IO, scuola_id: SEDE_A, verso: 'entrata', avvenuta_il: '2026-11-10T06:58:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false },
      { id: 'u1', utente_id: IO, scuola_id: SEDE_A, verso: 'uscita', avvenuta_il: '2026-11-10T15:02:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false },
    ]
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: codiceSchermo(SEGRETO, 'cifre', finestraDi(20, new Date())) })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('VERSO_NON_ATTESO')
  })

  it('entrata dimenticata e alle 16:30 «uscita»: passa (resta l’uscita), mentre «entrata» no', async () => {
    vi.setSystemTime(new Date('2026-11-10T15:30:00Z'))
    const codice = codiceSchermo(SEGRETO, 'cifre', finestraDi(20, new Date()))
    expect((await timbra({ verso: 'entrata', canale: 'cifre', codice })).status).toBe(409)
    expect((await timbra({ verso: 'uscita', canale: 'cifre', codice })).status).toBe(201)
  })

  it('stesso verso dell’ultima timbratura di oggi: decide la funzione del database (doppio tocco o GIA_TIMBRATO)', async () => {
    h.db.timbrature_personale = [{ id: 'e1', utente_id: IO, scuola_id: SEDE_A, verso: 'entrata', avvenuta_il: '2026-11-10T07:29:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false }]
    h.rpc.mockReturnValue(rispostaRpc({ gia_registrata: true }))
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(201)
    expect((await res.json()).giaRegistrata).toBe(true)
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })

  it('la lettura di oggi fallita (non «spenta») è 500, mai un via libera', async () => {
    h.errori = { timbrature_personale: { code: 'XX000', message: 'guasto' } }
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(500)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  const rifiutato = () => timbra({ verso: 'entrata', canale: 'cifre', codice: '000000' })
  const giusto = () => timbra({ verso: 'entrata', canale: 'cifre', codice: codiceSchermo(SEGRETO, 'cifre', finestraDi(20, new Date())) })

  it('dopo venti codici sbagliati anche un codice GIUSTO riceve 429 con codice suo, non scrive niente e lascia una riga warn', async () => {
    for (let i = 0; i < 20; i++) {
      vi.setSystemTime(new Date(ORA.getTime() + i * 61_000))
      expect((await rifiutato()).status).toBe(422)
    }
    vi.setSystemTime(new Date(ORA.getTime() + 20 * 61_000))
    const res = await giusto()
    expect(res.status).toBe(429)
    expect((await res.json()).codice).toBe('TROPPI_CODICI_SBAGLIATI')
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.log.some((l) => l.livello === 'warn' && l.campi.esito === 'tetto-rifiuti-superato')).toBe(true)
    // Il controllo è una lettura: i tentativi bloccati non allungano il blocco (restano venti colpi, non di più).
    const chiave = [...h.chiamate.keys()].find((k) => k.startsWith('timbratura-rifiuti:'))
    expect(h.chiamate.get(chiave as string)).toHaveLength(20)
  })

  it('il tetto vale per il GIORNO di Roma: dopo la mezzanotte di Roma si riparte, e la chiave porta la data', async () => {
    for (let i = 0; i < 20; i++) {
      vi.setSystemTime(new Date(ORA.getTime() + i * 61_000))
      await rifiutato()
    }
    expect([...h.chiamate.keys()].some((k) => k === `timbratura-rifiuti:${IO}:2026-11-10`)).toBe(true)
    // 23:30 UTC del 10 = 00:30 del 11 a Roma.
    vi.setSystemTime(new Date('2026-11-10T23:30:00Z'))
    expect((await giusto()).status).toBe(201)
  })

  it('raggiunto la mattina resta bloccato per tutto il giorno di Roma', async () => {
    for (let i = 0; i < 20; i++) {
      vi.setSystemTime(new Date(ORA.getTime() + i * 61_000))
      await rifiutato()
    }
    vi.setSystemTime(new Date('2026-11-10T13:00:00Z'))
    expect((await giusto()).status).toBe(429)
  })

  it('diciannove codici sbagliati e poi quello giusto: 201', async () => {
    for (let i = 0; i < 19; i++) {
      vi.setSystemTime(new Date(ORA.getTime() + i * 61_000))
      expect((await rifiutato()).status).toBe(422)
    }
    vi.setSystemTime(new Date(ORA.getTime() + 19 * 61_000))
    expect((await giusto()).status).toBe(201)
  })

  it('i nostri guasti non contano: un errore del database nel controllo del codice non consuma il tetto', async () => {
    h.errori = { timbrature_schermi: { code: 'XX000', message: 'guasto' } }
    const res = await giusto()
    expect(res.status).toBe(500)
    expect([...h.chiamate.keys()].some((k) => k.startsWith('timbratura-rifiuti:'))).toBe(false)
  })

  it('chi timbra bene non consuma quel tetto: trenta timbrature giuste lo lasciano intatto', async () => {
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(new Date(ORA.getTime() + i * 61_000))
      expect((await giusto()).status).toBe(201)
    }
    expect([...h.chiamate.keys()].some((k) => k.startsWith('timbratura-rifiuti:'))).toBe(false)
  })

  it('accensione fissata nel futuro (attiva_dal): vale come sede spenta', async () => {
    h.db.timbrature_regole[0].attiva_dal = '2026-11-20'
    const res = await timbra({ verso: 'entrata', canale: 'cifre', codice: cifreOra() })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })

  it('corpo non valido: 400', async () => {
    const res = await timbra({ verso: 'pausa', canale: 'cifre', codice: '123456' })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/teacher/timbrature?mese', () => {
  const mese = (query = '?mese=2026-11') => GET(richiesta(`/api/teacher/timbrature${query}`, 'GET'))

  it('tabelle assenti (database non migrato): 409 TIMBRATURE_SPENTE, mai 500', async () => {
    h.errori = { timbrature_regole: { code: 'PGRST205', message: 'tabella assente' } }
    const res = await mese()
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })

  it('restituisce solo il mese di chi è in sessione, anche se si chiede un altro utente', async () => {
    h.db.timbrature_personale = [
      { id: 'a', utente_id: IO, scuola_id: SEDE_A, verso: 'entrata', avvenuta_il: '2026-11-10T06:55:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false },
      { id: 'b', utente_id: ALTRA, scuola_id: SEDE_A, verso: 'entrata', avvenuta_il: '2026-11-10T07:25:00Z', metodo: 'qr', annulla_id: null, solo_annulla: false },
    ]
    const res = await mese(`?mese=2026-11&utenteId=${ALTRA}&userId=${ALTRA}&utente_id=${ALTRA}`)
    expect(res.status).toBe(200)
    const j = await res.json()
    const del10 = j.giornate.find((g: { giorno: string }) => g.giorno === '2026-11-10')
    expect(del10.entrata).toBe('2026-11-10T06:55:00.000Z')
    expect(del10.timbrature).toHaveLength(1)
    expect(JSON.stringify(j)).not.toContain('2026-11-10T07:25')
    // I giorni di prova (fino al 03/11) si vedono ma restano fuori dai totali.
    expect(j.giornate.find((g: { giorno: string }) => g.giorno === '2026-11-02').inProva).toBe(true)
    expect(j.riepilogo.giorniLavorati).toBe(1)
    expect(JSON.stringify(j)).not.toContain(ALTRA)
  })

  it('il mese si ferma a oggi: nessuna giornata futura, così i totali sono quelli del quadro del responsabile', async () => {
    h.db.variazioni_personale = [{ id: 'v9', utente_id: IO, tipo: 'assenza', dal: '2026-11-20', al: '2026-11-21', ora: null, registrata_il: '2026-11-09T10:00:00Z', annullata_il: null }]
    const j = await (await mese()).json()
    const giorni = j.giornate.map((g: { giorno: string }) => g.giorno)
    expect(Math.max(...giorni.map((g: string) => Number(g.slice(8))))).toBeLessThanOrEqual(10)
    expect(j.riepilogo.assenze).toBe(0)
  })

  it('un mese interamente futuro: vuoto, non un errore', async () => {
    const res = await mese('?mese=2027-01')
    expect(res.status).toBe(200)
    expect((await res.json()).giornate).toEqual([])
  })

  it('accensione fissata nel futuro: 409 come sede spenta', async () => {
    h.db.timbrature_regole[0].attiva_dal = '2026-11-20'
    expect((await mese()).status).toBe(409)
  })

  it('mese malformato o assente: 400', async () => {
    expect((await mese('?mese=novembre')).status).toBe(400)
    expect((await mese('')).status).toBe(400)
  })

  it('genitore: 403', async () => {
    h.requireDocente.mockResolvedValue(negato())
    expect((await mese()).status).toBe(403)
  })

  it('sede spenta: 409', async () => {
    h.db.timbrature_regole[0].attiva = false
    expect((await mese()).status).toBe(409)
  })
})

describe('GET /api/teacher/timbrature/oggi', () => {
  const oggi = async () => (await OGGI(richiesta('/api/teacher/timbrature/oggi', 'GET'))).json()
  const riga = (verso: string, iso: string, scuola = SEDE_A) => ({
    id: `${verso}-${iso}`, utente_id: IO, scuola_id: scuola, verso, avvenuta_il: iso, metodo: 'qr', annulla_id: null, solo_annulla: false,
  })

  it('sede spenta o tabelle assenti: { attiva: false }', async () => {
    h.db.timbrature_regole[0].attiva = false
    expect(await oggi()).toEqual({ attiva: false })
    h.db = dbBase()
    h.errori = { timbrature_regole: { code: 'PGRST205', message: 'assente' } }
    expect(await oggi()).toEqual({ attiva: false })
    h.errori = { informative_personale_viste: { code: '42P01', message: 'assente' } }
    expect(await oggi()).toEqual({ attiva: false })
  })

  it('accensione fissata nel futuro: { attiva: false }', async () => {
    h.db.timbrature_regole[0].attiva_dal = '2026-11-20'
    expect(await oggi()).toEqual({ attiva: false })
  })

  it('un guasto del database NON è «sede spenta»: 500, così la scheda dice «non riesco a caricare»', async () => {
    h.errori = { timbrature_regole: { code: 'XX000', message: 'guasto' } }
    expect((await OGGI(richiesta('/api/teacher/timbrature/oggi', 'GET'))).status).toBe(500)
    h.errori = { timbrature_personale: { code: 'XX000', message: 'guasto' } }
    expect((await OGGI(richiesta('/api/teacher/timbrature/oggi', 'GET'))).status).toBe(500)
  })

  it('dà l’ora attesa (per la domanda sull’entrata molto tarda)', async () => {
    expect((await oggi()).oraAttesa).toBe('08:00')
    h.db.variazioni_personale = [{ id: 'v1', utente_id: IO, tipo: 'entrata_concordata', dal: '2026-11-10', al: '2026-11-10', ora: '09:30', registrata_il: '2026-11-09T10:00:00Z', annullata_il: null }]
    expect((await oggi()).oraAttesa).toBe('09:30')
  })

  it('genitore: 403', async () => {
    h.requireDocente.mockResolvedValue(negato())
    expect((await OGGI(richiesta('/api/teacher/timbrature/oggi', 'GET'))).status).toBe(403)
  })

  it('nessuna timbratura, turno in corso: tocca all’entrata', async () => {
    expect(await oggi()).toMatchObject({
      attiva: true,
      inProva: false,
      informativa: { versione: VERSIONE_INFORMATIVA, vista: true },
      turno: { inizio: '08:00', fine: '16:00' },
      prossimo: 'entrata',
      entrataMancante: false,
      timbrature: [],
    })
  })

  it('informativa non letta: lo dice', async () => {
    h.db.informative_personale_viste = []
    expect((await oggi()).informativa.vista).toBe(false)
  })

  it('entrata fatta, anche in un’altra sede: tocca all’uscita, con il nome di quella sede', async () => {
    h.db.timbrature_personale = [riga('entrata', '2026-11-10T06:58:00Z', SEDE_B)]
    const j = await oggi()
    expect(j.prossimo).toBe('uscita')
    expect(j.timbrature).toEqual([{ verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00.000Z', sedeNome: 'Altra Sede' }])
  })

  it('uscita fatta prima della fine del turno: si può rientrare; dopo la fine, null', async () => {
    h.db.timbrature_personale = [riga('entrata', '2026-11-10T06:58:00Z'), riga('uscita', '2026-11-10T07:20:00Z')]
    expect((await oggi()).prossimo).toBe('entrata')
    vi.setSystemTime(new Date('2026-11-10T15:30:00Z')) // 16:30 a Roma
    expect((await oggi()).prossimo).toBeNull()
  })

  it('entrata dimenticata e alle 16:30 si apre l’app: resta l’uscita, con entrataMancante, mai un’entrata', async () => {
    vi.setSystemTime(new Date('2026-11-10T15:30:00Z'))
    const j = await oggi()
    expect(j.prossimo).toBe('uscita')
    expect(j.entrataMancante).toBe(true)
  })

  it('giorno di riposo (sabato): si può comunque timbrare, senza turno', async () => {
    vi.setSystemTime(new Date('2026-11-14T08:00:00Z'))
    const j = await oggi()
    expect(j.turno).toBeNull()
    expect(j.prossimo).toBe('entrata')
  })
})

describe('POST /api/teacher/timbrature/informativa', () => {
  const leggi = (corpo: unknown) => INFORMATIVA(richiesta('/api/teacher/timbrature/informativa', 'POST', corpo))

  it('registra la presa visione della versione corrente', async () => {
    h.db.informative_personale_viste = []
    expect((await leggi({ versione: VERSIONE_INFORMATIVA })).status).toBe(200)
    expect(h.db.informative_personale_viste).toHaveLength(1)
    expect(h.db.informative_personale_viste[0]).toMatchObject({ utente_id: IO, versione: VERSIONE_INFORMATIVA })
  })

  it('la presa visione già data non è un errore', async () => {
    h.errori = { 'informative_personale_viste:insert': { code: '23505', message: 'duplicato' } }
    expect((await leggi({ versione: VERSIONE_INFORMATIVA })).status).toBe(200)
  })

  it('una versione che non è quella corrente: 409', async () => {
    const res = await leggi({ versione: '2020-01' })
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('INFORMATIVA_DA_LEGGERE')
  })

  it('genitore: 403', async () => {
    h.requireDocente.mockResolvedValue(negato())
    expect((await leggi({ versione: VERSIONE_INFORMATIVA })).status).toBe(403)
  })
})
