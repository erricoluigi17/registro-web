// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `POST /api/public/visita/ritiro` — il «No» ai cookie dato DOPO l'invio del modulo (regia, 11/12/2026). Porta anonima:
 * tetto per IP prima del corpo, corpo `{ r }` con il solo identificativo casuale della richiesta, e la STESSA risposta
 * (204, vuota) che l'identificativo esista o no: la ricerca e la scrittura avvengono dopo la risposta (`after`).
 */
const h = vi.hoisted(() => ({
  tetto: { ok: true, remaining: 9, retryAfterMs: 0 },
  chiavi: [] as string[],
  ordine: [] as string[],
  dopo: [] as (() => unknown)[],
  registra: vi.fn(async () => undefined),
  log: [] as { evento: string; livello: string; campi: Record<string, unknown> }[],
}))

vi.mock('@/lib/security/rate-limit', () => ({
  rateLimit: async (chiave: string) => { h.chiavi.push(chiave); h.ordine.push('tetto'); return h.tetto },
  clientIp: () => '203.0.113.9',
}))
vi.mock('next/server', async (originale) => ({
  ...(await originale<typeof import('next/server')>()),
  after: (giro: () => unknown) => { h.dopo.push(giro) },
}))
vi.mock('@/lib/crm/scelta-cookie', () => ({ registraNoDopoInvio: h.registra }))
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>) => { h.log.push({ evento, livello, campi }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

const { POST } = await import('@/app/api/public/visita/ritiro/route')

const R = '5f1e2d3c-4b5a-4968-8777-8930795b0a1f'
const R_SCONOSCIUTO = '0a0a0a0a-0000-4000-8000-000000000000'
const URL_PORTA = 'https://app.kidville.it/api/public/visita/ritiro'

const invia = (corpo: string, tipo = 'application/json') => {
  const richiesta = new Request(URL_PORTA, { method: 'POST', body: corpo, headers: { 'content-type': tipo } })
  const leggi = richiesta.json.bind(richiesta)
  richiesta.json = async () => { h.ordine.push('corpo'); return leggi() }
  return POST(richiesta)
}

beforeEach(() => {
  h.tetto = { ok: true, remaining: 9, retryAfterMs: 0 }
  h.chiavi = []
  h.ordine = []
  h.dopo = []
  h.log = []
  h.registra.mockClear()
})

describe('POST /api/public/visita/ritiro', () => {
  it('un identificativo valido → 204 vuoto, e il «No» si registra DOPO la risposta', async () => {
    const res = await invia(JSON.stringify({ r: R }))
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(h.registra).not.toHaveBeenCalled()
    expect(h.dopo).toHaveLength(1)
    await h.dopo[0]()
    expect(h.registra).toHaveBeenCalledWith(R)
  })

  it('la risposta è la stessa che l’identificativo esista o no', async () => {
    const a = await invia(JSON.stringify({ r: R }))
    const b = await invia(JSON.stringify({ r: R_SCONOSCIUTO }))
    // `x-request-id` lo mette `withRoute` a ogni richiesta, diverso ogni volta: il resto deve essere identico.
    const intestazioni = (r: Response) => [...r.headers].map(([k, v]) => [k, k === 'x-request-id' ? '·' : v])
    expect([a.status, await a.text(), intestazioni(a)]).toEqual([b.status, await b.text(), intestazioni(b)])
  })

  it('arriva anche come testo semplice (sendBeacon)', async () => {
    const res = await invia(JSON.stringify({ r: R }), 'text/plain;charset=UTF-8')
    expect(res.status).toBe(204)
    expect(h.dopo).toHaveLength(1)
  })

  it.each([
    ['non è un identificativo', JSON.stringify({ r: 'abc' })],
    ['manca', JSON.stringify({})],
    ['chiavi in più', JSON.stringify({ r: R, telefono: '3330000001' })],
    ['non è JSON', 'r=' + R],
  ])('corpo storto (%s) → 400, niente da registrare', async (_n, corpo) => {
    const res = await invia(corpo)
    expect(res.status).toBe(400)
    expect(h.dopo).toHaveLength(0)
  })

  it('oltre il tetto → 429 senza leggere il corpo; il tetto ha la sua chiave per indirizzo', async () => {
    h.tetto = { ok: false, remaining: 0, retryAfterMs: 60_000 }
    const res = await invia(JSON.stringify({ r: R }))
    expect(res.status).toBe(429)
    expect(h.ordine).toEqual(['tetto'])
    expect(h.dopo).toHaveLength(0)
    expect(h.chiavi).toEqual(['visita-ritiro:203.0.113.9'])
  })

  it('il tetto si consuma PRIMA del corpo', async () => {
    await invia(JSON.stringify({ r: R }))
    expect(h.ordine).toEqual(['tetto', 'corpo'])
  })

  it('nei log mai l’identificativo', async () => {
    await invia(JSON.stringify({ r: R }))
    h.tetto = { ok: false, remaining: 0, retryAfterMs: 60_000 }
    await invia(JSON.stringify({ r: R }))
    expect(JSON.stringify(h.log)).not.toContain(R)
  })
})
