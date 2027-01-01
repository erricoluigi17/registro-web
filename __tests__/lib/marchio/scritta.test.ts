import { describe, expect, it } from 'vitest'
import { LETTERE } from '@/lib/marchio/logo'
import type { Posato } from '@/lib/marchio/movimento'
import { GAMBO_I, PUNTINO_I, SCENE, type Scena } from '@/lib/marchio/scritta'

const TUTTE: Scena[] = ['fatto', 'cerca', 'inciampo', 'persa']
const LETTERA = LETTERE.map((_, i) => i)
const DURATE: Record<Scena, number> = { fatto: 1.3, cerca: 3.2, inciampo: 1.4, persa: 1.6 }

const istanti = (durata: number) => {
  const n = Math.round(durata * 30)
  return Array.from({ length: n + 1 }, (_, i) => (i / n) * durata)
}
/** I numeri di ogni funzione dentro `transform`, per nome. */
const funzioni = (transform = 'none') =>
  [...transform.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)].map(([, nome, dentro]) => ({
    nome,
    numeri: dentro.split(',').map((v) => parseFloat(v)),
  }))
const alSuoPosto = (p: Posato) =>
  funzioni(p.transform).every((f) => f.numeri.every((n) => Math.abs(n - (f.nome === 'scale' ? 1 : 0)) < 1e-3))

describe('le scene della scritta', () => {
  it.each(TUTTE)('%s: dura quanto scritto nel piano', (scena) => {
    expect(SCENE[scena].durata).toBe(DURATE[scena])
  })

  it.each(TUTTE)('%s: all’inizio la scritta è intera', (scena) => {
    for (const i of LETTERA) {
      const p = SCENE[scena].lettere(i, 0)
      expect(alSuoPosto(p), `lettera ${i}: ${p.transform}`).toBe(true)
      expect(p.opacity).toBe(1)
    }
  })

  it.each(TUTTE)('%s: numeri finiti a ogni posa, e solo transform e opacity', (scena) => {
    const { durata, lettere, extra } = SCENE[scena]
    for (const t of istanti(durata)) {
      for (const posato of [...LETTERA.map((i) => lettere(i, t)), ...(extra ? [extra(t)] : [])]) {
        // Le due chiavi sempre: cambiando scena non resta addosso lo stile di quella prima.
        expect(Object.keys(posato).sort()).toEqual(['opacity', 'transform'])
        expect(posato.transform).not.toMatch(/NaN|Infinity|e-/)
        expect(Number.isFinite(posato.opacity)).toBe(true)
        expect(posato.opacity).toBeGreaterThanOrEqual(0)
        expect(posato.opacity).toBeLessThanOrEqual(1)
      }
    }
  })

  it('fatto: si ferma con la «v» diventata spunta e le altre lettere chiare', () => {
    const { durata, lettere, extra } = SCENE.fatto
    expect(lettere(4, durata).opacity).toBe(0)
    expect(extra!(0).opacity).toBe(0)
    expect(extra!(durata).opacity).toBe(1)
    for (const i of LETTERA.filter((i) => i !== 4)) expect(lettere(i, durata).opacity).toBeCloseTo(0.16, 2)
  })

  it('cerca: si ferma con la scritta intera e il puntino di nuovo sulla «i»', () => {
    const { durata, lettere, extra } = SCENE.cerca
    for (const i of LETTERA) expect(alSuoPosto(lettere(i, durata))).toBe(true)
    expect(alSuoPosto(extra!(durata))).toBe(true)
    // A metà scena è in giro, e il disegno della «i» è spezzato in due senza ridisegnarlo.
    expect(alSuoPosto(extra!(1.2))).toBe(false)
    expect(GAMBO_I + PUNTINO_I).toBe(LETTERE[2])
  })

  it('inciampo: resta la «d» inclinata e le altre scostate', () => {
    const { durata, lettere } = SCENE.inciampo
    expect(funzioni(lettere(3, durata).transform)[0].numeri[0]).toBeGreaterThan(20)
    for (const i of [4, 5, 6, 7, 8]) expect(funzioni(lettere(i, durata).transform)[0].numeri[0]).toBeGreaterThan(2)
  })

  it('persa: si ferma con la «v» caduta di lato', () => {
    const { durata, lettere } = SCENE.persa
    const [sposta, ruota] = funzioni(lettere(4, durata).transform)
    expect(sposta.numeri[0]).toBeCloseTo(94, 1)
    expect(ruota.numeri[0]).toBeCloseTo(400, 1)
  })
})
