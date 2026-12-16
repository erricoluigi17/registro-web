// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'
import {
  ADESSO,
  ALTRA_DIREZIONE,
  ANNA,
  BRUNO,
  DOMANI,
  IERI,
  OGGI,
  RESPONSABILE,
  SEGRETERIA,
  dbTimbrature,
  timbratura,
} from '../fixtures/timbrature-admin'

/**
 * «Correzioni 1» del controllo: il passato non si cambia senza traccia. Ogni test è nato rosso. Il finto client filtra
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

import { POST as DECISIONE } from '@/app/api/admin/timbrature/decisione/route'
import { GET as ESPORTA } from '@/app/api/admin/timbrature/esporta/route'
import { GET as GIORNO } from '@/app/api/admin/timbrature/giorno/route'
import { POST as MANUALE } from '@/app/api/admin/timbrature/manuale/route'
import { GET as MESE } from '@/app/api/admin/timbrature/mese/route'
import { GET as REGOLE_GET, PUT as REGOLE_PUT } from '@/app/api/admin/timbrature/regole/route'
import { DELETE as CHIUSURE_DEL, GET as CHIUSURE_GET, POST as CHIUSURE_POST } from '@/app/api/admin/timbrature/chiusure/route'
import { DELETE as TURNI_DEL, PATCH as TURNI_PATCH, POST as TURNI_POST } from '@/app/api/admin/timbrature/turni/route'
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
const utente = (id: string) => h.db.utenti.find((u) => u.id === id) as Record<string, unknown>
const giorniFa = (n: number) => new Date(ADESSO.getTime() - n * 86_400_000).toISOString().slice(0, 10)
let contatore = 0
const conUuid = (riga: Record<string, unknown>) => {
  contatore += 1
  riga.id = `81000000-0000-4000-8000-${String(contatore).padStart(12, '0')}`
  return riga.id as string
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(RESPONSABILE, 'admin')
})
afterEach(() => vi.useRealTimers())

describe('1 · responsabile vacante', () => {
  it('archiviato: GET risponde null, mese è 403 RESPONSABILE_NON_NOMINATO, la direzione ne nomina un altro (log prima/dopo)', async () => {
    utente(RESPONSABILE).archiviato_il = '2026-11-01T00:00:00.000Z'
    come(ALTRA_DIREZIONE, 'coordinator')
    const c = await (await REGOLE_GET(invia('regole', 'GET'))).json()
    expect(c.regole.responsabileId).toBeNull()
    expect(c.responsabile).toBeNull()
    expect(c.sonoResponsabile).toBe(false)

    const mese = await MESE(invia('mese?mese=2026-11', 'GET'))
    expect(mese.status).toBe(403)
    expect((await mese.json()).codice).toBe('RESPONSABILE_NON_NOMINATO')

    const res = await REGOLE_PUT(put({ responsabile_id: ALTRA_DIREZIONE }))
    expect(res.status).toBe(200)
    expect(regole().responsabile_id).toBe(ALTRA_DIREZIONE)
    expect(h.log.find((l) => l.campi.esito === 'responsabile-cambiato')?.campi).toMatchObject({
      scuola_id: SEDE_A,
      responsabile_prima: RESPONSABILE,
      responsabile_dopo: ALTRA_DIREZIONE,
    })
  })

  it('con un ruolo cambiato (non più direzione) il responsabile è vacante anche per esporta', async () => {
    utente(RESPONSABILE).ruolo = 'educator'
    const res = await ESPORTA(invia('esporta?mese=2026-11', 'GET'))
    expect(res.status).toBe(403)
    expect((await res.json()).codice).toBe('RESPONSABILE_NON_NOMINATO')
  })

  it('utenti_scuole conta solo per l’admin: un coordinator con sede aggiuntiva non può essere nominato', async () => {
    utente(ALTRA_DIREZIONE).scuola_id = SEDE_B
    h.db.utenti_scuole.push({ utente_id: ALTRA_DIREZIONE, scuola_id: SEDE_A })
    const no = await REGOLE_PUT(put({ responsabile_id: ALTRA_DIREZIONE }))
    expect(no.status).toBe(403)
    expect((await no.json()).codice).toBe('RESPONSABILE_NON_DELLA_DIREZIONE')
    utente(ALTRA_DIREZIONE).ruolo = 'admin'
    expect((await REGOLE_PUT(put({ responsabile_id: ALTRA_DIREZIONE }))).status).toBe(200)
  })
})

describe('2-4 · spegnere e riaccendere', () => {
  it('spegnere scrive spenta_dal = oggi, e attiva_dal resta', async () => {
    expect((await REGOLE_PUT(put({ attiva: false }))).status).toBe(200)
    expect(regole()).toMatchObject({ attiva: false, spenta_dal: OGGI, attiva_dal: '2026-10-01' })
  })

  it('un secondo spegnimento non sovrascrive spenta_dal', async () => {
    Object.assign(regole(), { attiva: false, spenta_dal: '2026-11-05' })
    expect((await REGOLE_PUT(put({ attiva: false }))).status).toBe(200)
    expect(regole().spenta_dal).toBe('2026-11-05')
  })

  it('riaccendere svuota spenta_dal, non riscrive attiva_dal e chiude i giorni della pausa (firmata)', async () => {
    Object.assign(regole(), { attiva: false, spenta_dal: '2026-11-05' })
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(regole()).toMatchObject({ attiva: true, spenta_dal: null, attiva_dal: '2026-10-01' })
    expect(h.db.timbrature_chiusure).toHaveLength(1)
    expect(h.db.timbrature_chiusure[0]).toMatchObject({ scuola_id: SEDE_A, dal: '2026-11-06', al: IERI, creata_da: RESPONSABILE })
  })

  it('riaccesa lo stesso giorno: nessuna chiusura (e spenta_dal si svuota)', async () => {
    Object.assign(regole(), { attiva: false, spenta_dal: OGGI })
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure).toHaveLength(0)
    expect(regole().spenta_dal).toBeNull()
  })

  it('riaccesa il giorno dopo: nessuna chiusura (dal sarebbe dopo al)', async () => {
    Object.assign(regole(), { attiva: false, spenta_dal: IERI })
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure).toHaveLength(0)
    expect(regole().spenta_dal).toBeNull()
  })

  it('con un solo giorno intero di pausa la chiusura è di quel giorno', async () => {
    Object.assign(regole(), { attiva: false, spenta_dal: '2026-11-08' })
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(h.db.timbrature_chiusure[0]).toMatchObject({ dal: IERI, al: IERI })
  })

  it('la prima accensione scrive attiva_dal = oggi e non crea chiusure', async () => {
    Object.assign(regole(), { attiva: false, attiva_dal: null, spenta_dal: null })
    expect((await REGOLE_PUT(put({ attiva: true }))).status).toBe(200)
    expect(regole()).toMatchObject({ attiva: true, attiva_dal: OGGI, spenta_dal: null })
    expect(h.db.timbrature_chiusure).toHaveLength(0)
  })

  it('a sede spenta il quadro del mese arriva fino a spenta_dal incluso', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    Object.assign(regole(), { attiva: false, spenta_dal: OGGI })
    const c = await (await MESE(invia('mese?mese=2026-11', 'GET'))).json()
    expect(c.persone.find((p: { utenteId: string }) => p.utenteId === ANNA).giornate.map((g: { giorno: string }) => g.giorno)).toContain(OGGI)
    regole().spenta_dal = IERI
    const d = await (await MESE(invia('mese?mese=2026-11', 'GET'))).json()
    expect(JSON.stringify(d.persone)).not.toContain(OGGI)
  })

  it('a sede spenta le decisioni restano possibili fino a spenta_dal, non oltre', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z', { registrata_il: '2026-11-10T07:25:00.000Z' }))
    Object.assign(regole(), { attiva: false, spenta_dal: OGGI })
    come(SEGRETERIA, 'segreteria')
    expect((await DECISIONE(invia('decisione', 'POST', { utente_id: ANNA, giorno: OGGI, esito: 'comunicato' }))).status).toBe(201)
    regole().spenta_dal = IERI
    const res = await DECISIONE(invia('decisione', 'POST', { utente_id: ANNA, giorno: OGGI, esito: 'comunicato' }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })

  it('a sede spenta la pagina del giorno mostra le persone fino a spenta_dal', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    Object.assign(regole(), { attiva: false, spenta_dal: OGGI })
    come(SEGRETERIA, 'segreteria')
    const c = await (await GIORNO(invia(`giorno?giorno=${OGGI}`, 'GET'))).json()
    expect(c.persone.length).toBeGreaterThan(0)
  })
})

describe('5 · prova_fino_al', () => {
  it('una prova già finita non si cambia (né una nuova data né null)', async () => {
    // Nella fixture la prova è finita il 31/10.
    for (const nuova of ['2026-12-31', null]) {
      const res = await REGOLE_PUT(put({ prova_fino_al: nuova }))
      expect(res.status).toBe(400)
      expect((await res.json()).codice).toBe('DATA_NON_MODIFICABILE')
    }
    expect(regole().prova_fino_al).toBe('2026-10-31')
  })

  it('una prova in corso: null va bene, una data da oggi in poi va bene, una data passata no', async () => {
    regole().prova_fino_al = '2026-11-20'
    expect((await REGOLE_PUT(put({ prova_fino_al: null }))).status).toBe(200)
    expect(regole().prova_fino_al).toBeNull()
    regole().prova_fino_al = '2026-11-20'
    expect((await REGOLE_PUT(put({ prova_fino_al: OGGI }))).status).toBe(200)
    regole().prova_fino_al = '2026-11-20'
    const res = await REGOLE_PUT(put({ prova_fino_al: IERI }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_NON_MODIFICABILE')
  })
})

describe('6 · orario di sede e turni: da domani', () => {
  const orario = (dal: string) => ({ dal, inizio: '09:00', fine: '17:00', giorni: [1, 2], tolleranza_min: 5 })

  it('l’orario di oggi non si cambia (a sede già accesa): 400 DATA_NON_MODIFICABILE', async () => {
    const res = await REGOLE_PUT(put({ orario: orario(OGGI) }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_NON_MODIFICABILE')
    expect((await REGOLE_PUT(put({ orario: orario(DOMANI) }))).status).toBe(200)
  })

  it('finché la sede non è mai stata accesa, l’orario può partire da oggi', async () => {
    Object.assign(regole(), { attiva: false, attiva_dal: null })
    expect((await REGOLE_PUT(put({ orario: orario(OGGI) }))).status).toBe(200)
  })

  it('riscrivere una riga futura aggiorna anche chi l’ha firmata e quando', async () => {
    h.db.timbrature_orari_sede.push({
      id: '30000000-0000-4000-8000-000000000009',
      scuola_id: SEDE_A,
      dal: '2026-11-20',
      inizio: '08:00:00',
      fine: '16:00:00',
      giorni: [1],
      tolleranza_min: 10,
      creato_da: ALTRA_DIREZIONE,
      creato_il: '2026-11-01T00:00:00.000Z',
    })
    expect((await REGOLE_PUT(put({ orario: orario('2026-11-20') }))).status).toBe(200)
    expect(h.db.timbrature_orari_sede.find((r) => r.dal === '2026-11-20')).toMatchObject({
      creato_da: RESPONSABILE,
      creato_il: ADESSO.toISOString(),
      inizio: '09:00:00',
    })
  })

  it('turni: dal da domani in poi; chiudere un’eccezione con al da oggi in poi', async () => {
    come(SEGRETERIA, 'segreteria')
    const turno = { utente_id: ANNA, giorno_settimana: 3, inizio: '09:00', fine: '17:00' }
    const oggi = await TURNI_POST(invia('turni', 'POST', { ...turno, dal: OGGI }))
    expect(oggi.status).toBe(400)
    expect((await oggi.json()).codice).toBe('DATA_NON_MODIFICABILE')
    const res = await TURNI_POST(invia('turni', 'POST', { ...turno, dal: DOMANI }))
    expect(res.status).toBe(201)
    const id = conUuid(h.db.turni_personale[0])
    const ieri = await TURNI_PATCH(invia('turni', 'PATCH', { id, al: IERI }))
    expect(ieri.status).toBe(400)
    expect((await ieri.json()).codice).toBe('INTERVALLO_NON_VALIDO') // la fine prima dell'inizio: un codice suo
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id, al: DOMANI }))).status).toBe(200)
    const allunga = await TURNI_PATCH(invia('turni', 'PATCH', { id, al: '2026-11-14' }))
    expect(allunga.status).toBe(400)
    expect((await allunga.json()).codice).toBe('DATA_NON_MODIFICABILE') // allungare non si può
  })

  it('turni: prima della prima accensione si può partire da oggi', async () => {
    Object.assign(regole(), { attiva: false, attiva_dal: null })
    come(SEGRETERIA, 'segreteria')
    const res = await TURNI_POST(invia('turni', 'POST', { utente_id: ANNA, giorno_settimana: 3, inizio: '09:00', fine: '17:00', dal: OGGI }))
    expect(res.status).toBe(201)
  })
})

describe('7 · chiusure: 60 giorni, e si annullano', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))

  it('POST nel passato al massimo 60 giorni indietro', async () => {
    const troppo = await CHIUSURE_POST(invia('chiusure', 'POST', { dal: giorniFa(61), al: giorniFa(61) }))
    expect(troppo.status).toBe(400)
    expect((await troppo.json()).codice).toBe('DATA_TROPPO_INDIETRO')
    expect((await CHIUSURE_POST(invia('chiusure', 'POST', { dal: giorniFa(60), al: giorniFa(60) }))).status).toBe(201)
  })

  it('DELETE non cancella: scrive annullata_da e annullata_il, e la lettura non la vede più', async () => {
    const res = await CHIUSURE_POST(invia('chiusure', 'POST', { dal: IERI, al: OGGI }))
    expect(res.status).toBe(201)
    const id = conUuid(h.db.timbrature_chiusure[0])
    const del = await CHIUSURE_DEL(invia(`chiusure?id=${id}`, 'DELETE'))
    expect(del.status).toBe(200)
    expect(h.db.timbrature_chiusure).toHaveLength(1)
    expect(h.db.timbrature_chiusure[0]).toMatchObject({ annullata_da: SEGRETERIA, annullata_il: ADESSO.toISOString() })
    expect((await (await CHIUSURE_GET(invia('chiusure', 'GET'))).json()).chiusure).toEqual([])
    expect((await CHIUSURE_DEL(invia(`chiusure?id=${id}`, 'DELETE'))).status).toBe(404)
    const riga = h.log.find((l) => l.campi.esito === 'chiusura-annullata')?.campi
    expect(riga).toMatchObject({ scuola_id: SEDE_A, id, dal: IERI, al: OGGI })
  })

  it('una chiusura più vecchia di 60 giorni non si annulla', async () => {
    h.db.timbrature_chiusure.push({ id: '82000000-0000-4000-8000-000000000001', scuola_id: SEDE_A, dal: giorniFa(90), al: giorniFa(89), annullata_da: null, annullata_il: null })
    const res = await CHIUSURE_DEL(invia('chiusure?id=82000000-0000-4000-8000-000000000001', 'DELETE'))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_TROPPO_INDIETRO')
    expect(h.db.timbrature_chiusure[0].annullata_il).toBeNull()
  })

  it('una chiusura annullata non toglie il turno nella pagina del giorno', async () => {
    h.db.timbrature_chiusure.push({ id: '82000000-0000-4000-8000-000000000002', scuola_id: SEDE_A, dal: OGGI, al: OGGI, annullata_da: SEGRETERIA, annullata_il: '2026-11-10T09:00:00.000Z' })
    const c = await (await GIORNO(invia(`giorno?giorno=${OGGI}`, 'GET'))).json()
    expect(c.chiusura).toBeNull()
    expect(c.persone.length).toBeGreaterThan(0)
  })
})

describe('8 · timbratura a mano: la sequenza del giorno', () => {
  beforeEach(() => {
    come(SEGRETERIA, 'segreteria')
    h.db.timbrature_personale.push(
      timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'), // 08:25 Roma
      timbratura(ANNA, 'uscita', '2026-11-10T07:45:00.000Z'), // 08:45 Roma
    )
  })
  const nuova = (verso: string, ora: string) => ({ utente_id: ANNA, giorno: OGGI, ora, verso, motivo: 'dimenticata' })

  it('una seconda uscita di fila: 409 TIMBRATURA_FUORI_SEQUENZA', async () => {
    const res = await MANUALE(invia('manuale', 'POST', nuova('uscita', '09:00')))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURA_FUORI_SEQUENZA')
    expect(h.db.timbrature_personale).toHaveLength(2)
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-fuori-sequenza' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('una seconda entrata in mezzo (entrata, entrata, uscita): 409', async () => {
    const res = await MANUALE(invia('manuale', 'POST', nuova('entrata', '08:30')))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURA_FUORI_SEQUENZA')
  })

  it('un rientro (entrata, uscita, entrata) è ammesso', async () => {
    expect((await MANUALE(invia('manuale', 'POST', nuova('entrata', '09:00')))).status).toBe(201)
  })

  it('annullare l’uscita lascia una sequenza valida: 201', async () => {
    const uscita = h.db.timbrature_personale[1]
    expect((await MANUALE(invia('manuale', 'POST', { sostituisce_id: uscita.id, solo_annulla: true, motivo: 'errore_di_timbratura' }))).status).toBe(201)
  })

  it('correggere l’uscita con un’entrata è rifiutato: una correzione non cambia il verso', async () => {
    const uscita = h.db.timbrature_personale[1]
    const res = await MANUALE(invia('manuale', 'POST', { ...nuova('entrata', '08:45'), sostituisce_id: uscita.id }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('VERSO_NON_MODIFICABILE')
    expect(h.db.timbrature_personale).toHaveLength(2)
  })
})

describe('9 · decisione e archiviazione', () => {
  it('una decisione su una giornata passata di un’insegnante poi archiviata vale; su un giorno dopo l’archiviazione no', async () => {
    come(SEGRETERIA, 'segreteria')
    utente(BRUNO).archiviato_il = '2026-11-10T09:00:00.000Z'
    h.db.timbrature_personale.push(timbratura(BRUNO, 'entrata', '2026-11-06T07:30:00.000Z')) // venerdì 08:30
    const ok = await DECISIONE(invia('decisione', 'POST', { utente_id: BRUNO, giorno: '2026-11-06', esito: 'non_comunicato' }))
    expect(ok.status).toBe(201)
    const no = await DECISIONE(invia('decisione', 'POST', { utente_id: BRUNO, giorno: '2026-11-12', esito: 'non_comunicato' }))
    expect(no.status).toBe(403)
    expect((await no.json()).codice).toBe('INSEGNANTE_NON_DELLA_SEDE')
  })
})

describe('10 · una correzione prende la sede dell’originale', () => {
  it('l’entrata fatta in un’altra sede resta di quella sede', async () => {
    come(SEGRETERIA, 'segreteria')
    const originale = timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z', { scuola_id: SEDE_B })
    h.db.timbrature_personale.push(originale)
    const res = await MANUALE(invia('manuale', 'POST', { utente_id: ANNA, giorno: OGGI, ora: '08:20', verso: 'entrata', motivo: 'errore_di_timbratura', sostituisce_id: originale.id }))
    expect(res.status).toBe(201)
    expect(h.db.timbrature_personale[1]).toMatchObject({ scuola_id: SEDE_B, annulla_id: originale.id })
  })
})

describe('11 · entrata concordata per oggi, ma è già entrata', () => {
  it('409 ENTRATA_GIA_REGISTRATA', async () => {
    come(SEGRETERIA, 'segreteria')
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    const res = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'entrata_concordata', dal: OGGI, al: OGGI, ora: '09:00' }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('ENTRATA_GIA_REGISTRATA')
    expect(h.db.variazioni_personale).toHaveLength(0)
  })

  it('un’ora fuori dal turno ha il suo codice, non quello delle timbrature', async () => {
    come(SEGRETERIA, 'segreteria')
    const res = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'entrata_concordata', dal: DOMANI, al: DOMANI, ora: '07:00' }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('ORA_CONCORDATA_FUORI_TURNO')
  })

  it('una variazione nel passato: DATA_NON_MODIFICABILE e una riga di log col motivo', async () => {
    come(SEGRETERIA, 'segreteria')
    const res = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'entrata_concordata', dal: IERI, al: IERI, ora: '09:00' }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_NON_MODIFICABILE')
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-data-passata' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })
})

describe('12 · rifiuti del database', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))
  const corpo = { utente_id: ANNA, giorno: OGGI, ora: '08:00', verso: 'entrata', motivo: 'dimenticata' }

  it('23503 su una chiave diversa dalla correzione è un guasto (500) e si logga', async () => {
    h.errori['timbrature_personale:insert'] = { code: '23503', message: 'violates foreign key constraint timbrature_personale_scuola_id_fkey' }
    const res = await MANUALE(invia('manuale', 'POST', corpo))
    expect(res.status).toBe(500)
    expect(h.log.some((l) => l.evento === 'errore')).toBe(true)
  })

  it('23503 sulla chiave composta della correzione resta 403 INSEGNANTE_NON_DELLA_SEDE', async () => {
    h.errori['timbrature_personale:insert'] = { code: '23503', message: 'violates foreign key constraint timbrature_personale_annulla_fk' }
    const res = await MANUALE(invia('manuale', 'POST', corpo))
    expect(res.status).toBe(403)
    expect((await res.json()).codice).toBe('INSEGNANTE_NON_DELLA_SEDE')
  })

  it('23505 su una scrittura concorrente delle regole e dell’orario è 409 CONFLITTO_CONCORRENTE', async () => {
    come(RESPONSABILE, 'admin')
    h.errori['timbrature_orari_sede:insert'] = { code: '23505', message: 'duplicate key timbrature_orari_sede_scuola_id_dal_key' }
    const res = await REGOLE_PUT(put({ orario: { dal: '2026-11-25', inizio: '09:00', fine: '17:00', giorni: [1], tolleranza_min: 5 } }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('CONFLITTO_CONCORRENTE')
  })

  it('23505 sull’indice dell’entrata concordata è 409 VARIAZIONE_GIA_PRESENTE', async () => {
    h.errori['variazioni_personale:insert'] = { code: '23505', message: 'duplicate key variazioni_personale_entrata_concordata_unica' }
    const res = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'entrata_concordata', dal: DOMANI, al: DOMANI, ora: '09:00' }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('VARIAZIONE_GIA_PRESENTE')
  })
})

describe('13 · i rifiuti lasciano una riga di log', () => {
  it('un’ora nel futuro: rifiutato-data-ora, con la sede e la persona', async () => {
    come(SEGRETERIA, 'segreteria')
    const res = await MANUALE(invia('manuale', 'POST', { utente_id: ANNA, giorno: OGGI, ora: '23:00', verso: 'entrata', motivo: 'dimenticata' }))
    expect(res.status).toBe(400)
    expect(h.log.find((l) => l.campi.esito === 'rifiutato-data-ora')?.campi).toMatchObject({ scuola_id: SEDE_A, utente_id: ANNA })
  })

  it('oltre 60 giorni indietro: DATA_TROPPO_INDIETRO', async () => {
    come(SEGRETERIA, 'segreteria')
    const res = await MANUALE(invia('manuale', 'POST', { utente_id: ANNA, giorno: giorniFa(61), ora: '08:00', verso: 'entrata', motivo: 'dimenticata' }))
    expect(res.status).toBe(400)
    expect((await res.json()).codice).toBe('DATA_TROPPO_INDIETRO')
  })
})

describe('14 · le prove di accesso che mancavano', () => {
  it('un’insegnante su regole, PATCH turni, DELETE variazioni e DELETE chiusure: 403', async () => {
    come(ANNA, 'educator')
    const risposte = await Promise.all([
      REGOLE_GET(invia('regole', 'GET')),
      REGOLE_PUT(put({ qr_secondi: 15 })),
      TURNI_PATCH(invia('turni', 'PATCH', { id: '83000000-0000-4000-8000-000000000001', al: DOMANI })),
      VARIAZIONI_DEL(invia('variazioni?id=83000000-0000-4000-8000-000000000001', 'DELETE')),
      CHIUSURE_DEL(invia('chiusure?id=83000000-0000-4000-8000-000000000001', 'DELETE')),
    ])
    expect(risposte.map((r) => r.status)).toEqual([403, 403, 403, 403, 403])
    expect(regole().qr_secondi).toBe(10)
  })

  it('un genitore è 403 ovunque', async () => {
    come(ANNA, 'parent')
    const risposte = await Promise.all([
      REGOLE_GET(invia('regole', 'GET')),
      GIORNO(invia('giorno', 'GET')),
      MESE(invia('mese?mese=2026-11', 'GET')),
      ESPORTA(invia('esporta?mese=2026-11', 'GET')),
      CHIUSURE_POST(invia('chiusure', 'POST', { dal: OGGI, al: OGGI })),
    ])
    expect(risposte.map((r) => r.status)).toEqual([403, 403, 403, 403, 403])
  })

  it('un’insegnante con un corpo non valido è 403, mai 400', async () => {
    come(ANNA, 'educator')
    const risposte = await Promise.all([
      DECISIONE(invia('decisione', 'POST', {})),
      MANUALE(invia('manuale', 'POST', { cosa: 'a caso' })),
      VARIAZIONI_POST(invia('variazioni', 'POST', {})),
      TURNI_POST(invia('turni', 'POST', {})),
      CHIUSURE_POST(invia('chiusure', 'POST', {})),
      REGOLE_PUT(put({ qr_secondi: 1 })),
    ])
    expect(risposte.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403])
  })

  it('un utente con due sedi e nessuna sede indicata: 400, non una sede indovinata', async () => {
    come(RESPONSABILE, 'admin')
    h.db.utenti_scuole.push({ utente_id: RESPONSABILE, scuola_id: SEDE_B })
    const res = await GIORNO(invia('giorno', 'GET'))
    expect(res.status).toBe(400)
    const scrittura = await CHIUSURE_POST(invia('chiusure', 'POST', { dal: DOMANI, al: DOMANI }))
    expect(scrittura.status).toBe(400)
    expect(h.db.timbrature_chiusure).toHaveLength(0)
  })
})

describe('pagina della segreteria: contratti', () => {
  beforeEach(() => come(SEGRETERIA, 'segreteria'))

  it('GET giorno: chiusura è { dal, al } in un giorno di chiusura, null altrimenti, e le annullate non contano', async () => {
    h.db.timbrature_chiusure.push(
      { id: '84000000-0000-4000-8000-000000000001', scuola_id: SEDE_A, dal: '2026-11-09', al: '2026-11-11', annullata_da: null, annullata_il: null },
      { id: '84000000-0000-4000-8000-000000000002', scuola_id: SEDE_A, dal: '2026-11-12', al: '2026-11-12', annullata_da: SEGRETERIA, annullata_il: '2026-11-10T09:00:00.000Z' },
    )
    expect((await (await GIORNO(invia(`giorno?giorno=${OGGI}`, 'GET'))).json()).chiusura).toEqual({ dal: '2026-11-09', al: '2026-11-11' })
    expect((await (await GIORNO(invia('giorno?giorno=2026-11-12', 'GET'))).json()).chiusura).toBeNull()
    expect((await (await GIORNO(invia('giorno?giorno=2026-11-13', 'GET'))).json()).chiusura).toBeNull()
  })

  it('GET giorno: decisaDaNome è null quando il nome non si trova (mai una stringa vuota)', async () => {
    h.db.timbrature_personale.push(timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'))
    h.db.ritardi_decisioni.push({ id: 'd9', utente_id: ANNA, scuola_id: SEDE_A, giorno: OGGI, esito: 'comunicato', decisa_da: '99999999-0000-4000-8000-000000000009', decisa_il: '2026-11-10T09:00:00.000Z' })
    const anna = (await (await GIORNO(invia(`giorno?giorno=${OGGI}`, 'GET'))).json()).persone.find((p: { utenteId: string }) => p.utenteId === ANNA)
    expect(anna.decisione.decisaDaNome).toBeNull()
  })

  it('DELETE turni: un’eccezione non ancora iniziata si toglie davvero, con una riga di log', async () => {
    const res = await TURNI_POST(invia('turni', 'POST', { utente_id: ANNA, giorno_settimana: 3, inizio: '09:00', fine: '17:00', dal: DOMANI }))
    expect(res.status).toBe(201)
    const id = conUuid(h.db.turni_personale[0])
    const del = await TURNI_DEL(invia(`turni?id=${id}`, 'DELETE'))
    expect(del.status).toBe(200)
    expect(h.db.turni_personale).toHaveLength(0)
    expect(h.log.find((l) => l.campi.esito === 'turno-tolto')?.campi).toMatchObject({ scuola_id: SEDE_A, id, utente_id: ANNA, dal: DOMANI })
  })

  it('DELETE turni: un’eccezione già iniziata (dal oggi o prima) è 409 TURNO_GIA_INIZIATO e resta', async () => {
    for (const dal of [OGGI, IERI]) {
      h.db.turni_personale.length = 0
      h.db.turni_personale.push({ id: '85000000-0000-4000-8000-000000000001', utente_id: ANNA, scuola_id: SEDE_A, giorno_settimana: 3, inizio: '09:00:00', fine: '17:00:00', dal, al: null, creato_da: SEGRETERIA, creato_il: '2026-11-01T00:00:00.000Z' })
      const res = await TURNI_DEL(invia('turni?id=85000000-0000-4000-8000-000000000001', 'DELETE'))
      expect(res.status).toBe(409)
      expect((await res.json()).codice).toBe('TURNO_GIA_INIZIATO')
      expect(h.db.turni_personale).toHaveLength(1)
    }
  })

  it('DELETE turni: una riga di un’altra sede è 404; un’insegnante è 403', async () => {
    h.db.turni_personale.push({ id: '85000000-0000-4000-8000-000000000002', utente_id: ANNA, scuola_id: SEDE_B, giorno_settimana: 3, inizio: null, fine: null, dal: DOMANI, al: null })
    expect((await TURNI_DEL(invia('turni?id=85000000-0000-4000-8000-000000000002', 'DELETE'))).status).toBe(404)
    expect(h.db.turni_personale).toHaveLength(1)
    come(ANNA, 'educator')
    expect((await TURNI_DEL(invia('turni?id=85000000-0000-4000-8000-000000000002', 'DELETE'))).status).toBe(403)
  })

  it('chiudere un’eccezione (al = oggi): da domani torna l’orario di sede', async () => {
    h.db.turni_personale.push({ id: '85000000-0000-4000-8000-000000000003', utente_id: ANNA, scuola_id: SEDE_A, giorno_settimana: 3, inizio: null, fine: null, dal: IERI, al: null, creato_da: SEGRETERIA, creato_il: '2026-11-01T00:00:00.000Z' })
    expect((await TURNI_PATCH(invia('turni', 'PATCH', { id: '85000000-0000-4000-8000-000000000003', al: OGGI }))).status).toBe(200)
    expect(h.db.turni_personale[0].al).toBe(OGGI)
    // Mercoledì 11/11 (domani): l'eccezione non c'è più, vale l'orario di sede.
    const c = await (await GIORNO(invia(`giorno?giorno=${DOMANI}`, 'GET'))).json()
    expect(c.persone.find((p: { utenteId: string }) => p.utenteId === ANNA).turno).toMatchObject({ inizio: '08:00', fine: '16:00' })
  })

  it('due assenze sovrapposte per la stessa persona: 409 VARIAZIONE_GIA_PRESENTE', async () => {
    const prima = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: OGGI, al: '2026-11-12' }))
    expect(prima.status).toBe(201)
    const sovrapposta = await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: DOMANI, al: '2026-11-13' }))
    expect(sovrapposta.status).toBe(409)
    expect((await sovrapposta.json()).codice).toBe('VARIAZIONE_GIA_PRESENTE')
    // Una assenza dopo la fine della prima, o di un’altra persona, va bene.
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: ANNA, tipo: 'assenza', dal: '2026-11-13', al: '2026-11-13' }))).status).toBe(201)
    expect((await VARIAZIONI_POST(invia('variazioni', 'POST', { utente_id: BRUNO, tipo: 'assenza', dal: OGGI, al: OGGI }))).status).toBe(201)
  })
})
