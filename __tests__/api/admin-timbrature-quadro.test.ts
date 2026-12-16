// @vitest-environment node
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { DBFinto } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'
import {
  ADESSO,
  ALTRA_DIREZIONE,
  ANNA,
  RESPONSABILE,
  SEGRETERIA,
  SEGRETERIA_ALTRA_SEDE,
  dbTimbrature,
  timbratura,
} from '../fixtures/timbrature-admin'

/**
 * Le route del quadro: `mese`, `esporta`, `regole`. Si prova con un finto client che filtra davvero. Il gate
 * `requireStaff` è finto ma RISPETTA l'elenco dei ruoli che la route gli passa: se la route lo allargasse o lo
 * restringesse, il test lo vedrebbe.
 */
const h = vi.hoisted(() => ({
  utente: { id: '', role: 'admin', scuola_id: '' } as { id: string; role: string; scuola_id: string },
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
import { GET as MESE } from '@/app/api/admin/timbrature/mese/route'
import { GET as GIORNO } from '@/app/api/admin/timbrature/giorno/route'
import { GET as TURNI } from '@/app/api/admin/timbrature/turni/route'
import { GET as CHIUSURE } from '@/app/api/admin/timbrature/chiusure/route'
import { GET as REGOLE_GET, PUT as REGOLE_PUT } from '@/app/api/admin/timbrature/regole/route'

const come = (id: string, role: string, scuola = SEDE_A) => { h.utente = { id, role, scuola_id: scuola } }
const get = (percorso: string, query = '') =>
  new NextRequest(`https://app.kidville.it/api/admin/timbrature/${percorso}${query}`)
const put = (corpo: unknown) =>
  new NextRequest('https://app.kidville.it/api/admin/timbrature/regole', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(RESPONSABILE, 'admin')
  // Una giornata di prova a ottobre (ritardo di 30 minuti) e una vera a novembre (ritardo di 25 minuti).
  h.db.timbrature_personale.push(
    timbratura(ANNA, 'entrata', '2026-10-20T06:30:00.000Z'),
    timbratura(ANNA, 'entrata', '2026-11-10T07:25:00.000Z'),
    timbratura(ANNA, 'uscita', '2026-11-10T07:45:00.000Z'),
  )
})
afterEach(() => vi.useRealTimers())

describe('mese ed esporta: solo il responsabile', () => {
  for (const [nome, rotta] of [['mese', MESE], ['esporta', ESPORTA]] as const) {
    it(`${nome}: la segreteria è 403 SOLO_RESPONSABILE`, async () => {
      come(SEGRETERIA, 'segreteria')
      const res = await rotta(get(nome, '?mese=2026-11'))
      expect(res.status).toBe(403)
      expect((await res.json()).codice).toBe('SOLO_RESPONSABILE')
    })
    it(`${nome}: un altro account di direzione è 403 SOLO_RESPONSABILE`, async () => {
      come(ALTRA_DIREZIONE, 'coordinator')
      const res = await rotta(get(nome, '?mese=2026-11'))
      expect(res.status).toBe(403)
      expect((await res.json()).codice).toBe('SOLO_RESPONSABILE')
    })
    it(`${nome}: senza responsabile nominato è 403 per tutti, con un codice che la pagina spiega`, async () => {
      h.db.timbrature_regole[0].responsabile_id = null
      const res = await rotta(get(nome, '?mese=2026-11'))
      expect(res.status).toBe(403)
      expect((await res.json()).codice).toBe('RESPONSABILE_NON_NOMINATO')
    })
    it(`${nome}: la segreteria di un'altra sede è 403 e non legge niente`, async () => {
      come(SEGRETERIA_ALTRA_SEDE, 'segreteria', SEDE_B)
      const res = await rotta(get(nome, `?mese=2026-11&scuola_id=${SEDE_A}`))
      expect(res.status).toBe(403)
    })
    it(`${nome}: un'insegnante è 403`, async () => {
      come(ANNA, 'educator')
      expect((await rotta(get(nome, '?mese=2026-11'))).status).toBe(403)
    })
  }

  it('mese: il responsabile vede i totali; i giorni di prova si vedono ma restano fuori dai totali', async () => {
    const nov = await (await MESE(get('mese', '?mese=2026-11'))).json()
    const anna = nov.persone.find((p: { utenteId: string }) => p.utenteId === ANNA)
    expect(anna.riepilogo).toMatchObject({ giorniLavorati: 1, daDecidere: 1, ritardiNonComunicati: 0 })
    const ott = await (await MESE(get('mese', '?mese=2026-10'))).json()
    const annaOtt = ott.persone.find((p: { utenteId: string }) => p.utenteId === ANNA)
    const giornoProva = annaOtt.giornate.find((g: { giorno: string }) => g.giorno === '2026-10-20')
    expect(giornoProva).toMatchObject({ inProva: true, stato: 'ritardo_da_decidere', minutiRitardo: 30 })
    expect(annaOtt.riepilogo).toMatchObject({ giorniLavorati: 0, daDecidere: 0, nonTimbrate: 0 })
  })

  it('mese: solo i giorni fino a oggi, senza i riposi vuoti, e senza nomi nei log', async () => {
    const nov = await (await MESE(get('mese', '?mese=2026-11'))).json()
    const giorni = nov.persone.flatMap((p: { giornate: { giorno: string }[] }) => p.giornate.map((g) => g.giorno))
    expect(Math.max(...giorni.map((g: string) => Number(g.slice(8))))).toBeLessThanOrEqual(10)
    expect(giorni).not.toContain('2026-11-07') // sabato: nessun turno, nessuna timbratura
    expect(JSON.stringify(h.log)).not.toMatch(/Rossi|Anna|Verdi/)
    expect(h.log.some((l) => l.campi.esito === 'quadro-letto' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('mese: un mese futuro è vuoto, non un errore', async () => {
    const res = await MESE(get('mese', '?mese=2027-03'))
    expect(res.status).toBe(200)
    expect((await res.json()).persone).toEqual([])
  })

  it('mese: la tabella assente è funzione spenta (409), mai 500', async () => {
    h.errori.timbrature_regole = { code: '42P01', message: 'relation does not exist' }
    const res = await MESE(get('mese', '?mese=2026-11'))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })
})

describe('database non migrato (tabella assente PGRST205): funzione spenta, mai 500', () => {
  it.each([
    ['regole', () => REGOLE_GET(get('regole', `?scuola_id=${SEDE_A}`))],
    ['giorno', () => GIORNO(get('giorno', `?scuola_id=${SEDE_A}&giorno=2026-11-10`))],
    ['turni', () => TURNI(get('turni', `?scuola_id=${SEDE_A}`))],
    ['chiusure', () => CHIUSURE(get('chiusure', `?scuola_id=${SEDE_A}`))],
  ])('GET %s: 409 TIMBRATURE_SPENTE', async (_nome, chiama) => {
    h.errori.timbrature_regole = { code: 'PGRST205', message: 'tabella assente' }
    const res = await chiama()
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })
})

describe('esporta: il file', () => {
  it('tre fogli, ore di Roma al secondo, e una riga di log con la sede e un numero', async () => {
    const res = await ESPORTA(get('esporta', '?mese=2026-11'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('spreadsheetml')
    expect(res.headers.get('content-disposition')).toContain('timbrature-2026-11.xlsx')
    const libro = new ExcelJS.Workbook()
    await libro.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer)
    expect(libro.worksheets.map((f) => f.name)).toEqual(['Timbrature', 'Turni e decisioni', 'Risultato', 'Come si calcola'])
    const grezze = libro.getWorksheet('Timbrature') as ExcelJS.Worksheet
    // Una sola timbratura di novembre per Anna: 07:25 UTC = 08:25 a Roma.
    expect(grezze.getRow(2).getCell(4).value).toBe('08:25:00')
    const log = h.log.find((l) => l.campi.esito === 'esportato')
    expect(log?.campi).toMatchObject({ scuola_id: SEDE_A, n: 2 })
    expect(JSON.stringify(h.log)).not.toMatch(/Rossi|Anna/)
  })

  it('il file non porta il segreto dello schermo', async () => {
    const res = await ESPORTA(get('esporta', '?mese=2026-11'))
    // Il file è compresso: cercare nei byte non può fallire mai. Si apre e si guardano le celle di tutti i fogli.
    const libro = new ExcelJS.Workbook()
    await libro.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer)
    let celle = 0
    for (const foglio of libro.worksheets) {
      foglio.eachRow((riga) =>
        riga.eachCell((cella) => {
          celle++
          expect(String(cella.value)).not.toContain('SEGRETO-DELLO-SCHERMO')
          expect(String(cella.value)).not.toContain('impronta')
        }),
      )
    }
    expect(celle).toBeGreaterThan(30)
  })
})

describe('regole', () => {
  it('GET: regole, orari e responsabile (nome), mai il segreto', async () => {
    come(SEGRETERIA, 'segreteria')
    const res = await REGOLE_GET(get('regole'))
    expect(res.status).toBe(200)
    const testo = await res.text()
    expect(testo).not.toContain('SEGRETO-DELLO-SCHERMO')
    expect(testo).not.toContain('impronta')
    const corpo = JSON.parse(testo)
    expect(corpo.regole).toMatchObject({ attiva: true, responsabileId: RESPONSABILE })
    expect(corpo.responsabile).toMatchObject({ id: RESPONSABILE, cognome: 'Verdi' })
    expect(corpo.orari[0]).toMatchObject({ inizio: '08:00', fine: '16:00', tolleranzaMin: 10 })
  })

  it('GET: puoModificare è vero per la direzione e falso per la segreteria', async () => {
    expect((await (await REGOLE_GET(get('regole'))).json()).puoModificare).toBe(true)
    come(SEGRETERIA, 'segreteria')
    expect((await (await REGOLE_GET(get('regole'))).json()).puoModificare).toBe(false)
  })

  it('PUT: la segreteria è 403', async () => {
    come(SEGRETERIA, 'segreteria')
    expect((await REGOLE_PUT(put({ qr_secondi: 15 }))).status).toBe(403)
    expect(h.db.timbrature_regole[0].qr_secondi).toBe(10)
  })

  it('PUT: il responsabile lo cambia solo il responsabile in carica', async () => {
    come(ALTRA_DIREZIONE, 'coordinator')
    const res = await REGOLE_PUT(put({ responsabile_id: ALTRA_DIREZIONE }))
    expect(res.status).toBe(403)
    expect((await res.json()).codice).toBe('SOLO_RESPONSABILE')
    expect(h.db.timbrature_regole[0].responsabile_id).toBe(RESPONSABILE)
    come(RESPONSABILE, 'admin')
    expect((await REGOLE_PUT(put({ responsabile_id: ALTRA_DIREZIONE }))).status).toBe(200)
    expect(h.db.timbrature_regole[0].responsabile_id).toBe(ALTRA_DIREZIONE)
  })

  it('PUT: il responsabile deve essere una persona della direzione', async () => {
    const res = await REGOLE_PUT(put({ responsabile_id: SEGRETERIA }))
    expect(res.status).toBe(403)
    expect((await res.json()).codice).toBe('RESPONSABILE_NON_DELLA_DIREZIONE')
  })

  it('PUT: la tolleranza va da 1 a 60 minuti', async () => {
    for (const t of [0, 61]) {
      const res = await REGOLE_PUT(put({ orario: { dal: '2026-11-20', inizio: '08:00', fine: '16:00', giorni: [1], tolleranza_min: t } }))
      expect(res.status).toBe(400)
    }
    const ok = await REGOLE_PUT(put({ orario: { dal: '2026-11-20', inizio: '08:00', fine: '16:00', giorni: [1], tolleranza_min: 60 } }))
    expect(ok.status).toBe(200)
  })

  it('PUT: l’orario cambia solo da domani in poi, e una riga per data', async () => {
    const passato = await REGOLE_PUT(put({ orario: { dal: '2026-11-10', inizio: '09:00', fine: '16:00', giorni: [1], tolleranza_min: 5 } }))
    expect(passato.status).toBe(400)
    expect((await passato.json()).codice).toBe('DATA_NON_MODIFICABILE')
    const nuovo = { dal: '2026-11-20', inizio: '09:00', fine: '17:00', giorni: [1, 2], tolleranza_min: 5 }
    expect((await REGOLE_PUT(put({ orario: nuovo }))).status).toBe(200)
    expect((await REGOLE_PUT(put({ orario: { ...nuovo, tolleranza_min: 7 } }))).status).toBe(200)
    const righe = h.db.timbrature_orari_sede.filter((r) => r.dal === '2026-11-20')
    expect(righe).toHaveLength(1)
    expect(righe[0]).toMatchObject({ inizio: '09:00:00', tolleranza_min: 7, creato_da: RESPONSABILE })
    // L'orario vecchio non si tocca: i giorni passati restano calcolati con quello.
    expect(h.db.timbrature_orari_sede.find((r) => r.dal === '2026-10-01')).toMatchObject({ inizio: '08:00:00', tolleranza_min: 10 })
  })

  it('PUT: accendere senza responsabile è 409 RESPONSABILE_NON_NOMINATO', async () => {
    h.db.timbrature_regole = [{ scuola_id: SEDE_A, attiva: false, attiva_dal: null, prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: null }]
    const res = await REGOLE_PUT(put({ attiva: true }))
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('RESPONSABILE_NON_NOMINATO')
    expect(h.db.timbrature_regole[0].attiva).toBe(false)
  })

  it('PUT: accendere scrive attiva_dal = oggi e la prima riga di orario', async () => {
    h.db.timbrature_regole = []
    h.db.timbrature_orari_sede = []
    const res = await REGOLE_PUT(put({ attiva: true, responsabile_id: RESPONSABILE }))
    expect(res.status).toBe(200)
    expect(h.db.timbrature_regole[0]).toMatchObject({ scuola_id: SEDE_A, attiva: true, attiva_dal: '2026-11-10', responsabile_id: RESPONSABILE, aggiornata_da: RESPONSABILE })
    expect(h.db.timbrature_orari_sede).toHaveLength(1)
    expect(h.db.timbrature_orari_sede[0]).toMatchObject({ dal: '2026-11-10', inizio: '08:00:00', fine: '16:00:00', tolleranza_min: 10 })
    expect(h.log.some((l) => l.campi.esito === 'sede-accesa')).toBe(true)
  })
})

describe('struttura del database finto', () => {
  it('le tabelle che le route leggono ci sono tutte', () => {
    const db = dbTimbrature() as DBFinto
    for (const t of ['timbrature_regole', 'timbrature_orari_sede', 'timbrature_personale', 'variazioni_personale']) {
      expect(db[t]).toBeDefined()
    }
  })
})
