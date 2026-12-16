import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * LOCK · la scheda e il mese dell'insegnante si usano con un dito alle 8: ogni link, pulsante e `summary` scritto a mano ha
 * almeno 44 px di area di tocco (`min-h-[44px]`, oppure un'altezza fissa di 48 px o più). I `Btn` di taglia `lg` sono già alti.
 * Come il lock gemello della pagina admin, legge i sorgenti come TESTO e non è cieco: fallisce se non trova i controlli.
 */
const FILE = [
  'src/components/features/teacher/SchedaTimbratura.tsx',
  'src/app/(dashboard)/teacher/timbrature/page.tsx',
]
const righe = (t: string) => t.split('\n').filter((r) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(r))
const ok = (testo: string) => /min-h-\[44px\]|\bh-1[2-9]\b|\bh-16\b/.test(testo)

describe('Timbrature (insegnante): aree di tocco da 44 px', () => {
  const sorgenti = FILE.map((f) => ({ f, r: righe(readFileSync(f, 'utf8')) }))

  it('non è cieco: trova link, pulsanti e summary da controllare', () => {
    const n = sorgenti.reduce((t, s) => t + s.r.filter((x) => /<(Link|button|summary)[\s>]/.test(x)).length, 0)
    expect(n).toBeGreaterThanOrEqual(4)
  })

  it('ogni <Link>, <button> e <summary> dichiara la sua area di tocco', () => {
    const senza: string[] = []
    for (const { f, r } of sorgenti) {
      r.forEach((riga, i) => {
        if (/<(Link|button|summary)[\s>]/.test(riga) && !ok(r.slice(i, i + 4).join(' '))) senza.push(`${f}: ${riga.trim().slice(0, 80)}`)
      })
    }
    expect(senza).toEqual([])
  })
})
