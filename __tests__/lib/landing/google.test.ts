import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * La visita fissata detta a Google (Measurement Protocol di GA4, evento `visita_fissata`), spec dei tracciamenti del
 * 10/12/2026. Va solo per chi ha risposto «Accetto», con l'id anonimo di Analytics salvato con la sua richiesta.
 * Il segreto viaggia nell'indirizzo (lo vuole Google): l'indirizzo non deve finire nei log.
 */
const log: unknown[][] = []
vi.mock('@/lib/logging/logger', async (originale) => ({
  ...(await originale<typeof import('@/lib/logging/logger')>()),
  logEvento: (...a: unknown[]) => { log.push(a) },
  logErrore: (...a: unknown[]) => { log.push(a) },
}))

const { inviaVisitaGoogle, segretoGoogle } = await import('@/lib/landing/google')
const { CONTENUTI } = await import('@/lib/landing/contenuti')

const BASE = { clientId: '1234567890.1700000000', sessione: '1765360000', sede: 'cesa', eta: 'nido' as const }

let rete: ReturnType<typeof vi.spyOn>
const finto = (r: Response | Error) => {
  rete = vi.spyOn(globalThis, 'fetch')
  if (r instanceof Error) rete.mockRejectedValue(r)
  else rete.mockResolvedValue(r)
}
const spedito = () => {
  const [url, init] = rete.mock.calls[0] as [string, RequestInit]
  return { url, init, corpo: JSON.parse(String(init.body)) }
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); log.length = 0 })

describe('segretoGoogle', () => {
  it('legge GA4_MP_SECRET; vuoto o assente → null', () => {
    vi.stubEnv('GA4_MP_SECRET', '  abc  ')
    expect(segretoGoogle()).toBe('abc')
    vi.stubEnv('GA4_MP_SECRET', '   ')
    expect(segretoGoogle()).toBeNull()
    vi.stubEnv('GA4_MP_SECRET', '')
    expect(segretoGoogle()).toBeNull()
  })
})

describe('inviaVisitaGoogle · visita_fissata', () => {
  it('indirizzo europeo e corpo fissati', async () => {
    finto(new Response(null, { status: 204 }))
    expect(await inviaVisitaGoogle(BASE, 'SEGRETO')).toBe(true)
    const { url, init, corpo } = spedito()
    expect(url).toBe(`https://region1.google-analytics.com/mp/collect?measurement_id=${CONTENUTI.googleId}&api_secret=SEGRETO`)
    expect(init.method).toBe('POST')
    expect(corpo).toEqual({
      client_id: '1234567890.1700000000',
      consent: { ad_user_data: 'GRANTED', ad_personalization: 'GRANTED' },
      events: [{
        name: 'visita_fissata',
        params: { session_id: '1765360000', engagement_time_msec: 1, sede: 'cesa', eta: 'nido' },
      }],
    })
  })

  it('senza sessione non c’è session_id; senza età non c’è eta', async () => {
    finto(new Response(null, { status: 204 }))
    await inviaVisitaGoogle({ clientId: BASE.clientId, sede: 'aversa' }, 'SEGRETO')
    expect(spedito().corpo.events[0].params).toEqual({ engagement_time_msec: 1, sede: 'aversa' })
  })

  it('con prova c’è debug_mode: 1', async () => {
    finto(new Response(null, { status: 204 }))
    await inviaVisitaGoogle({ ...BASE, prova: true }, 'SEGRETO')
    expect(spedito().corpo.events[0].params.debug_mode).toBe(1)
  })

  it('una rete giù dà false, senza lanciare', async () => {
    finto(new TypeError('fetch failed'))
    await expect(inviaVisitaGoogle(BASE, 'SEGRETO')).resolves.toBe(false)
  })

  it('una risposta 500 dà false, senza lanciare', async () => {
    finto(new Response('guasto', { status: 500 }))
    await expect(inviaVisitaGoogle(BASE, 'SEGRETO')).resolves.toBe(false)
  })

  it('il segreto non finisce in nessuna riga dei log, né con successo né con guasto', async () => {
    finto(new Response(null, { status: 204 }))
    await inviaVisitaGoogle(BASE, 'SEGRETO-DA-NON-VEDERE')
    vi.restoreAllMocks()
    finto(new TypeError('fetch failed'))
    await inviaVisitaGoogle(BASE, 'SEGRETO-DA-NON-VEDERE')
    vi.restoreAllMocks()
    finto(new Response('guasto', { status: 500 }))
    await inviaVisitaGoogle(BASE, 'SEGRETO-DA-NON-VEDERE')
    const righe = JSON.stringify(log.map((a) => a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : x))))
    expect(righe).toContain('visita/google-visita')
    expect(righe).not.toContain('SEGRETO-DA-NON-VEDERE')
    expect(righe).not.toContain('api_secret')
  })
})
