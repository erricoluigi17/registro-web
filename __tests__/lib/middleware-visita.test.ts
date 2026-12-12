import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@supabase/ssr', async (originale) => {
  const ssr = await originale<typeof import('@supabase/ssr')>()
  return { ...ssr, createServerClient: vi.fn(ssr.createServerClient) }
})

/**
 * La pagina delle visite non ha sessione e non ne vuole: chi arriva da un annuncio non ha un account. Il middleware la
 * lascia passare SENZA costruire il client Supabase e senza chiamate di rete (chiavi di firma, rinnovo del token):
 * ogni millisecondo davanti alla prima risposta è un genitore in meno che vede la pagina su un telefono lento.
 */
let rete: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://progetto.invalid')
  rete = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ keys: [] }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('middleware · /visita', () => {
  it.each(['/visita', '/visita/grazie', '/visita/privacy'])('%s passa senza client Supabase e senza rete', async (percorso) => {
    const { middleware } = await import('@/middleware')
    const { createServerClient } = await import('@supabase/ssr')
    const passaggio = await middleware(new NextRequest('https://app.invalid' + percorso + '?sede=cesa'))
    expect(passaggio.headers.get('x-middleware-next')).toBe('1')
    expect(passaggio.status).toBe(200)
    expect(createServerClient).not.toHaveBeenCalled()
    expect(rete).not.toHaveBeenCalled()
  })

  it('un percorso che le somiglia passa dal controllo come gli altri', async () => {
    const { middleware } = await import('@/middleware')
    const { createServerClient } = await import('@supabase/ssr')
    const passaggio = await middleware(new NextRequest('https://app.invalid/visitatori'))
    expect(createServerClient).toHaveBeenCalled()
    expect(passaggio.status).toBe(307)
  })
})
