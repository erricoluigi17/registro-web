import { beforeEach, describe, expect, it, vi } from 'vitest'

// =============================================================================
// POST /api/timbrature/controllo/cron — l'avviso del mattino.
//  - 401 senza `x-cron-secret` (e NIENTE grido sul POST anonimo); 401 col segreto sbagliato, CON riga `error`;
//  - la presa: un giro in corso = niente secondo giro; la presa si rilascia sempre;
//  - giro riuscito: 200 e il battito `ok` a OGNI giro; giro fallito: 500 e MAI il battito `ok`;
//  - `maxDuration` 300 (il giro SQL chiama con timeout 300000: lo tiene fermo anche `cron-max-duration`).
// =============================================================================

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => ({ ...log, EVENTI_PERSISTITI: new Set(['cron']) }))

const giro = vi.hoisted(() => ({ eseguiControlloTimbrature: vi.fn<(...a: unknown[]) => Promise<unknown>>() }))
vi.mock('@/lib/timbrature/controllo', async (importOriginale) => ({
  ...(await importOriginale<typeof import('@/lib/timbrature/controllo')>()),
  eseguiControlloTimbrature: (...a: unknown[]) => giro.eseguiControlloTimbrature(...a),
}))

const push = vi.hoisted(() => ({ eseguiDispatch: vi.fn<(...a: unknown[]) => Promise<unknown>>() }))
vi.mock('@/lib/push/dispatch', () => push)

const presa = vi.hoisted(() => ({ prendiPresaCron: vi.fn(), rilasciaPresaCron: vi.fn() }))
vi.mock('@/lib/cron/presa', () => presa)

const supa = vi.hoisted(() => ({ createAdminClient: vi.fn(), createClient: vi.fn() }))
vi.mock('@/lib/supabase/server-client', () => supa)

import { POST, maxDuration } from '@/app/api/timbrature/controllo/cron/route'

const SEGRETO = 'test-secret'
function req(secret?: string, body: unknown = {}): Request {
  return new Request('http://localhost/api/timbrature/controllo/cron', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-cron-secret': secret } : {}) },
    body: JSON.stringify(body),
  })
}
const battiti = () =>
  log.logEvento.mock.calls
    .filter((c) => c[0] === 'cron' && c[1] === 'info' && (c[2] as Record<string, unknown>).esito === 'ok')
    .map((c) => c[2] as Record<string, unknown>)

beforeEach(() => {
  log.logEvento.mockReset()
  log.logErrore.mockReset()
  giro.eseguiControlloTimbrature.mockReset()
  push.eseguiDispatch.mockReset().mockResolvedValue({ stato: 200, data: { inviate: 1 } })
  presa.prendiPresaCron.mockReset().mockResolvedValue({ esito: 'presa', token: 'tok' })
  presa.rilasciaPresaCron.mockReset().mockResolvedValue(undefined)
  supa.createAdminClient.mockReset().mockResolvedValue({ finto: true })
  vi.stubEnv('CRON_SECRET', SEGRETO)
})

describe('timbrature/controllo/cron — gate x-cron-secret', () => {
  it('401 senza header, nessun giro e NESSUN grido sul POST anonimo', async () => {
    expect((await POST(req())).status).toBe(401)
    expect(log.logEvento.mock.calls.filter((c) => c[1] === 'error')).toHaveLength(0)
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
  })

  it('401 con segreto sbagliato, nessun giro e SI logga `error` `secret-errato`', async () => {
    expect((await POST(req('sbagliato'))).status).toBe(401)
    expect(log.logEvento).toHaveBeenCalledWith('cron', 'error', expect.objectContaining({ operazione: 'timbrature-controllo', esito: 'secret-errato' }))
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
    expect(presa.prendiPresaCron).not.toHaveBeenCalled()
  })

  it('senza `CRON_SECRET` configurato nessun header passa', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await POST(req('qualsiasi'))).status).toBe(401)
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
  })
})

describe('timbrature/controllo/cron — il giro', () => {
  it('giro riuscito: 200, il battito `ok` coi conteggi e la presa rilasciata', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: true, sedi: 3, avvisi: 1, promemoria: 4, nuovi: 5 })
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, sedi: 3, avvisi: 1, promemoria: 4 })
    const b = battiti()
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ operazione: 'timbrature-controllo', esito: 'ok', sedi: 3, avvisi: 1, promemoria: 4 })
    expect(typeof b[0].ms).toBe('number')
    expect(presa.rilasciaPresaCron).toHaveBeenCalledWith(expect.anything(), 'timbrature-controllo', 'tok')
  })

  it('un giro senza niente da dire batte comunque (senza il battito «nessun avviso» e «mai partito» sono uguali)', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: true, sedi: 0, avvisi: 0, promemoria: 0, nuovi: 0 })
    expect((await POST(req(SEGRETO))).status).toBe(200)
    expect(battiti()).toHaveLength(1)
  })

  it('con messaggi nuovi la push parte subito, sotto il nome suo, e prima di rilasciare la presa', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: true, sedi: 1, avvisi: 1, promemoria: 0, nuovi: 1 })
    await POST(req(SEGRETO))
    expect(push.eseguiDispatch).toHaveBeenCalledTimes(1)
    expect(push.eseguiDispatch).toHaveBeenCalledWith({ origine: 'timbrature' })
    expect(push.eseguiDispatch.mock.invocationCallOrder[0]).toBeLessThan(presa.rilasciaPresaCron.mock.invocationCallOrder[0])
  })

  it('senza messaggi nuovi (secondo giro, niente da dire) la push non parte', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: true, sedi: 1, avvisi: 0, promemoria: 0, nuovi: 0 })
    await POST(req(SEGRETO))
    expect(push.eseguiDispatch).not.toHaveBeenCalled()
  })

  it('la push risponde 500 (non lancia, restituisce uno stato): il giro resta ok, il guasto si registra', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: true, sedi: 1, avvisi: 1, promemoria: 0, nuovi: 1 })
    push.eseguiDispatch.mockResolvedValue({ stato: 500 })
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(200)
    expect(log.logEvento).toHaveBeenCalledWith('cron', 'warn', expect.objectContaining({ operazione: 'timbrature-controllo', esito: 'dispatch-non-riuscito', stato: 500 }))
    expect(battiti()).toHaveLength(1)
  })

  it('un altro giro è in corso: 200, niente secondo giro, niente rilascio', async () => {
    presa.prendiPresaCron.mockResolvedValue({ esito: 'altrui' })
    const res = await POST(req(SEGRETO))
    expect(res.status).toBe(200)
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
    expect(presa.rilasciaPresaCron).not.toHaveBeenCalled()
  })

  it('presa in guasto: 500 e nessun giro', async () => {
    presa.prendiPresaCron.mockResolvedValue({ esito: 'guasto' })
    expect((await POST(req(SEGRETO))).status).toBe(500)
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
  })

  it('giro fallito: 500, NESSUN battito `ok`, e la presa si rilascia lo stesso', async () => {
    giro.eseguiControlloTimbrature.mockResolvedValue({ ok: false, sedi: 0, avvisi: 0, promemoria: 0 })
    expect((await POST(req(SEGRETO))).status).toBe(500)
    expect(battiti()).toHaveLength(0)
    expect(presa.rilasciaPresaCron).toHaveBeenCalledTimes(1)
  })

  it('un’eccezione imprevista: 500, `logErrore`, nessun battito e presa rilasciata', async () => {
    giro.eseguiControlloTimbrature.mockRejectedValue(new Error('esploso'))
    expect((await POST(req(SEGRETO))).status).toBe(500)
    expect(log.logErrore).toHaveBeenCalledWith(expect.objectContaining({ operazione: 'timbrature-controllo', stato: 500 }), expect.any(Error))
    expect(battiti()).toHaveLength(0)
    expect(presa.rilasciaPresaCron).toHaveBeenCalledTimes(1)
  })

  it('il corpo deve essere un oggetto: un array è un 400 e il giro non parte', async () => {
    expect((await POST(req(SEGRETO, [1, 2]))).status).toBe(400)
    expect(giro.eseguiControlloTimbrature).not.toHaveBeenCalled()
  })

  it('`maxDuration` è 300 (il giro SQL chiama con timeout 300000; la route spedisce la push)', () => {
    expect(maxDuration).toBe(300)
  })
})
