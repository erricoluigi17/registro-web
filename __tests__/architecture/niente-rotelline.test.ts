// @vitest-environment node
/**
 * NIENTE ROTELLINE. Le attese di Kidville sono `Puntini` e `Scheletro` (`src/components/marchio/`):
 * una rotellina generica non deve tornare.
 *
 * Nessuna eccezione ammessa: le 199 di partenza sono state tolte tutte il 01/01/2027.
 *
 * Si legge il testo dei file, commenti compresi: anche un commento che nomina la classe conta.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const RADICE = process.cwd()
const ROTELLINA = /animate-spin|<Loader2/

function sorgenti(cartella: string, raccolti: string[] = []): string[] {
  for (const voce of fs.readdirSync(cartella, { withFileTypes: true })) {
    const percorso = path.join(cartella, voce.name)
    if (voce.isDirectory()) sorgenti(percorso, raccolti)
    else if (/\.(tsx?|css)$/.test(voce.name)) raccolti.push(percorso)
  }
  return raccolti
}

const letti = sorgenti(path.join(RADICE, 'src'))
const conRotellina = letti
  .filter((f) => ROTELLINA.test(fs.readFileSync(f, 'utf8')))
  .map((f) => path.relative(RADICE, f).split(path.sep).join('/'))
  .sort()

describe('niente rotelline', () => {
  it('legge davvero il codice (un controllo che non legge niente è sempre verde)', () => {
    expect(letti.length).toBeGreaterThanOrEqual(500)
  })

  it('riconosce le due forme di rotellina', () => {
    expect(ROTELLINA.test('<span className="animate-spin" />')).toBe(true)
    expect(ROTELLINA.test('<Loader2 size={16} />')).toBe(true)
    expect(ROTELLINA.test('<Puntini />')).toBe(false)
  })

  it('nessun file ha una rotellina: si usano Puntini o Scheletro', () => {
    expect(conRotellina).toEqual([])
  })
})
