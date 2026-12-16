// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creaFintoSupabase } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'
import { ADESSO, ANNA, DOMANI, IERI, OGGI, SEGRETERIA, dbTimbrature } from '../fixtures/timbrature-admin'

/**
 * «Correzioni 3»: `PATCH variazioni` accorcia un'assenza (rientro anticipato) e la riga vecchia resta leggibile.
 * Il finto client filtra e scrive davvero; il guasto del secondo passo si prova con l'errore iniettato.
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
  let client = 0 // ogni richiesta ha il suo client: gli id inventati non devono ripetersi fra richieste in parallelo
  return { createAdminClient: async () => crea(h.db, [], { errori: h.errori, prefissoId: `finto${++client}-` }) }
})
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>) => { h.log.push({ evento, livello, campi }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

import { DELETE as VARIAZIONI_DEL, PATCH as VARIAZIONI_PATCH } from '@/app/api/admin/timbrature/variazioni/route'
import { leggiGiornate, leggiRegole } from '@/lib/timbrature/dati'

const BASE = 'https://app.kidville.it/api/admin/timbrature/'
const come = (id: string, role: string, scuola = SEDE_A) => { h.utente = { id, role, scuola_id: scuola } }
const invia = (percorso: string, metodo: string, corpo?: unknown) =>
  new NextRequest(`${BASE}${percorso}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
const giorniFa = (n: number) => new Date(ADESSO.getTime() - n * 86_400_000).toISOString().slice(0, 10)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(SEGRETERIA, 'segreteria')
})
afterEach(() => vi.useRealTimers())

const uuid = (n: number) => `83000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const riga = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uuid(n), utente_id: ANNA, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-09', al: '2026-11-13', ora: null,
  registrata_da: SEGRETERIA, registrata_il: '2026-11-01T09:00:00.000Z', annullata_da: null, annullata_il: null, ...extra,
})
const patch = (id: string, al: string) => VARIAZIONI_PATCH(invia('variazioni', 'PATCH', { scuola_id: SEDE_A, id, al }))
const codice = async (r: Response) => (await r.json()).codice
const attive = () => h.db.variazioni_personale.filter((v) => !v.annullata_il)

/** Lo stato di Anna in `giorno`, letto come lo legge il controllo del mattino, con l'orologio a `adesso`. */
async function statoAnna(giorno: string, adesso: Date): Promise<string | undefined> {
  const cliente = creaFintoSupabase(h.db, [], { maxRighe: 1000 }) as unknown as SupabaseClient
  const r = await leggiRegole(cliente, [SEDE_A])
  if (!r.ok) throw new Error('regole')
  const g = await leggiGiornate(cliente, { regole: r.data[0], dal: giorno, al: giorno, utenteIds: [ANNA], adesso })
  if (!g.ok) throw new Error('giornate')
  return g.data.find((x) => x.giorno === giorno)?.stato
}

describe('PATCH variazioni · rientro anticipato', () => {
  const mattina = new Date('2026-11-10T06:00:00.000Z') // 07:00 a Roma, prima dell'inizio del turno

  it('assente lunedì-venerdì, rientra: chiusa a ieri i giorni passati restano «Assente», oggi torna «in attesa»', async () => {
    h.db.variazioni_personale.push(riga(1))
    expect(await statoAnna(OGGI, mattina)).toBe('assente') // prima: tutta la settimana
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(200)
    const corpo = await res.json()
    expect(corpo.variazione).toMatchObject({ tipo: 'assenza', dal: '2026-11-09', al: IERI, ora: null })
    expect(typeof corpo.variazione.id).toBe('string')
    expect(await statoAnna(IERI, ADESSO)).toBe('assente') // il giorno passato non cambia
    expect(await statoAnna(OGGI, mattina)).toBe('in_attesa') // il controllo del mattino torna ad aspettarla
    expect(await statoAnna(OGGI, ADESSO)).toBe('non_timbrato')
    expect(await statoAnna(DOMANI, mattina)).not.toBe('assente')
  })

  it('la riga vecchia resta leggibile (annullata e firmata), la nuova è firmata; log di successo con la sede', async () => {
    h.db.variazioni_personale.push(riga(1))
    expect((await patch(uuid(1), IERI)).status).toBe(200)
    const vecchia = h.db.variazioni_personale.find((v) => v.id === uuid(1)) as Record<string, unknown>
    expect(vecchia).toMatchObject({ al: '2026-11-13', annullata_da: SEGRETERIA })
    expect(vecchia.annullata_il).not.toBeNull()
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ utente_id: ANNA, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-09', al: IERI, registrata_da: SEGRETERIA })
    expect(h.log.find((l) => l.campi.esito === 'assenza-accorciata')?.campi).toMatchObject({ scuola_id: SEDE_A, utente_id: ANNA, dal: '2026-11-09', al: IERI })
  })

  it('un’assenza iniziata 100 giorni fa (maternità) si chiude, anche se annullarla è vietato', async () => {
    h.db.variazioni_personale.push(riga(2, { dal: giorniFa(100), al: '2026-12-31' }))
    const annullo = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(2)}&scuola_id=${SEDE_A}`, 'DELETE'))
    expect(annullo.status).toBe(400)
    const res = await patch(uuid(2), IERI)
    expect(res.status).toBe(200)
    expect(attive()[0]).toMatchObject({ dal: giorniFa(100), al: IERI })
  })

  it('non allunga e non tocca il passato: DATA_NON_MODIFICABILE; prima dell’inizio: INTERVALLO_NON_VALIDO', async () => {
    h.db.variazioni_personale.push(riga(3))
    for (const al of ['2026-11-14', '2026-11-13']) {
      const r = await patch(uuid(3), al) // più lunga o uguale
      expect(r.status, al).toBe(400)
      expect(await codice(r), al).toBe('DATA_NON_MODIFICABILE')
    }
    h.db.variazioni_personale[0].dal = '2026-11-01' // così «prima di ieri» e «dopo l'inizio» si distinguono
    const passata = await patch(uuid(3), '2026-11-05')
    expect(passata.status).toBe(400)
    expect(await codice(passata)).toBe('DATA_NON_MODIFICABILE')
    h.db.variazioni_personale[0].dal = '2026-11-09'
    const prima = await patch(uuid(3), '2026-11-08')
    expect(prima.status).toBe(400)
    expect(await codice(prima)).toBe('INTERVALLO_NON_VALIDO')
    expect(h.db.variazioni_personale).toHaveLength(1)
    expect(h.db.variazioni_personale[0].annullata_il).toBeNull()
    expect(h.log.filter((l) => String(l.campi.esito).startsWith('rifiutato-')).length).toBeGreaterThanOrEqual(4)
  })

  it('una riga di un’altra sede, un’entrata concordata, un’assenza già annullata o un id ignoto: 404 e riga di log', async () => {
    h.db.variazioni_personale.push(
      riga(4, { scuola_id: SEDE_B }),
      riga(5, { tipo: 'entrata_concordata', dal: DOMANI, al: DOMANI, ora: '09:00:00' }),
      riga(6, { annullata_da: SEGRETERIA, annullata_il: '2026-11-02T09:00:00.000Z' }),
    )
    for (const id of [uuid(4), uuid(5), uuid(6), uuid(99)]) {
      const r = await patch(id, IERI)
      expect(r.status, id).toBe(404)
      expect(await codice(r), id).toBe('TIMBRATURE_NON_TROVATO')
    }
    expect(h.db.variazioni_personale).toHaveLength(3)
    expect(h.log.filter((l) => l.campi.esito === 'rifiutato-non-trovata' && l.campi.scuola_id === SEDE_A)).toHaveLength(4)
  })

  it('se annullare la vecchia fallisce restano due assenze, lo dice (500 ASSENZA_ACCORCIATA_A_META) e riprovare non ne crea una terza', async () => {
    h.db.variazioni_personale.push(riga(7))
    h.errori['variazioni_personale:update'] = { code: 'XX000', message: 'guasto' }
    const rotto = await patch(uuid(7), IERI)
    expect(rotto.status).toBe(500)
    expect(await codice(rotto)).toBe('ASSENZA_ACCORCIATA_A_META')
    expect(attive()).toHaveLength(2) // vecchia e nuova, sovrapposte
    expect(h.log.some((l) => l.campi.esito === 'accorciata-a-meta' && l.campi.scuola_id === SEDE_A)).toBe(true)

    h.errori = {}
    const ok = await patch(uuid(7), IERI)
    expect(ok.status).toBe(200)
    expect(h.db.variazioni_personale).toHaveLength(2) // nessuna terza riga
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ dal: '2026-11-09', al: IERI })
    expect((await ok.json()).variazione.id).toBe(attive()[0].id)
  })

  it('accorciare di nuovo la riga nuova funziona (una riga sempre attiva per giorno)', async () => {
    h.db.variazioni_personale.push(riga(8, { dal: '2026-11-01', al: '2026-11-30' }))
    expect((await patch(uuid(8), DOMANI)).status).toBe(200)
    const nuova = attive()[0]
    nuova.id = uuid(80) // il finto inventa id che non sono uuid
    expect((await patch(uuid(80), IERI)).status).toBe(200)
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ dal: '2026-11-01', al: IERI })
  })
})

describe('PATCH variazioni · richieste che si incrociano e tentativi ripresi', () => {
  it('due chiusure insieme con la stessa data: una passa, l’altra 409 CONFLITTO_CONCORRENTE e non lascia la sua riga', async () => {
    h.db.variazioni_personale.push(riga(1))
    const [a, b] = await Promise.all([patch(uuid(1), IERI), patch(uuid(1), IERI)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const perso = a.status === 409 ? a : b
    expect(await codice(perso)).toBe('CONFLITTO_CONCORRENTE')
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ dal: '2026-11-09', al: IERI })
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-conflitto-concorrente' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('due chiusure insieme con date diverse: ne resta attiva una sola, quella della richiesta riuscita', async () => {
    h.db.variazioni_personale.push(riga(1))
    const [a, b] = await Promise.all([patch(uuid(1), IERI), patch(uuid(1), OGGI)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const vinta = a.status === 200 ? IERI : OGGI
    expect(attive()).toHaveLength(1)
    expect(attive()[0].al).toBe(vinta)
  })

  it('una chiusura e un annullo insieme (a ogni sfasamento possibile): non rinasce mai un’assenza che si voleva annullare', async () => {
    const visti = new Set<string>()
    for (let ritardo = 0; ritardo < 60; ritardo++) {
      h.db = dbTimbrature()
      h.db.variazioni_personale.push(riga(1))
      const chiusura = patch(uuid(1), IERI)
      for (let i = 0; i < ritardo; i++) await Promise.resolve() // l'annullo parte un po' dopo, a ogni passo della chiusura
      const annullo = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(1)}&scuola_id=${SEDE_A}`, 'DELETE'))
      const c = await chiusura
      visti.add(`${c.status}/${annullo.status}`)
      if (annullo.status === 200) expect(attive(), `ritardo ${ritardo}`).toHaveLength(0) // annullata: resta annullata
      else expect(attive(), `ritardo ${ritardo}`).toHaveLength(1)
      expect(attive().length).toBeLessThanOrEqual(1)
    }
    expect(visti.has('409/200')).toBe(true) // lo sfasamento che fa incrociare i due passi c'è stato davvero
  })

  it('due riprese insieme di un tentativo a metà riusano la stessa riga: la perdente non annulla la riga della vincente', async () => {
    h.db.variazioni_personale.push(riga(1), riga(2, { al: IERI, registrata_il: '2026-11-10T09:00:00.000Z' })) // la vecchia e la nuova lasciata dal guasto
    const [a, b] = await Promise.all([patch(uuid(1), IERI), patch(uuid(1), IERI)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ id: uuid(2), al: IERI })
  })

  it('tentativo fallito a metà e ripreso il giorno dopo con un’altra data: resta una sola assenza, con l’al chiesto', async () => {
    h.db.variazioni_personale.push(riga(1))
    h.errori['variazioni_personale:update'] = { code: 'XX000', message: 'guasto' }
    expect((await patch(uuid(1), IERI)).status).toBe(500) // oggi è l'10/11: ieri è il 9
    expect(attive()).toHaveLength(2)
    h.errori = {}
    vi.setSystemTime(new Date('2026-11-11T10:30:00.000Z')) // il giorno dopo: «ieri» è il 10
    const ok = await patch(uuid(1), OGGI)
    expect(ok.status).toBe(200)
    expect(attive()).toHaveLength(1)
    expect(attive()[0]).toMatchObject({ dal: '2026-11-09', al: OGGI })
    expect(h.db.variazioni_personale).toHaveLength(3) // la vecchia e la prima nuova annullate, la seconda nuova attiva
  })

  it('un’insegnante non può accorciare un’assenza: 403 e niente cambia', async () => {
    h.db.variazioni_personale.push(riga(1))
    come(ANNA, 'educator')
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(403)
    expect(h.db.variazioni_personale).toHaveLength(1)
    expect(h.db.variazioni_personale[0].annullata_il).toBeNull()
  })
})
