// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creaFintoSupabase, type DBFinto } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'

/**
 * `POST/DELETE /api/admin/timbrature/schermo` — l'abbinamento del computer della segreteria. Solo direzione o
 * segreteria della sede; la credenziale esce una volta sola, nel cookie, e nel database resta la sola impronta.
 */
const h = vi.hoisted(() => ({
  requireStaff: vi.fn(),
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
}))

vi.mock('@/lib/auth/require-staff', async (orig) => ({ ...((await orig()) as object), requireStaff: h.requireStaff }))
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

import { DELETE, POST } from '@/app/api/admin/timbrature/schermo/route'
import { COOKIE_SCHERMO, improntaCredenziale, schermoDaCredenziale } from '@/lib/timbrature/schermo'

const UTENTE = '11111111-1111-4111-8111-111111111111'
const utente = (ruolo: string, scuola = SEDE_A) => ({ user: { id: UTENTE, role: ruolo, scuola_id: scuola } })
const negato = () => ({ response: NextResponse.json({ error: 'denied' }, { status: 403 }) })

const chiama = (metodo: 'POST' | 'DELETE', corpo?: unknown) => {
  const r = new NextRequest('https://app.kidville.it/api/admin/timbrature/schermo', {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  return metodo === 'POST' ? POST(r) : DELETE(r)
}
const cookieDi = (res: Response) => {
  const raw = res.headers.get('set-cookie') ?? ''
  const m = new RegExp(`${COOKIE_SCHERMO}=([^;]*)`).exec(raw)
  return { valore: m?.[1] ?? null, raw }
}
const db = () => creaFintoSupabase(h.db, []) as unknown as SupabaseClient

beforeEach(() => {
  h.requireStaff.mockReset()
  h.requireStaff.mockResolvedValue(utente('segreteria'))
  h.db = { timbrature_schermi: [], utenti_scuole: [] } as DBFinto
  h.errori = {}
  h.log = []
})

describe('POST /api/admin/timbrature/schermo', () => {
  it('abbina: cookie httpOnly, secure, strict, un anno; nel database solo l’impronta', async () => {
    const res = await chiama('POST', {})
    expect(res.status).toBe(200)
    const { valore, raw } = cookieDi(res)
    expect(valore).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/Secure/i)
    expect(raw).toMatch(/SameSite=strict/i)
    expect(raw).toMatch(/Path=\//)
    expect(raw).toMatch(/Max-Age=31536000/)
    const riga = h.db.timbrature_schermi[0]
    expect(riga).toMatchObject({ scuola_id: SEDE_A, impronta: improntaCredenziale(valore as string), abbinato_da: UTENTE })
    expect(JSON.stringify(riga)).not.toContain(valore as string)
    expect(typeof riga.segreto).toBe('string')
    // Né il corpo né i log portano la credenziale o il segreto.
    expect(await res.text()).not.toContain(valore as string)
    expect(JSON.stringify(h.log)).not.toContain(valore as string)
    expect(JSON.stringify(h.log)).not.toContain(riga.segreto as string)
  })

  it('un nuovo abbinamento revoca il vecchio', async () => {
    const primo = cookieDi(await chiama('POST', {})).valore as string
    const secondo = cookieDi(await chiama('POST', {})).valore as string
    expect(secondo).not.toBe(primo)
    expect(h.db.timbrature_schermi).toHaveLength(1)
    const vecchio = await schermoDaCredenziale(db(), primo)
    const nuovo = await schermoDaCredenziale(db(), secondo)
    expect(vecchio.ok && vecchio.data).toBeNull()
    expect(nuovo.ok && nuovo.data?.scuolaId).toBe(SEDE_A)
  })

  it('la segreteria di un’altra sede: 403, nessun abbinamento', async () => {
    const res = await chiama('POST', { scuola_id: SEDE_B })
    expect(res.status).toBe(403)
    expect(h.db.timbrature_schermi).toHaveLength(0)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('senza i ruoli giusti il gate nega, e non si legge nemmeno il corpo', async () => {
    h.requireStaff.mockResolvedValue(negato())
    const res = await chiama('POST', { scuola_id: SEDE_A })
    expect(res.status).toBe(403)
    expect(h.db.timbrature_schermi).toHaveLength(0)
  })

  it('corpo non valido: 400', async () => {
    const res = await chiama('POST', { scuola_id: 42 })
    expect(res.status).toBe(400)
  })

  it('tabella assente (database non migrato): 409, mai 500', async () => {
    h.errori = { 'timbrature_schermi:update': { code: 'PGRST205', message: 'assente' } }
    const res = await chiama('POST', {})
    expect(res.status).toBe(409)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('un guasto qualunque è 500 e si logga', async () => {
    h.errori = { 'timbrature_schermi:update': { code: '57014', message: 'timeout' } }
    const res = await chiama('POST', {})
    expect(res.status).toBe(500)
    expect(h.log.some((l) => l.livello === 'error')).toBe(true)
  })
})

describe('DELETE /api/admin/timbrature/schermo', () => {
  it('scollega: la credenziale smette di valere', async () => {
    const cred = cookieDi(await chiama('POST', {})).valore as string
    const res = await chiama('DELETE')
    expect(res.status).toBe(200)
    expect(h.db.timbrature_schermi).toHaveLength(0)
    const r = await schermoDaCredenziale(db(), cred)
    expect(r.ok && r.data).toBeNull()
  })

  it('un’altra sede: 403 e lo schermo resta abbinato', async () => {
    await chiama('POST', {})
    const res = await chiama('DELETE', { scuola_id: SEDE_B })
    expect(res.status).toBe(403)
    expect(h.db.timbrature_schermi).toHaveLength(1)
  })

  it('il gate nega: nessuna cancellazione', async () => {
    await chiama('POST', {})
    h.requireStaff.mockResolvedValue(negato())
    expect((await chiama('DELETE')).status).toBe(403)
    expect(h.db.timbrature_schermi).toHaveLength(1)
  })
})
