import { describe, it, expect, vi, beforeEach } from 'vitest'

// =============================================================================
// POST /api/gallery/programmate/cron — il giro che fa uscire i contenuti programmati.
//  - 401 senza `x-cron-secret` (e NIENTE grido sul POST anonimo); 401 col segreto sbagliato, CON riga `error`;
//  - giro riuscito: 200 e il battito `ok` con i conteggi; giro fallito: 500 e MAI il battito `ok`;
//  - `maxDuration` 60 (il giro SQL chiama con timeout 60000: lo tiene fermo anche `cron-max-duration`).
// =============================================================================

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => ({ ...log, EVENTI_PERSISTITI: new Set(['galleria', 'cron']) }))

const giro = vi.hoisted(() => ({
  eseguiGiroProgrammate: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
}))
vi.mock('@/lib/gallery/programmate', async (importOriginale) => ({
  ...(await importOriginale<typeof import('@/lib/gallery/programmate')>()),
  eseguiGiroProgrammate: (...a: unknown[]) => giro.eseguiGiroProgrammate(...a),
}))

const supa = vi.hoisted(() => ({ createAdminClient: vi.fn(), createClient: vi.fn() }))
vi.mock('@/lib/supabase/server-client', () => supa)

import { POST, maxDuration } from '@/app/api/gallery/programmate/cron/route'

const SEGRETO = 'test-secret'
function req(secret?: string, body: unknown = {}): Request {
  return new Request('http://localhost/api/gallery/programmate/cron', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-cron-secret': secret } : {}) },
    body: JSON.stringify(body),
  })
}
const battiti = () => log.logEvento.mock.calls
  .filter((c) => c[0] === 'cron' && c[1] === 'info' && (c[2] as Record<string, unknown>).esito === 'ok')
  .map((c) => c[2] as Record<string, unknown>)

beforeEach(() => {
  log.logEvento.mockReset(); log.logErrore.mockReset()
  giro.eseguiGiroProgrammate.mockReset()
  supa.createAdminClient.mockReset().mockResolvedValue({ finto: true })
  vi.stubEnv('CRON_SECRET', SEGRETO)
})

describe('gallery/programmate/cron — gate x-cron-secret', () => {
  it('401 senza header, nessun giro e NESSUN grido sul POST anonimo', async () => {
    const res = await POST(req())
    expect(res.status).toBe(401)
    expect(log.logEvento.mock.calls.filter((c) => c[1] === 'error')).toHaveLength(0)
    expect(giro.eseguiGiroProgrammate).not.toHaveBeenCalled()
  })

  it('401 con segreto sbagliato, nessun giro e SI logga `error` `secret-errato`', async () => {
    const res = await POST(req('sbagliato'))
    expect(res.status).toBe(401)
    expect(log.logEvento).toHaveBeenCalledWith('cron', 'error', expect.objectContaining({ operazione: 'galleria-programmate', esito: 'secret-errato' }))
    expect(giro.eseguiGiroProgrammate).not.toHaveBeenCalled()
  })

  it('senza `CRON_SECRET` configurato nessun header passa', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await POST(req('qualsiasi'))).status).toBe(401)
    expect(giro.eseguiGiroProgrammate).not.toHaveBeenCalled()
  })
})

describe('gallery/programmate/cron — il giro', () => {
  it('giro riuscito: 200 e il battito `ok` con i conteggi e i millisecondi', async () => {
    giro.eseguiGiroProgrammate.mockResolvedValue({ ok: true, usciti: 3, trattenuti: 1, annunciati: 2, annunciFalliti: 0 })
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, usciti: 3, trattenuti: 1, annunciati: 2, annunci_falliti: 0 })
    expect(giro.eseguiGiroProgrammate).toHaveBeenCalledTimes(1)
    const b = battiti()
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ operazione: 'galleria-programmate', esito: 'ok', usciti: 3, trattenuti: 1, annunciati: 2, annunci_falliti: 0 })
    expect(typeof b[0].ms).toBe('number')
  })

  it('un giro senza niente da fare resta un successo, e batte comunque', async () => {
    giro.eseguiGiroProgrammate.mockResolvedValue({ ok: true, usciti: 0, trattenuti: 0, annunciati: 0, annunciFalliti: 0 })
    expect((await POST(req(SEGRETO))).status).toBe(200)
    expect(battiti()).toHaveLength(1)
  })

  it('giro fallito: 500 e NESSUN battito `ok`', async () => {
    giro.eseguiGiroProgrammate.mockResolvedValue({ ok: false })
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(500)
    expect(battiti()).toHaveLength(0)
  })

  it('un’eccezione imprevista: 500, `logErrore` e nessun battito `ok`', async () => {
    giro.eseguiGiroProgrammate.mockRejectedValue(new Error('esploso'))
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(500)
    expect(log.logErrore).toHaveBeenCalledWith(expect.objectContaining({ operazione: 'galleria-programmate', stato: 500 }), expect.any(Error))
    expect(battiti()).toHaveLength(0)
  })

  it('il corpo deve essere un oggetto: un array è un 400 e il giro non parte', async () => {
    const res = await POST(req(SEGRETO, [1, 2]))
    expect(res.status).toBe(400)
    expect(giro.eseguiGiroProgrammate).not.toHaveBeenCalled()
  })

  it('`maxDuration` è 60 (il giro SQL chiama con timeout 60000)', () => {
    expect(maxDuration).toBe(60)
  })
})
