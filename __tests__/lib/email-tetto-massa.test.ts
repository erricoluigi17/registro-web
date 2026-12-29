import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ logEvento: vi.fn() }))

vi.mock('@/lib/logging/logger', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@/lib/logging/logger')>()
  return { ...vero, logEvento: h.logEvento }
})

import { pausaFraEmail, tettoMassaEmail } from '@/lib/email/ritmo'

// ─────────────────────────────────────────────────────────────────────────────
// IL TETTO DELLE EMAIL IN MASSA (piano gratuito di Resend, 100 al giorno)
//
// Senza `EMAIL_TETTO_MASSA_GIORNO` non cambia niente. Con la variabile, chi
// spedisce in massa si ferma al numero detto e il passo fra due email si allarga.
// ─────────────────────────────────────────────────────────────────────────────

const VAR = 'EMAIL_TETTO_MASSA_GIORNO'

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('tettoMassaEmail()', () => {
  it('variabile assente ⇒ nessun tetto, e nessun log', () => {
    vi.stubEnv(VAR, undefined)
    expect(tettoMassaEmail()).toBeNull()
    expect(h.logEvento).not.toHaveBeenCalled()
  })

  it.each(['', '   '])('variabile vuota (%j) ⇒ nessun tetto, e nessun log', (v) => {
    vi.stubEnv(VAR, v)
    expect(tettoMassaEmail()).toBeNull()
    expect(h.logEvento).not.toHaveBeenCalled()
  })

  it.each([['1', 1], ['55', 55], ['100', 100], [' 55 ', 55]])('%j ⇒ %d', (v, atteso) => {
    vi.stubEnv(VAR, v)
    expect(tettoMassaEmail()).toBe(atteso)
    expect(h.logEvento).not.toHaveBeenCalled()
  })

  it.each(['0', '101', '-5', '55.5', '1e2', '0x10', 'cinquanta', '55 email'])(
    'valore non valido (%j) ⇒ nessun tetto, e una riga `config` a `error`',
    (v) => {
      vi.stubEnv(VAR, v)
      expect(tettoMassaEmail()).toBeNull()
      expect(h.logEvento).toHaveBeenCalledTimes(1)
      expect(h.logEvento.mock.calls[0][0]).toBe('config')
      expect(h.logEvento.mock.calls[0][1]).toBe('error')
      expect(h.logEvento.mock.calls[0][2]).toMatchObject({ esito: 'tetto-email-non-valido' })
    },
  )
})

describe('pausaFraEmail() col tetto', () => {
  const dura = async (ms: number) => {
    vi.useFakeTimers()
    let finita = false
    const p = pausaFraEmail().then(() => { finita = true })
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(finita).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await p
    expect(finita).toBe(true)
  }

  it('tetto attivo ⇒ 550 ms (il piano gratuito regge meno richieste al secondo)', async () => {
    vi.stubEnv(VAR, '55')
    await dura(550)
  })

  it('tetto assente ⇒ 150 ms, come prima', async () => {
    vi.stubEnv(VAR, undefined)
    await dura(150)
  })

  it('valore non valido ⇒ 150 ms, e la pausa non ripete la riga di errore a ogni email', async () => {
    vi.stubEnv(VAR, 'tanti')
    await dura(150)
    expect(h.logEvento).not.toHaveBeenCalled()
  })
})
