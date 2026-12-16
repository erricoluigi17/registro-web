import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `tettoRaggiunto` è una LETTURA del tetto: dice se è pieno senza consumare. Si prova con il contatore condiviso (la
 * tabella `tetto_frequenza`) e, quando non risponde, con il ripiego in memoria — che lascia una riga di log.
 */
const h = vi.hoisted(() => ({
  riga: null as null | { colpi: string[] },
  errore: null as unknown,
  senzaClient: false,
  log: [] as string[],
  letture: 0,
  muta: false,
  campiLog: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => {
    if (h.senzaClient) throw new Error('niente client')
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => {
              h.letture++
              if (h.muta) return new Promise(() => {})
              return Promise.resolve({ data: h.riga, error: h.errore })
            },
          }),
        }),
      }),
      rpc: () => Promise.resolve({ data: null, error: { message: 'no' } }),
    }
  },
}))
vi.mock('@/lib/logging/logger', () => ({
  logEvento: (_a: string, _l: string, c: { esito?: string }) => {
    h.log.push(String(c.esito ?? ''))
    h.campiLog.push(c as Record<string, unknown>)
  },
  logErrore: (c: { operazione?: string }) => h.log.push(`errore:${c.operazione ?? ''}`),
  logOk: vi.fn(),
}))

import { rateLimit, resetRateLimit, tettoRaggiunto } from '@/lib/security/rate-limit'

const OPT = { limit: 3, windowMs: 3_600_000 }
const NOW = Date.parse('2026-11-10T10:00:00Z')
const colpi = (n: number) => Array.from({ length: n }, (_, i) => new Date(NOW - i * 1000).toISOString())

beforeEach(() => {
  resetRateLimit()
  h.riga = null
  h.errore = null
  h.senzaClient = false
  h.log = []
  h.letture = 0
  h.muta = false
  h.campiLog = []
})

describe('tettoRaggiunto', () => {
  it('con il contatore condiviso: pieno solo quando i colpi vivi sono almeno il limite, e non scrive niente', async () => {
    h.riga = { colpi: colpi(2) }
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(false)
    h.riga = { colpi: colpi(3) }
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(true)
    expect(h.letture).toBe(2)
  })

  it('i colpi fuori dalla finestra non contano', async () => {
    h.riga = { colpi: colpi(3).map((c) => new Date(Date.parse(c) - 2 * 3_600_000).toISOString()) }
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(false)
  })

  it('chiave mai usata: non è pieno', async () => {
    expect(await tettoRaggiunto('timbratura-rifiuti:nuovo', OPT, NOW)).toBe(false)
  })

  it('se il contatore condiviso non risponde ripiega sulla memoria e lascia una riga di log', async () => {
    h.senzaClient = true
    for (let i = 0; i < 3; i++) await rateLimit('timbratura-rifiuti:u', OPT, NOW)
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(true)
    expect(await tettoRaggiunto('timbratura-rifiuti:altro', OPT, NOW)).toBe(false)
    expect(h.log.length).toBeGreaterThan(0)
  })

  it('errore di lettura: ripiega sulla memoria e lo dice', async () => {
    h.errore = { code: 'XX000', message: 'guasto' }
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(false)
    expect(h.log.length).toBeGreaterThan(0)
  })

  it('l’errore di lettura ha un nome suo («lettura_errore»), non quello della scrittura («rpc_errore»)', async () => {
    h.errore = { code: 'XX000', message: 'guasto' }
    await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)
    expect(h.campiLog.some((c) => c.azione === 'lettura_errore')).toBe(true)
    expect(h.campiLog.some((c) => c.azione === 'rpc_errore')).toBe(false)
  })

  it('una lettura che non risponde ha il tetto di tempo della scrittura: ritorna entro ~1 s col ripiego in memoria e lo dice', async () => {
    h.muta = true
    const inizio = Date.now()
    expect(await tettoRaggiunto('timbratura-rifiuti:u', OPT, NOW)).toBe(false)
    expect(Date.now() - inizio).toBeLessThan(3000)
    expect(h.campiLog.some((c) => c.azione === 'lettura_scaduta')).toBe(true)
  })
})
