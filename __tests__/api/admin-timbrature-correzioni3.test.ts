// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creaFintoSupabase, type RispostaRpc } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'
import { ADESSO, ANNA, DOMANI, IERI, OGGI, SEGRETERIA, dbTimbrature } from '../fixtures/timbrature-admin'

/**
 * «Correzioni 3 e 4»: `PATCH variazioni` accorcia un'assenza (rientro anticipato) con UNA chiamata alla funzione
 * `assenza_accorcia`, che qui è simulata (la funzione vera sta in `__tests__/db/timbrature.test.ts`, su PGlite).
 */
const h = vi.hoisted(() => ({
  utente: { id: '', role: 'segreteria', scuola_id: '' } as { id: string; role: string; scuola_id: string },
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
  rpc: undefined as undefined | ((args: Record<string, unknown>) => unknown),
  chiamate: [] as Record<string, unknown>[],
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
  return {
    createAdminClient: async () =>
      crea(h.db, [], {
        errori: h.errori,
        rpc: {
          assenza_accorcia: (args) => {
            h.chiamate.push(args)
            return (h.rpc as (a: Record<string, unknown>) => RispostaRpc)(args)
          },
        },
      }),
  }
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

const uuid = (n: number) => `83000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const riga = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uuid(n), utente_id: ANNA, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-09', al: '2026-11-13', ora: null,
  registrata_da: SEGRETERIA, registrata_il: '2026-11-01T09:00:00.000Z', annullata_da: null, annullata_il: null, ...extra,
})
const errDb = (message: string, code = 'P0001'): RispostaRpc => ({ data: null, error: { message, code } })

/** La funzione del database, a parole: stessi controlli sotto blocco, stessi errori, annulla e scrive. */
let progressivo = 100
function funzioneSimulata(args: Record<string, unknown>): RispostaRpc {
  const v = h.db.variazioni_personale.find((x) => x.id === args.p_id && x.scuola_id === args.p_scuola && x.tipo === 'assenza')
  if (!v) return errDb('VARIAZIONE_NON_TROVATA', 'P0002')
  if (v.annullata_il) return errDb('VARIAZIONE_GIA_ANNULLATA')
  if ((args.p_al as string) < (v.dal as string)) return errDb('INTERVALLO_NON_VALIDO', '22023')
  if ((args.p_al as string) >= (v.al as string)) return errDb('DATA_NON_MODIFICABILE', '22023')
  v.annullata_da = args.p_da
  v.annullata_il = ADESSO.toISOString()
  const nuova = {
    id: uuid(progressivo++), utente_id: v.utente_id, scuola_id: v.scuola_id, tipo: 'assenza', dal: v.dal, al: args.p_al, ora: null,
    registrata_da: args.p_da, registrata_il: ADESSO.toISOString(), annullata_da: null, annullata_il: null,
  }
  h.db.variazioni_personale.push(nuova)
  return { data: [{ id: nuova.id, tipo: 'assenza', dal: nuova.dal, al: nuova.al }], error: null }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  h.chiamate = []
  h.rpc = funzioneSimulata
  come(SEGRETERIA, 'segreteria')
})
afterEach(() => vi.useRealTimers())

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

describe('PATCH variazioni · rientro anticipato (una sola chiamata alla funzione)', () => {
  const mattina = new Date('2026-11-10T06:00:00.000Z') // 07:00 a Roma, prima dell'inizio del turno

  it('200 con la riga nuova; la funzione riceve sede, id, al e chi chiude; i giorni passati restano «Assente», oggi «in attesa»', async () => {
    h.db.variazioni_personale.push(riga(1))
    expect(await statoAnna(OGGI, mattina)).toBe('assente') // prima: tutta la settimana
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(200)
    const corpo = await res.json()
    expect(corpo.variazione).toMatchObject({ tipo: 'assenza', dal: '2026-11-09', al: IERI, ora: null })
    expect(typeof corpo.variazione.id).toBe('string')
    expect(h.chiamate).toEqual([{ p_scuola: SEDE_A, p_id: uuid(1), p_al: IERI, p_da: SEGRETERIA }]) // UNA sola chiamata
    expect(await statoAnna(IERI, ADESSO)).toBe('assente') // il giorno passato non cambia
    expect(await statoAnna(OGGI, mattina)).toBe('in_attesa') // il controllo del mattino torna ad aspettarla
    expect(await statoAnna(OGGI, ADESSO)).toBe('non_timbrato')
    expect(await statoAnna(DOMANI, mattina)).not.toBe('assente')
    expect(h.log.find((l) => l.campi.esito === 'assenza-accorciata')?.campi).toMatchObject({ scuola_id: SEDE_A, utente_id: ANNA, dal: '2026-11-09', al: IERI })
  })

  it('un’assenza iniziata 100 giorni fa (maternità) si chiude, anche se annullarla è vietato', async () => {
    h.db.variazioni_personale.push(riga(2, { dal: giorniFa(100), al: '2026-12-31' }))
    const annullo = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(2)}&scuola_id=${SEDE_A}`, 'DELETE'))
    expect(annullo.status).toBe(400)
    expect((await patch(uuid(2), IERI)).status).toBe(200)
    expect(attive()[0]).toMatchObject({ dal: giorniFa(100), al: IERI })
  })

  it('409 CONFLITTO_CONCORRENTE se nel frattempo un’altra richiesta l’ha annullata: nessuna riga in più, riga di log', async () => {
    h.db.variazioni_personale.push(riga(1))
    h.rpc = () => errDb('VARIAZIONE_GIA_ANNULLATA')
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(409)
    expect(await codice(res)).toBe('CONFLITTO_CONCORRENTE')
    expect(h.db.variazioni_personale).toHaveLength(1)
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-conflitto-concorrente' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('404 se la riga non c’è, è di un’altra sede o è un’entrata concordata; la funzione non viene chiamata', async () => {
    h.db.variazioni_personale.push(
      riga(4, { scuola_id: SEDE_B }),
      riga(5, { tipo: 'entrata_concordata', dal: DOMANI, al: DOMANI, ora: '09:00:00' }),
    )
    for (const id of [uuid(4), uuid(5), uuid(99)]) {
      const r = await patch(id, IERI)
      expect(r.status, id).toBe(404)
      expect(await codice(r), id).toBe('TIMBRATURE_NON_TROVATO')
    }
    expect(h.chiamate).toHaveLength(0)
    expect(h.log.filter((l) => l.campi.esito === 'rifiutato-non-trovata' && l.campi.scuola_id === SEDE_A)).toHaveLength(3)
  })

  it('un’assenza GIÀ annullata: PATCH e DELETE rispondono 409 CONFLITTO_CONCORRENTE (la pagina rilegge solo sul 409), non 404', async () => {
    h.db.variazioni_personale.push(riga(6, { annullata_da: SEGRETERIA, annullata_il: '2026-11-02T09:00:00.000Z' }))
    const p = await patch(uuid(6), IERI)
    expect(p.status).toBe(409)
    expect(await codice(p)).toBe('CONFLITTO_CONCORRENTE')
    const d = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(6)}&scuola_id=${SEDE_A}`, 'DELETE'))
    expect(d.status).toBe(409)
    expect(await codice(d)).toBe('CONFLITTO_CONCORRENTE')
    expect(h.chiamate).toHaveLength(0)
    expect(h.log.filter((l) => l.campi.esito === 'rifiutato-conflitto-concorrente' && l.campi.scuola_id === SEDE_A)).toHaveLength(2)
  })

  it('DELETE: gara vera (attiva alla lettura, annullata prima dell’aggiornamento) = 409 CONFLITTO_CONCORRENTE con riga di log, non 404', async () => {
    const r = riga(7)
    // La prima lettura di `annullata_il` (la selezione) la vede attiva; dalla seconda (il filtro dell'update) è già annullata.
    let letture = 0
    Object.defineProperty(r, 'annullata_il', { enumerable: true, configurable: true, get: () => (letture++ === 0 ? null : '2026-11-10T08:00:00.000Z') })
    h.db.variazioni_personale.push(r)
    const res = await VARIAZIONI_DEL(invia(`variazioni?id=${uuid(7)}&scuola_id=${SEDE_A}`, 'DELETE'))
    expect(letture).toBeGreaterThan(1)
    expect(res.status).toBe(409)
    expect(await codice(res)).toBe('CONFLITTO_CONCORRENTE')
    expect(h.log.some((l) => l.campi.esito === 'rifiutato-conflitto-concorrente' && l.campi.scuola_id === SEDE_A)).toBe(true)
  })

  it('DELETE: un id ignoto o di un’altra sede resta 404', async () => {
    h.db.variazioni_personale.push(riga(4, { scuola_id: SEDE_B }))
    for (const id of [uuid(4), uuid(98)]) {
      const r = await VARIAZIONI_DEL(invia(`variazioni?id=${id}&scuola_id=${SEDE_A}`, 'DELETE'))
      expect(r.status, id).toBe(404)
      expect(await codice(r), id).toBe('TIMBRATURE_NON_TROVATO')
    }
  })

  it('404 anche se la funzione non la trova (cancellata fra la lettura e il blocco)', async () => {
    h.db.variazioni_personale.push(riga(1))
    h.rpc = () => errDb('VARIAZIONE_NON_TROVATA', 'P0002')
    expect((await patch(uuid(1), IERI)).status).toBe(404)
  })

  it('400: non allunga e non tocca il passato (DATA_NON_MODIFICABILE), prima dell’inizio (INTERVALLO_NON_VALIDO); la funzione non viene chiamata', async () => {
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
    expect(h.chiamate).toHaveLength(0)
    expect(attive()).toHaveLength(1)
    expect(h.log.filter((l) => String(l.campi.esito).startsWith('rifiutato-')).length).toBeGreaterThanOrEqual(4)
  })

  it('funzione assente (migrazione non applicata): stesso comportamento delle altre route, 409 TIMBRATURE_SPENTE', async () => {
    h.db.variazioni_personale.push(riga(1))
    h.rpc = () => errDb('Could not find the function public.assenza_accorcia', 'PGRST202')
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(409)
    expect(await codice(res)).toBe('TIMBRATURE_SPENTE')
  })

  it('un errore qualunque della funzione è un 500 loggato', async () => {
    h.db.variazioni_personale.push(riga(1))
    h.rpc = () => errDb('boom', 'XX000')
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(500)
    expect(h.log.some((l) => l.livello === 'error')).toBe(true)
  })

  it('un’insegnante non può accorciare un’assenza: 403 e la funzione non viene chiamata', async () => {
    h.db.variazioni_personale.push(riga(1))
    come(ANNA, 'educator')
    const res = await patch(uuid(1), IERI)
    expect(res.status).toBe(403)
    expect(h.chiamate).toHaveLength(0)
    expect(attive()).toHaveLength(1)
  })
})
