// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { SEDE_A } from '../fixtures/sedi'
import {
  ADESSO,
  OGGI,
  RESPONSABILE,
  dbTimbrature,
} from '../fixtures/timbrature-admin'

/**
 * `PUT regole` scrive in passi (orario, chiusura, regole): se un passo DOPO la prima scrittura fallisce, la pagina deve
 * saperlo (500 `REGOLE_SALVATE_A_META`) e riprovare lo stesso salvataggio non deve duplicare niente.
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(RESPONSABILE, 'admin')
})
afterEach(() => vi.useRealTimers())

const codice = async (r: Response) => (await r.json()).codice
const DOPODOMANI = new Date(ADESSO.getTime() + 2 * 86_400_000).toISOString().slice(0, 10)
const orario = { dal: DOPODOMANI, inizio: '08:30', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranza_min: 10 }

describe('PUT regole: salvataggio a metà', () => {
  it('l’orario è scritto ma le regole no: 500 REGOLE_SALVATE_A_META, riga di log, e riprovare non duplica l’orario', async () => {
    const prima = h.db.timbrature_orari_sede.length
    h.errori['timbrature_regole:update'] = { code: 'XX000', message: 'guasto' }
    const rotto = await REGOLE_PUT(put({ scuola_id: SEDE_A, orario, qr_secondi: 30 }))
    expect(rotto.status).toBe(500)
    expect(await codice(rotto)).toBe('REGOLE_SALVATE_A_META')
    expect(h.db.timbrature_orari_sede).toHaveLength(prima + 1)
    expect(h.log.some((l) => l.campi.esito === 'salvata-a-meta' && l.campi.scuola_id === SEDE_A)).toBe(true)

    h.errori = {}
    const ok = await REGOLE_PUT(put({ scuola_id: SEDE_A, orario, qr_secondi: 30 }))
    expect(ok.status).toBe(200)
    expect(h.db.timbrature_orari_sede).toHaveLength(prima + 1) // la stessa riga, riscritta
    expect(regole().qr_secondi).toBe(30)
  })

  it('un guasto prima di ogni scrittura resta un 500 qualunque (ERRORE_INTERNO): non c’è niente a metà', async () => {
    h.errori['timbrature_orari_sede:insert'] = { code: 'XX000', message: 'guasto' }
    const r = await REGOLE_PUT(put({ scuola_id: SEDE_A, orario }))
    expect(r.status).toBe(500)
    expect(await codice(r)).toBe('ERRORE_INTERNO')
  })
})
