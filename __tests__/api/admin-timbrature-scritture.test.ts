// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'
import {
  ADESSO,
  ANNA,
  BRUNO,
  CARLA_ALTRA_SEDE,
  DOMANI,
  IERI,
  OGGI,
  RESPONSABILE,
  SEGRETERIA,
  SEGRETERIA_ALTRA_SEDE,
  dbTimbrature,
  timbratura,
} from '../fixtures/timbrature-admin'

/**
 * Le scritture della segreteria: decisione, variazioni, manuale, turni, chiusure. Il finto client filtra e scrive
 * davvero; i rifiuti del database (trigger e vincoli) si provano con l'errore iniettato.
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

import { POST as DECISIONE } from '@/app/api/admin/timbrature/decisione/route'
import { GET as GIORNO } from '@/app/api/admin/timbrature/giorno/route'
import { POST as MANUALE } from '@/app/api/admin/timbrature/manuale/route'
import { DELETE as CHIUSURE_DEL, GET as CHIUSURE_GET, POST as CHIUSURE_POST } from '@/app/api/admin/timbrature/chiusure/route'
import { GET as TURNI_GET, PATCH as TURNI_PATCH, POST as TURNI_POST } from '@/app/api/admin/timbrature/turni/route'
import { DELETE as VARIAZIONI_DEL, POST as VARIAZIONI_POST } from '@/app/api/admin/timbrature/variazioni/route'

const BASE = 'https://app.kidville.it/api/admin/timbrature/'
const come = (id: string, role: string, scuola = SEDE_A) => { h.utente = { id, role, scuola_id: scuola } }
const invia = (percorso: string, metodo: string, corpo?: unknown) =>
  new NextRequest(`${BASE}${percorso}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
// Gli id che il finto inventa non sono uuid (il database vero li dà uuid): si sostituisce con uno valido, come farebbe Postgres.
let contatore = 0
const idDi = async (res: Response, tabella: string) => {
  expect(res.status).toBe(201)
  const riga = h.db[tabella][h.db[tabella].length - 1]
  contatore += 1
  riga.id = `80000000-0000-4000-8000-${String(contatore).padStart(12, '0')}`
  return riga.id as string
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(SEGRETERIA, 'segreteria')
})
afterEach(() => vi.useRealTimers())

describe('un insegnante è 403 ovunque, e niente si scrive', () => {
  it('tutte le route', async () => {
    come(ANNA, 'educator')
    const risposte = await Promise.all([
      GIORNO(invia('giorno', 'GET')),
      DECISIONE(invia('decisione', 'POST', { utente_id: ANNA, giorno: OGGI, esito: 'comunicato' })),
      VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: OGGI, al: OGGI })),
      MANUALE(invia('manuale', 'POST', { utente_id: ANNA, giorno: OGGI, ora: '08:00', verso: 'entrata', motivo: 'dimenticata' })),
      TURNI_GET(invia('turni', 'GET')),
      TURNI_POST(invia('turni', 'POST', { utente_id: ANNA, giorno_settimana: 1, dal: OGGI })),
      CHIUSURE_GET(invia('chiusure', 'GET')),
      CHIUSURE_POST(invia('chiusure', 'POST', { dal: OGGI, al: OGGI })),
    ])
    expect(risposte.map((r) => r.status)).toEqual(Array(8).fill(403))
    expect(h.db.ritardi_decisioni).toHaveLength(0)
    expect(h.db.variazioni_personale).toHaveLength(0)
    expect(h.db.timbrature_personale).toHaveLength(0)
    expect(h.db.timbrature_chiusure).toHaveLength(0)
  })
})

describe('giorno', () => {
  it('chi ha un turno, una timbratura o una variazione; nomi a chi ha diritto, mai nei log', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    h.db.variazioni_personale.push({ id: '50000000-0000-4000-8000-000000000001', utente_id: BRUNO, tipo: 'assenza', dal: OGGI, al: OGGI, ora: null, annullata_il: null })
    const res = await GIORNO(invia('giorno', 'GET'))
    expect(res.status).toBe(200)
    const c = await res.json()
    expect(c).toMatchObject({ attiva: true, inProva: false, chiusura: null, schermo: { abbinato: true } })
    expect(JSON.stringify(c)).not.toContain('SEGRETO-DELLO-SCHERMO')
    const anna = c.persone.find((p: { utenteId: string }) => p.utenteId === ANNA)
    expect(anna).toMatchObject({ nome: 'Anna', cognome: 'Rossi', stato: 'ritardo_da_decidere', minutiRitardo: 25, oraAttesa: '08:00' })
    expect(anna.timbrature[0]).toMatchObject({ verso: 'entrata', metodo: 'qr', sedeNome: 'Kidville Alfa' })
    expect(c.persone.find((p: { utenteId: string }) => p.utenteId === BRUNO).stato).toBe('assente')
    expect(c.daDecidere).toBe(1)
    expect(JSON.stringify(h.log)).not.toMatch(/Rossi|Anna/)
  })

  it('un riposo senza niente non compare', async () => {
    const c = await (await GIORNO(invia('giorno?giorno=2026-11-14', 'GET'))).json() // sabato
    expect(c.persone).toEqual([])
  })

  it('la segreteria di un altra sede è 403', async () => {
    come(SEGRETERIA_ALTRA_SEDE, 'segreteria', SEDE_B)
    expect((await GIORNO(invia(`giorno?scuola_id=${SEDE_A}`, 'GET'))).status).toBe(403)
  })
})

describe('decisione', () => {
  const corpo = { utente_id: ANNA, giorno: OGGI, esito: 'non_comunicato' }
  it('su una giornata in ritardo: 201, firmata da chi la fa, e il giorno si ricalcola', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    const res = await DECISIONE(invia('decisione', 'POST', corpo))
    expect(res.status).toBe(201)
    expect(h.db.ritardi_decisioni[0]).toMatchObject({ utente_id: ANNA, scuola_id: SEDE_A, giorno: OGGI, esito: 'non_comunicato', decisa_da: SEGRETERIA })
    // La riga appena scritta non ha ancora `decisa_il` (lo mette il database): il finto lo aggiunge a mano.
    h.db.ritardi_decisioni[0].decisa_il = '2026-11-10T10:30:00.000Z'
    const c = await (await GIORNO(invia('giorno', 'GET'))).json()
    expect(c.persone.find((p: { utenteId: string }) => p.utenteId === ANNA)).toMatchObject({
      stato: 'ritardo_non_comunicato',
      decisione: { esito: 'non_comunicato', decisaDaNome: 'Fabia Gialli' },
    })
  })

  it('una giornata puntuale: 409 GIORNATA_NON_IN_RITARDO', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:05:00.000Z'))
    const res = await DECISIONE(invia('decisione', 'POST', corpo))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('GIORNATA_NON_IN_RITARDO')
    expect(h.db.ritardi_decisioni).toHaveLength(0)
  })

  it('chi non ha timbrato non è in ritardo: 409', async () => {
    expect((await DECISIONE(invia('decisione', 'POST', corpo))).status).toBe(409)
  })

  it('una persona di un altra sede: 403', async () => {
    const res = await DECISIONE(invia('decisione', 'POST', { ...corpo, utente_id: CARLA_ALTRA_SEDE }))
    expect(res.status).toBe(403)
    expect(h.db.ritardi_decisioni).toHaveLength(0)
  })

  it('la segreteria di un altra sede: 403', async () => {
    come(SEGRETERIA_ALTRA_SEDE, 'segreteria', SEDE_B)
    expect((await DECISIONE(invia('decisione', 'POST', { ...corpo, scuola_id: SEDE_A }))).status).toBe(403)
  })
})

describe('variazioni', () => {
  const concordata = { utente_id: ANNA, tipo: 'entrata_concordata', dal: DOMANI, al: DOMANI, ora: '09:00' }

  it('entrata concordata di domani: 201; una seconda lo stesso giorno: 409 VARIAZIONE_GIA_PRESENTE', async () => {
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', concordata))).status).toBe(201)
    expect(h.db.variazioni_personale[0]).toMatchObject({ utente_id: ANNA, scuola_id: SEDE_A, ora: '09:00', registrata_da: SEGRETERIA })
    const doppia = await VARIAZIONI_POST(invia('variazioni', 'POST', { ...concordata, ora: '09:30' }))
    expect(doppia.status).toBe(409)
    expect((await doppia.json()).codice).toBe('VARIAZIONE_GIA_PRESENTE')
    expect(h.db.variazioni_personale).toHaveLength(1)
  })

  it('entrata concordata e assenza insieme: 409, in tutti e due gli ordini', async () => {
    await VARIAZIONI_POST(invia('variazioni', 'POST', concordata))
    const assenza = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: DOMANI, al: DOMANI }))
    expect(assenza.status).toBe(409)
    h.db.variazioni_personale = []
    await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: DOMANI, al: DOMANI }))
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', concordata))).status).toBe(409)
  })

  it('una entrata concordata annullata non blocca la nuova', async () => {
    const id = await idDi(await VARIAZIONI_POST(invia('variazioni', 'POST', concordata)), 'variazioni_personale')
    expect((await VARIAZIONI_DEL(invia(`variazioni?id=${id}`, 'DELETE'))).status).toBe(200)
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', { ...concordata, ora: '09:30' }))).status).toBe(201)
  })

  it('l entrata concordata sta da oggi in poi, dopo l inizio del turno, in un giorno solo', async () => {
    for (const v of [
      { ...concordata, dal: IERI, al: IERI },
      { ...concordata, ora: '08:00' }, // inizio del turno
      { ...concordata, ora: '07:30' },
      { ...concordata, dal: '2026-11-14', al: '2026-11-14' }, // sabato: nessun turno
      { ...concordata, al: '2026-11-12' },
    ]) {
      expect((await VARIAZIONI_POST(invia('variazioni', 'POST', v))).status).toBe(400)
    }
    expect(h.db.variazioni_personale).toHaveLength(0)
  })

  it('DELETE non toglie la riga: scrive annullata_il e chi l ha annullata', async () => {
    const id = await idDi(await VARIAZIONI_POST(invia('variazioni', 'POST', concordata)), 'variazioni_personale')
    expect((await VARIAZIONI_DEL(invia(`variazioni?id=${id}`, 'DELETE'))).status).toBe(200)
    expect(h.db.variazioni_personale).toHaveLength(1)
    expect(h.db.variazioni_personale[0]).toMatchObject({ annullata_da: SEGRETERIA })
    expect(typeof h.db.variazioni_personale[0].annullata_il).toBe('string')
    // Già annullata (da un'altra richiesta): 409, così la pagina rilegge l'elenco; il 404 è per un id che non c'è.
    expect((await VARIAZIONI_DEL(invia(`variazioni?id=${id}`, 'DELETE'))).status).toBe(409)
  })

  it('una variazione di un altra sede non si annulla', async () => {
    h.db.variazioni_personale.push({ id: '50000000-0000-4000-8000-0000000000aa', utente_id: CARLA_ALTRA_SEDE, scuola_id: SEDE_B, tipo: 'assenza', dal: OGGI, al: OGGI, ora: null, annullata_il: null })
    const res = await VARIAZIONI_DEL(invia('variazioni?id=50000000-0000-4000-8000-0000000000aa', 'DELETE'))
    expect(res.status).toBe(404)
    expect(h.db.variazioni_personale[0].annullata_il).toBeNull()
  })

  it('una persona di un altra sede: 403', async () => {
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', { ...concordata, utente_id: CARLA_ALTRA_SEDE }))).status).toBe(403)
  })
})

describe('manuale', () => {
  const nuova = { utente_id: ANNA, giorno: OGGI, ora: '08:05', verso: 'entrata', motivo: 'dimenticata' }

  it('registra: metodo manuale, chi l ha fatta e il motivo; l ora è di Roma', async () => {
    const res = await MANUALE(invia('manuale', 'POST', nuova))
    expect(res.status).toBe(201)
    expect(h.db.timbrature_personale[0]).toMatchObject({
      utente_id: ANNA,
      scuola_id: SEDE_A,
      verso: 'entrata',
      avvenuta_il: '2026-11-10T07:05:00.000Z',
      metodo: 'manuale',
      registrata_da: SEGRETERIA,
      motivo: 'dimenticata',
      annulla_id: null,
      solo_annulla: false,
    })
  })

  it('senza motivo: 400; con un motivo fuori elenco: 400', async () => {
    const senza: Record<string, unknown> = { ...nuova }
    delete senza.motivo
    expect((await MANUALE(invia('manuale', 'POST', senza))).status).toBe(400)
    expect((await MANUALE(invia('manuale', 'POST', { ...nuova, motivo: 'a caso' }))).status).toBe(400)
    expect(h.db.timbrature_personale).toHaveLength(0)
  })

  it('non nel futuro, non oltre 60 giorni fa', async () => {
    for (const [v, codice] of [
      [{ ora: '11:45' }, 'DATA_ORA_NON_AMMESSA'],
      [{ giorno: DOMANI }, 'DATA_ORA_NON_AMMESSA'],
      [{ giorno: '2026-09-10' }, 'DATA_TROPPO_INDIETRO'],
    ] as const) {
      const res = await MANUALE(invia('manuale', 'POST', { ...nuova, ...v }))
      expect(res.status).toBe(400)
      expect((await res.json()).codice).toBe(codice)
    }
    // Il sessantesimo giorno indietro è ancora ammesso.
    expect((await MANUALE(invia('manuale', 'POST', { ...nuova, giorno: '2026-09-11' }))).status).toBe(201)
  })

  it('una persona di un altra sede: 403', async () => {
    expect((await MANUALE(invia('manuale', 'POST', { ...nuova, utente_id: CARLA_ALTRA_SEDE }))).status).toBe(403)
    expect(h.db.timbrature_personale).toHaveLength(0)
  })

  it('correzione: riga nuova che indica la sostituita; una timbratura già sostituita non si corregge due volte', async () => {
    const errata = timbratura(ANNA, 'entrata', '2026-11-10T07:30:00.000Z')
    h.db.timbrature_personale.push(errata)
    const res = await MANUALE(invia('manuale', 'POST', { ...nuova, motivo: 'errore_di_timbratura', sostituisce_id: errata.id }))
    expect(res.status).toBe(201)
    expect(h.db.timbrature_personale).toHaveLength(2)
    expect(h.db.timbrature_personale[0]).toEqual(errata) // la riga originale non si tocca
    expect(h.db.timbrature_personale[1].annulla_id).toBe(errata.id)
    const seconda = await MANUALE(invia('manuale', 'POST', { ...nuova, ora: '08:10', motivo: 'errore_di_timbratura', sostituisce_id: errata.id }))
    expect(seconda.status).toBe(409)
    expect((await seconda.json()).codice).toBe('TIMBRATURA_GIA_SOSTITUITA')
    expect(h.db.timbrature_personale).toHaveLength(2)
  })

  it('una correzione di un altro giorno o di un altra persona non passa', async () => {
    const ieri = timbratura(ANNA, 'entrata', '2026-11-09T07:00:00.000Z')
    const diBruno = timbratura(BRUNO, 'entrata', '2026-11-10T07:00:00.000Z')
    h.db.timbrature_personale.push(ieri, diBruno)
    const altroGiorno = await MANUALE(invia('manuale', 'POST', { ...nuova, sostituisce_id: ieri.id }))
    expect(altroGiorno.status).toBe(400)
    expect((await altroGiorno.json()).codice).toBe('DATA_ORA_NON_AMMESSA')
    expect((await MANUALE(invia('manuale', 'POST', { ...nuova, sostituisce_id: diBruno.id }))).status).toBe(404)
    expect(h.db.timbrature_personale).toHaveLength(2)
  })

  it('annullo senza sostituzione di una timbratura di ieri: copia persona, sede, verso e ORA dell originale, e la giornata si ricalcola', async () => {
    const ieri = timbratura(ANNA, 'entrata', '2026-11-09T07:25:00.000Z', { scuola_id: SEDE_B })
    h.db.timbrature_personale.push(ieri)
    const prima = await (await GIORNO(invia(`giorno?giorno=${IERI}`, 'GET'))).json()
    expect(prima.persone.find((p: { utenteId: string }) => p.utenteId === ANNA).stato).toBe('ritardo_da_decidere')

    const res = await MANUALE(invia('manuale', 'POST', { sostituisce_id: ieri.id, solo_annulla: true, motivo: 'errore_di_timbratura' }))
    expect(res.status).toBe(201)
    expect(h.db.timbrature_personale[1]).toMatchObject({
      utente_id: ANNA,
      scuola_id: SEDE_B,
      verso: 'entrata',
      avvenuta_il: '2026-11-09T07:25:00.000Z',
      annulla_id: ieri.id,
      solo_annulla: true,
      metodo: 'manuale',
      registrata_da: SEGRETERIA,
    })
    const dopo = await (await GIORNO(invia(`giorno?giorno=${IERI}`, 'GET'))).json()
    expect(dopo.persone.find((p: { utenteId: string }) => p.utenteId === ANNA)).toMatchObject({ stato: 'non_timbrato', timbrature: [] })
  })

  it('una riga di annullo non si annulla a sua volta: 409 con lo stesso codice', async () => {
    const o = timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z')
    const annullo = timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z', { annulla_id: o.id, solo_annulla: true, metodo: 'manuale', registrata_da: SEGRETERIA, motivo: 'dimenticata' })
    h.db.timbrature_personale.push(o, annullo)
    for (const corpo of [
      { sostituisce_id: annullo.id, solo_annulla: true, motivo: 'dimenticata' },
      { ...nuova, sostituisce_id: annullo.id },
    ]) {
      const res = await MANUALE(invia('manuale', 'POST', corpo))
      expect(res.status).toBe(409)
      expect((await res.json()).codice).toBe('TIMBRATURA_GIA_SOSTITUITA')
    }
    expect(h.db.timbrature_personale).toHaveLength(2)
  })

  it('annullo di una timbratura già corretta: 409, e non nasce nessuna riga', async () => {
    const o = timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z')
    const correzione = timbratura(ANNA, 'entrata', '2026-11-10T07:05:00.000Z', { annulla_id: o.id, metodo: 'manuale', registrata_da: SEGRETERIA, motivo: 'dimenticata' })
    h.db.timbrature_personale.push(o, correzione)
    const res = await MANUALE(invia('manuale', 'POST', { sostituisce_id: o.id, solo_annulla: true, motivo: 'dimenticata' }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURA_GIA_SOSTITUITA')
    expect(h.db.timbrature_personale).toHaveLength(2)
  })

  it('annullo di una persona di un altra sede: 403', async () => {
    const altrui = timbratura(CARLA_ALTRA_SEDE, 'entrata', '2026-11-10T07:25:00.000Z', { scuola_id: SEDE_B })
    h.db.timbrature_personale.push(altrui)
    const res = await MANUALE(invia('manuale', 'POST', { sostituisce_id: altrui.id, solo_annulla: true, motivo: 'dimenticata' }))
    expect(res.status).toBe(403)
  })

  describe('i rifiuti del database diventano risposte 4xx con un codice, mai 500', () => {
    const casi: Array<[string, { code: string; message: string }, number, string]> = [
      ['CORREZIONE_ALTRO_GIORNO (23000)', { code: '23000', message: 'CORREZIONE_ALTRO_GIORNO: una correzione riguarda lo stesso giorno' }, 400, 'DATA_ORA_NON_AMMESSA'],
      ['ora nel futuro (23514)', { code: '23514', message: 'violates check constraint timbrature_personale_ora_non_futura_chk' }, 400, 'DATA_ORA_NON_AMMESSA'],
      ['riga di un altra persona (23503)', { code: '23503', message: 'violates foreign key timbrature_personale_annulla_fk' }, 403, 'INSEGNANTE_NON_DELLA_SEDE'],
      ['già corretta, anche con due clic insieme (23505)', { code: '23505', message: 'duplicate key value violates unique constraint timbrature_personale_annulla_key' }, 409, 'TIMBRATURA_GIA_SOSTITUITA'],
    ]
    for (const [nome, errore, stato, codice] of casi) {
      it(nome, async () => {
        h.errori['timbrature_personale:insert'] = errore
        const res = await MANUALE(invia('manuale', 'POST', nuova))
        expect(res.status).toBe(stato)
        expect((await res.json()).codice).toBe(codice)
        expect(h.log.some((l) => l.livello === 'error')).toBe(false)
      })
    }

    it('un guasto vero resta 500 e si logga', async () => {
      h.errori['timbrature_personale:insert'] = { code: '08006', message: 'connessione persa' }
      const res = await MANUALE(invia('manuale', 'POST', nuova))
      expect(res.status).toBe(500)
      expect(h.log.some((l) => l.livello === 'error')).toBe(true)
    })
  })

  it('ogni scrittura lascia una riga di log con uuid e numeri', async () => {
    await MANUALE(invia('manuale', 'POST', nuova))
    expect(h.log.find((l) => l.campi.esito === 'registrata')?.campi).toMatchObject({ scuola_id: SEDE_A, n: 1 })
  })
})

describe('turni', () => {
  const turno = { utente_id: ANNA, giorno_settimana: 3, inizio: '09:00', fine: '17:00', dal: DOMANI }

  it('POST: eccezione per persona, firmata; GET la elenca con il nome', async () => {
    expect((await TURNI_POST(invia('turni', 'POST', turno))).status).toBe(201)
    expect(h.db.turni_personale[0]).toMatchObject({ utente_id: ANNA, scuola_id: SEDE_A, inizio: '09:00:00', fine: '17:00:00', al: null, creato_da: SEGRETERIA })
    const c = await (await TURNI_GET(invia('turni', 'GET'))).json()
    expect(c.turni[0]).toMatchObject({ cognome: 'Rossi', giornoSettimana: 3, inizio: '09:00', fine: '17:00' })
  })

  it('GET: persone = tutte le insegnanti attuali della sede, anche a sede spenta e senza eccezioni', async () => {
    h.db.timbrature_regole[0].attiva = false
    const c = await (await TURNI_GET(invia('turni', 'GET'))).json()
    expect(c.turni).toEqual([])
    const ids = c.persone.map((p: { utenteId: string }) => p.utenteId)
    expect(ids).toContain(ANNA)
    expect(ids).toContain(BRUNO)
    expect(ids).not.toContain(CARLA_ALTRA_SEDE)
    expect(c.persone[0]).toEqual({ utenteId: expect.any(String), nome: expect.any(String), cognome: expect.any(String) })
  })

  it('senza orario = non lavora; inizio senza fine o fine prima dell inizio: 400', async () => {
    expect((await TURNI_POST(invia('turni', 'POST', { utente_id: ANNA, giorno_settimana: 5, dal: DOMANI }))).status).toBe(201)
    expect((await TURNI_POST(invia('turni', 'POST', { ...turno, fine: undefined }))).status).toBe(400)
    expect((await TURNI_POST(invia('turni', 'POST', { ...turno, fine: '08:00' }))).status).toBe(400)
  })

  it('il passato non si riscrive; una persona di un altra sede: 403', async () => {
    const res = await TURNI_POST(invia('turni', 'POST', { ...turno, dal: IERI }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_NON_MODIFICABILE')
    expect((await TURNI_POST(invia('turni', 'POST', { ...turno, utente_id: CARLA_ALTRA_SEDE }))).status).toBe(403)
    expect(h.db.turni_personale).toHaveLength(0)
  })

  it('PATCH chiude un eccezione; non nel passato e mai allungandola', async () => {
    const id = await idDi(await TURNI_POST(invia('turni', 'POST', { ...turno, al: '2026-12-31' })), 'turni_personale')
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id, al: '2026-11-01' }))).status).toBe(400)
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id, al: '2027-01-31' }))).status).toBe(400)
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id, al: '2026-11-30' }))).status).toBe(200)
    expect(h.db.turni_personale[0].al).toBe('2026-11-30')
  })

  it('PATCH di un turno di un altra sede: 404', async () => {
    h.db.turni_personale.push({ id: '60000000-0000-4000-8000-000000000001', utente_id: CARLA_ALTRA_SEDE, scuola_id: SEDE_B, giorno_settimana: 1, inizio: null, fine: null, dal: DOMANI, al: null })
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id: '60000000-0000-4000-8000-000000000001', al: '2026-12-01' }))).status).toBe(404)
  })
})

describe('chiusure', () => {
  it('POST, GET e DELETE; un giorno di chiusura si vede nella giornata', async () => {
    const res = await CHIUSURE_POST(invia('chiusure', 'POST', { dal: OGGI, al: OGGI }))
    expect(res.status).toBe(201)
    const id = await idDi(res, 'timbrature_chiusure')
    expect(h.db.timbrature_chiusure[0]).toMatchObject({ scuola_id: SEDE_A, creata_da: SEGRETERIA })
    expect((await (await CHIUSURE_GET(invia('chiusure', 'GET'))).json()).chiusure).toHaveLength(1)
    const giorno = await (await GIORNO(invia('giorno', 'GET'))).json()
    expect(giorno.chiusura).toEqual({ dal: OGGI, al: OGGI })
    expect(giorno.persone).toEqual([])
    expect((await CHIUSURE_DEL(invia(`chiusure?id=${id}`, 'DELETE'))).status).toBe(200)
    // Non si cancella: si annulla, e da quel momento la giornata torna a contare.
    expect(h.db.timbrature_chiusure).toHaveLength(1)
    expect(h.db.timbrature_chiusure[0].annullata_il).toBeTruthy()
    expect((await (await GIORNO(invia('giorno', 'GET'))).json()).chiusura).toBeNull()
  })

  it('la fine prima dell inizio: 400; una chiusura di un altra sede non si toglie', async () => {
    expect((await CHIUSURE_POST(invia('chiusure', 'POST', { dal: OGGI, al: IERI }))).status).toBe(400)
    h.db.timbrature_chiusure.push({ id: '70000000-0000-4000-8000-000000000001', scuola_id: SEDE_B, dal: OGGI, al: OGGI })
    expect((await CHIUSURE_DEL(invia('chiusure?id=70000000-0000-4000-8000-000000000001', 'DELETE'))).status).toBe(404)
    expect(h.db.timbrature_chiusure).toHaveLength(1)
  })

  it('la direzione scrive come la segreteria', async () => {
    come(RESPONSABILE, 'admin')
    expect((await CHIUSURE_POST(invia('chiusure', 'POST', { dal: OGGI, al: OGGI }))).status).toBe(201)
  })
})
