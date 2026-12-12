import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { scriptConsenso } from '@/lib/landing/script'

/**
 * Le espressioni regolari dello script del consenso vivono dentro un template di TypeScript: un `\d` scritto con una
 * barra sola arriva al browser come `d` (revisione finale del 10/12/2026). Qui si prendono COME LE RICEVE IL BROWSER.
 */
const script = scriptConsenso('1652256406137396', 'G-PQ6XBNW9GZ')
const regola = (prima: RegExp): RegExp => {
  const m = script.match(prima)
  expect(m, `non trovo ${prima} nello script`).not.toBeNull()
  return runInNewContext(m![1]) as RegExp
}

describe('scriptConsenso · le espressioni regolari arrivano intere al browser', () => {
  it('riconosce un _ga già scritto (dal vecchio sito o da Google): non lo riscrive con un id nuovo', () => {
    const ga = regola(/d\.cookie\.match\((\/\(\?:\^\|; \)_ga=.*?\/)\);if\(m\)return m\[1\]/)
    expect('kv_consenso=si; _ga=GA1.1.123456789.1700000000'.match(ga)?.[1]).toBe('123456789.1700000000')
    expect('_ga=GA1.2.987654321.1600000000; altro=1'.match(ga)?.[1]).toBe('987654321.1600000000')
    expect('_ga_PQ6XBNW9GZ=GS1.1.1700000000.1.0.1700000000.0.0.0'.match(ga)).toBeNull()
  })

  it('il dominio condiviso vale solo sugli indirizzi di kidville.it, non su chi finisce per «xkidvillexit»', () => {
    const dominio = regola(/\((\/[^/]*kidville[^/]*\/)\.test\(location\.hostname\)/)
    expect(dominio.test('www.kidville.it')).toBe(true)
    expect(dominio.test('kidville-q98y5i5th-kidville.vercel.app')).toBe(false)
    expect(dominio.test('wwwxkidvillexit')).toBe(false)
  })
})
