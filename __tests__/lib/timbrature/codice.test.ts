import { createHmac } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { codiceSchermo, codiceValido, finestraDi, PREFISSO_QR } from '@/lib/timbrature/codice'
import { PREFISSO_QR as DA_COSTANTI } from '@/lib/timbrature/costanti'

const S = 'segreto-di-prova'
const T0 = new Date('2027-03-26T07:00:00Z') // 08:00:00 di Roma, allineato alle finestre di 10 e 20 s
const dopo = (s: number) => new Date(T0.getTime() + s * 1000)

describe('codici a rotazione', () => {
  it('finestraDi = floor(epoca / secondi)', () => {
    expect(finestraDi(10, new Date(10_000))).toBe(1)
    expect(finestraDi(10, new Date(19_999))).toBe(1)
    expect(finestraDi(20, new Date(40_000))).toBe(2)
  })

  it('forma dei codici: 6 cifre (con zeri davanti) e 16 caratteri base64url', () => {
    for (let f = 0; f < 200; f++) {
      expect(codiceSchermo(S, 'cifre', f)).toMatch(/^\d{6}$/)
      expect(codiceSchermo(S, 'qr', f)).toMatch(/^[A-Za-z0-9_-]{16}$/)
    }
    expect(PREFISSO_QR).toBe('KVT1:')
  })

  it('QR (10 s) emesso alle 08:00:00: valido alle 08:00:19, rifiutato alle 08:00:20', () => {
    const c = codiceSchermo(S, 'qr', finestraDi(10, T0))
    expect(codiceValido(S, 'qr', c, 10, dopo(0))).toBe(true)
    expect(codiceValido(S, 'qr', c, 10, dopo(19))).toBe(true)
    expect(codiceValido(S, 'qr', c, 10, dopo(20))).toBe(false)
  })

  it('cifre (20 s) emesse alle 08:00:00: valide alle 08:00:39, rifiutate alle 08:00:40', () => {
    const c = codiceSchermo(S, 'cifre', finestraDi(20, T0))
    expect(codiceValido(S, 'cifre', c, 20, dopo(39))).toBe(true)
    expect(codiceValido(S, 'cifre', c, 20, dopo(40))).toBe(false)
  })

  it('il codice di una finestra futura non vale', () => {
    const c = codiceSchermo(S, 'qr', finestraDi(10, T0) + 1)
    expect(codiceValido(S, 'qr', c, 10, T0)).toBe(false)
  })

  it('cifre sul canale qr, vuoto e stringa lunghissima: rifiutati senza eccezioni', () => {
    const cifre = codiceSchermo(S, 'cifre', finestraDi(10, T0))
    expect(codiceValido(S, 'qr', cifre, 10, T0)).toBe(false)
    expect(codiceValido(S, 'qr', '', 10, T0)).toBe(false)
    expect(codiceValido(S, 'cifre', '', 20, T0)).toBe(false)
    expect(codiceValido(S, 'qr', 'x'.repeat(100_000), 10, T0)).toBe(false)
    expect(codiceValido(S, 'qr', undefined as unknown as string, 10, T0)).toBe(false)
  })

  it('il codice giusto di un altro segreto è rifiutato', () => {
    const altro = codiceSchermo('altro-segreto', 'qr', finestraDi(10, T0))
    expect(codiceValido(S, 'qr', altro, 10, T0)).toBe(false)
  })

  it('le cifre coincidono con un HMAC RFC 4226 calcolato a parte, canale incluso', () => {
    const f = 12345
    const h = createHmac('sha256', S).update(`cifre:${f}`).digest()
    const o = h[h.length - 1] & 0xf
    const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
    expect(codiceSchermo(S, 'cifre', f)).toBe(String(n % 1_000_000).padStart(6, '0'))
    expect(codiceSchermo(S, 'qr', f)).toBe(createHmac('sha256', S).update(`qr:${f}`).digest('base64url').slice(0, 16))
  })

  it('PREFISSO_QR è ri-esportato da costanti.ts', () => {
    expect(PREFISSO_QR).toBe(DA_COSTANTI)
  })
})
