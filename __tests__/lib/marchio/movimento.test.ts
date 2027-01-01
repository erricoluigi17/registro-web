import { describe, it, expect } from 'vitest'
import { anima, gobba, liscio, molla } from '@/lib/marchio/movimento'
import { GESTI, PEZZI, trasformazioni } from '@/lib/marchio/sindaco'

describe('movimento del marchio', () => {
  it('le curve partono e finiscono dove devono', () => {
    expect(liscio(0, 1, -1)).toBe(0)
    expect(liscio(0, 1, 2)).toBe(1)
    expect(gobba(0, 1, 0)).toBe(0)
    expect(gobba(0, 1, 0.5)).toBeCloseTo(1)
    expect(gobba(0, 1, 1)).toBe(0)
    expect(molla(0, 1, 0)).toBe(0)
    expect(molla(0, 1, 5)).toBe(1)
  })

  it('senza element.animate (jsdom, webview vecchi) non lancia e mostra la posa', () => {
    const e = document.createElement('div')
    const a = anima([[e, (t) => ({ opacity: t })]], 1)
    expect(() => a.parti()).not.toThrow()
    expect(e.style.opacity).toBe('1')
    a.vaiA(0.5)
    expect(e.style.opacity).toBe('0.5')
    expect(() => { a.pausa(); a.riprendi(); a.distruggi() }).not.toThrow()
  })
})

describe('pose del Sindaco', () => {
  it('testa e cappello sono un pezzo solo', () => {
    expect(Object.keys(PEZZI).sort()).toEqual(['braccio', 'corpo', 'mano', 'testa'])
  })

  it.each(Object.entries(GESTI))('%s: la testa non si rovescia mai', (_nome, g) => {
    for (let t = 0; t <= g.durata; t += 1 / 30) {
      const gradi = Number(/rotate\((-?[\d.]+)deg/.exec(trasformazioni(g.posa(t)).testa)![1])
      expect(Math.abs(gradi)).toBeLessThanOrEqual(5)
    }
  })

  it('cicla solo il saluto della home; tutti i gesti finiscono in vista', () => {
    const cicli = Object.entries(GESTI).filter(([, g]) => g.ciclo).map(([n]) => n).sort()
    expect(cicli).toEqual(['saluto'])
    for (const [nome, g] of Object.entries(GESTI)) {
      const fine = g.posa(g.durata)
      expect(fine.sale, nome).toBeCloseTo(1, 2)
      expect(fine.x, nome).toBeCloseTo(0, 2)
    }
  })

  it('il ciclo della home si richiude senza scatto', () => {
    const { posa, durata } = GESTI.saluto
    const inizio = posa(0)
    for (const [chiave, valore] of Object.entries(posa(durata))) {
      expect(valore, chiave).toBeCloseTo(inizio[chiave as keyof typeof inizio], 2)
    }
  })
})
