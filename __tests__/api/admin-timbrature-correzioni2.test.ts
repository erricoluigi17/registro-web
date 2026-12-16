// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { SEDE_A } from '../fixtures/sedi'
import {
  ADESSO,
  ANNA,
  BRUNO,
  DOMANI,
  OGGI,
  RESPONSABILE,
  SEGRETERIA,
  dbTimbrature,
  timbratura,
} from '../fixtures/timbrature-admin'

/**
 * «Correzioni 2» del controllo: i punti minori del secondo ricontrollo (uscita senza entrata, verso, riaccensione, 60 giorni, log). Ogni test è nato rosso. Il finto client filtra
 * e scrive davvero; i rifiuti del database si provano con l'errore iniettato.
 */
const h = vi.hoisted(() => ({
  utente: { id: '', role: 'segreteria', scuola_id: '' } as { id: string; role: string; scuola_id: string },
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
}))

vi.mock('@/lib/auth/require-staff', async (orig) => ({
  ...((await orig()) as object),
  requireStaff: async (_r: unknown, allowed: readonly string[] = ['admin', 'coordinator', 'segreteria']) =>
    allowed.includes(h.utente.role)
      ? { user: h.utente }
      : { response: NextResponse.json({ error: 'Accesso negato', codice: 'RUOLO_NON_AMMESSO' }, { status: 403 }) },
}))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase: crea } = await import('../fixtures/finto-supabase')
  return { createAdminClient: async () => crea(h.db, [], { errori: h.errori }) }
})
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>) => { h.log.push({ evento, livello, campi }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

import { GET as ESPORTA } from '@/app/api/admin/timbrature/esporta/route'
import { POST as MANUALE } from '@/app/api/admin/timbrature/manuale/route'
import { PUT as REGOLE_PUT } from '@/app/api/admin/timbrature/regole/route'
import { DELETE as CHIUSURE_DEL } from '@/app/api/admin/timbrature/chiusure/route'
import { DELETE as TURNI_DEL, PATCH as TURNI_PATCH } from '@/app/api/admin/timbrature/turni/route'
import { DELETE as VARIAZIONI_DEL, POST as VARIAZIONI_POST } from '@/app/api/admin/timbrature/variazioni/route'

const BASE = 'https://app.kidville.it/api/admin/timbrature/'
const come = (id: string, role: string, scuola = SEDE_A) => { h.utente = { id, role, scuola_id: scuola } }
const invia = (percorso: string, metodo: string, corpo?: unknown) =>
  new NextRequest(`${BASE}${percorso}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
const put = (corpo: unknown) => invia('regole', 'PUT', corpo)
const regole = () => h.db.timbrature_regole[0]
const giorniFa = (n: number) => new Date(ADESSO.getTime() - n * 86_400_000).toISOString().slice(0, 10)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(RESPONSABILE, 'admin')
})
afterEach(() => vi.useRealTimers())

const uuid = (n: number) => `82000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const nuova = (utente: string, verso: string, ora: string) => ({ utente_id: utente, giorno: OGGI, ora, verso, motivo: 'dimenticata' })
const codice = async (r: Response) => (await r.json()).codice

describe('2 · a mano non si inserisce un’uscita senza un’entrata valida prima', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))

  it('nessuna timbratura quel giorno: l’uscita è rifiutata (409 TIMBRATURA_FUORI_SEQUENZA) e non resta niente', async () => {
    const res = await MANUALE(invia('manuale', 'POST', nuova(BRUNO, 'uscita', '07:58')))
    expect(res.status).toBe(409)
    expect(await codice(res)).toBe('TIMBRATURA_FUORI_SEQUENZA')
    expect(h.db.timbrature_personale).toHaveLength(0)
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-uscita-senza-entrata' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('l’entrata vera è alle 8:20: un’uscita alle 7:58 (prima dell’entrata) è rifiutata, quindi non si può cancellare il ritardo', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z')) // 08:20 Roma
    const res = await MANUALE(invia('manuale', 'POST', nuova(ANNA, 'uscita', '07:58')))
    expect(res.status).toBe(409)
    expect(h.db.timbrature_personale).toHaveLength(1)
  })

  it('un’uscita DOPO un’entrata valida è ammessa', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z'))
    expect((await MANUALE(invia('manuale', 'POST', nuova(ANNA, 'uscita', '09:30')))).status).toBe(201)
  })

  it('se l’unica entrata è annullata, l’uscita non ha più un’entrata valida: rifiutata', async () => {
    const e = timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z')
    h.db.timbrature_personale.push(e, timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z', { annulla_id: e.id, solo_annulla: true }))
    expect((await MANUALE(invia('manuale', 'POST', nuova(ANNA, 'uscita', '09:30')))).status).toBe(409)
  })
})

describe('3 · una correzione non cambia il verso', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))

  it('correggere un’entrata con un’uscita: 409 VERSO_NON_MODIFICABILE, niente scritto, rifiuto nel log', async () => {
    const e = timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z')
    h.db.timbrature_personale.push(e)
    const res = await MANUALE(invia('manuale', 'POST', { ...nuova(ANNA, 'uscita', '09:30'), sostituisce_id: e.id }))
    expect(res.status).toBe(409)
    expect(await codice(res)).toBe('VERSO_NON_MODIFICABILE')
    expect(h.db.timbrature_personale).toHaveLength(1)
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-verso-cambiato')).toBe(true)
  })

  it('correggere un’entrata con un’entrata (stesso verso) passa', async () => {
    const e = timbratura(ANNA, 'entrata', '2026-11-10T07:20:00.000Z')
    h.db.timbrature_personale.push(e)
    expect((await MANUALE(invia('manuale', 'POST', { ...nuova(ANNA, 'entrata', '08:10'), sostituisce_id: e.id }))).status).toBe(201)
  })
})

describe('4 · riaccendere: una chiusura valida che copre già quei giorni non si raddoppia', () => {
  beforeEach(() => {
    Object.assign(regole(), { attiva: false, spenta_dal: '2026-11-05' }) // giorni interi: dal 6 al 9
  })
  const chiusura = (extra: Record<string, unknown> = {}) => ({
    id: uuid(1), scuola_id: SEDE_A, dal: '2026-11-06', al: '2026-11-09', creata_da: SEGRETERIA, creata_il: ADESSO.toISOString(), annullata_da: null, annullata_il: null, ...extra,
  })

  it('una chiusura valida già presente (tentativo interrotto): nessuna seconda', async () => {
    h.db.timbrature_chiusure.push(chiusura())
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure).toHaveLength(1)
    expect(regole()).toMatchObject({ attiva: true, spenta_dal: null })
  })

  it('una chiusura ANNULLATA non conta: se ne scrive una nuova', async () => {
    h.db.timbrature_chiusure.push(chiusura({ annullata_da: SEGRETERIA, annullata_il: ADESSO.toISOString() }))
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure.filter((c) => !c.annullata_il)).toHaveLength(1)
  })

  it('senza nessuna chiusura se ne scrive una', async () => {
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure).toHaveLength(1)
    expect(h.db.timbrature_chiusure[0]).toMatchObject({ dal: '2026-11-06', al: '2026-11-09' })
  })
})

describe('5 · spegnere una sede mai accesa non scrive spenta_dal', () => {
  it('attiva_dal nulla: attiva false e spenta_dal resta nulla', async () => {
    Object.assign(regole(), { attiva: false, attiva_dal: null, spenta_dal: null })
    expect((await REGOLE_PUT(put({ attiva: false }))).status).toBe(200)
    expect(regole()).toMatchObject({ attiva: false, spenta_dal: null, attiva_dal: null })
  })
})

describe('6 · variazioni: stesso limite di 60 giorni delle timbrature a mano', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))
  const assenza = (dal: string) => ({ utente_id: ANNA, tipo: 'assenza', dal, al: dal })

  it('POST: un’assenza di 61 giorni fa è rifiutata (400 DATA_TROPPO_INDIETRO), una di 60 passa', async () => {
    const no = await VARIAZIONI_POST(invia('variazioni', 'POST', assenza(giorniFa(61))))
    expect(no.status).toBe(400)
    expect(await codice(no)).toBe('DATA_TROPPO_INDIETRO')
    expect(h.db.variazioni_personale).toHaveLength(0)
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', assenza(giorniFa(60))))).status).toBe(201)
  })

  it('DELETE: una variazione che comincia 61 giorni fa non si annulla, una recente sì', async () => {
    const riga = (n: number, dal: string) => ({
      id: uuid(n), utente_id: ANNA, scuola_id: SEDE_A, tipo: 'assenza', dal, al: dal, ora: null, registrata_da: SEGRETERIA,
      registrata_il: ADESSO.toISOString(), annullata_da: null, annullata_il: null,
    })
    h.db.variazioni_personale.push(riga(10, giorniFa(61)), riga(11, giorniFa(5)))
    const no = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(10)}&scuola_id=${SEDE_A}`, 'DELETE'))
    expect(no.status).toBe(400)
    expect(await codice(no)).toBe('DATA_TROPPO_INDIETRO')
    expect(h.db.variazioni_personale[0].annullata_il).toBeNull()
    expect((await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(11)}&scuola_id=${SEDE_A}`, 'DELETE'))).status).toBe(200)
    expect(h.db.variazioni_personale[1].annullata_il).not.toBeNull()
  })
})

describe('7 · i «non trovato» lasciano una riga di log con la sede', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))

  it('chiusure DELETE, turni PATCH e DELETE, variazioni DELETE', async () => {
    const ignoto = uuid(99)
    expect((await CHIUSURE_DEL(invia(`chiusure?id=${ignoto}&scuola_id=${SEDE_A}`, 'DELETE'))).status).toBe(404)
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id: ignoto, al: DOMANI, scuola_id: SEDE_A }))).status).toBe(404)
    expect((await TURNI_DEL(invia(`turni?id=${ignoto}&scuola_id=${SEDE_A}`, 'DELETE'))).status).toBe(404)
    expect((await VARIAZIONI_DEL(invia(`variazioni?id=${ignoto}&scuola_id=${SEDE_A}`, 'DELETE'))).status).toBe(404)
    for (const op of ['chiusure:DELETE', 'turni:PATCH', 'turni:DELETE', 'variazioni:DELETE']) {
      const riga = h.log.find((l) => l.campi.operazione === `admin/timbrature/${op}` && String(l.campi.esito).startsWith('rifiutato-non-trovat'))
      expect(riga?.campi.scuola_id, op).toBe(SEDE_A)
    }
  })
})

describe('9 · l’esportazione dice chi ha esportato', () => {
  it('la riga «esportato» porta l’uuid di chi ha scaricato e il mese', async () => {
    const res = await ESPORTA(invia('esporta?mese=2026-11', 'GET'))
    expect(res.status).toBe(200)
    const riga = h.log.find((l) => l.campi.esito === 'esportato')
    expect(riga?.campi).toMatchObject({ scuola_id: SEDE_A, utente_id: RESPONSABILE, mese: '2026-11' })
  })
})
