// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { SEDE_A } from '../fixtures/sedi'
import {
  ADESSO,
  RESPONSABILE,
  dbTimbrature,
} from '../fixtures/timbrature-admin'

/**
 * Una lettura che fallisce su una tabella che ESISTE GIÀ (`utenti`, `utenti_scuole`, `schools`) è un guasto: 500 con
 * log a livello error, MAI «funzione spenta» (409 TIMBRATURE_SPENTE). Un 42703 su `utenti` (colonna mancante nel
 * database) deve vedersi, non far sembrare spenta una funzione accesa.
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

import { GET as REGOLE_GET } from '@/app/api/admin/timbrature/regole/route'

const BASE = 'https://app.kidville.it/api/admin/timbrature/'
const come = (id: string, role: string, scuola = SEDE_A) => { h.utente = { id, role, scuola_id: scuola } }
const invia = (percorso: string, metodo: string, corpo?: unknown) =>
  new NextRequest(`${BASE}${percorso}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
const leggi = () => REGOLE_GET(invia(`regole?scuola_id=${SEDE_A}`, 'GET'))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.db = dbTimbrature()
  h.errori = {}
  h.log = []
  come(RESPONSABILE, 'admin')
})
afterEach(() => vi.useRealTimers())


describe('GET regole: errore di lettura su una tabella che esiste già', () => {
  it('senza errori risponde 200', async () => {
    expect((await leggi()).status).toBe(200)
  })

  it('42703 su utenti: 500 con log di errore, non TIMBRATURE_SPENTE', async () => {
    h.errori.utenti = { code: '42703', message: 'column utenti.archiviato_il does not exist' }
    const r = await leggi()
    expect(r.status).toBe(500)
    expect((await r.json()).codice).not.toBe('TIMBRATURE_SPENTE')
    expect(h.log.some((l) => l.livello === 'error')).toBe(true)
  })
})
