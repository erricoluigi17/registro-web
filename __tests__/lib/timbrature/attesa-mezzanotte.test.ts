import { describe, it, expect } from 'vitest'
import { attesaMezzanotteMs } from '../../../e2e/helpers/mezzanotte'

// Calcolati a mano: attesa = (00:02:00 − adesso) in secondi + 10 s di margine, solo dalle 23:53:00 alle 00:01:59.
describe('attesa prima della mezzanotte di Roma (prova E2E delle timbrature)', () => {
  it.each([
    ['23:52:00 (fuori dalla finestra)', 23 * 60 + 52, 0, 0],
    ['23:52:59 (fuori dalla finestra)', 23 * 60 + 52, 59, 0],
    ['23:53:00 → 9 min + 10 s', 23 * 60 + 53, 0, 550_000],
    ['23:59:50 → 130 s + 10 s', 23 * 60 + 59, 50, 140_000],
    ['00:00:00 → 120 s + 10 s', 0, 0, 130_000],
    ['00:01:59 → 1 s + 10 s', 1, 59, 11_000],
    ['00:02:00 (già fuori)', 2, 0, 0],
    ['12:00:00', 12 * 60, 0, 0],
  ])('%s', (_nome, minuti, secondi, atteso) => {
    expect(attesaMezzanotteMs(minuti, secondi)).toBe(atteso)
  })
})
