import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * LOCK · la pagina Timbrature si usa dal telefono, con un dito, alle 8:15: ogni controllo ha almeno 44 px di area di tocco.
 *
 * Come nasce: i pulsanti `size="sm"` di `Btn` sono alti 36 px e il controllo del Compito 6 li ha trovati sotto il minimo.
 * La correzione è UNA: la pagina non usa `Btn` direttamente ma `Bottone` (`min-h-[44px]`, testo che va a capo), e i campi
 * portano `min-h-[44px]`. Questo lock legge i sorgenti della pagina e fallisce se un controllo nuovo ne resta fuori.
 * Guarda il sorgente come TESTO, quindi si è assicurato di non essere cieco: se la cartella non ha almeno 8 file, o se
 * `Bottone` perde il minimo, fallisce anche lui.
 */
const CARTELLA = 'src/components/features/admin/timbrature'
const file = readdirSync(CARTELLA).filter((f) => f.endsWith('.tsx'))
const sorgenti = [
  ...file.map((f) => ({ nome: `${CARTELLA}/${f}`, testo: readFileSync(join(CARTELLA, f), 'utf8') })),
  { nome: 'pagina', testo: readFileSync('src/app/(dashboard)/admin/timbrature/page.tsx', 'utf8') },
]
/** Le righe di codice, senza i commenti: un lock che legge testo non deve immunizzarsi con i propri commenti. */
const righe = (t: string) => t.split('\n').filter((r) => !/^\s*(\/\/|\*|\/\*)/.test(r))

describe('Timbrature (admin): aree di tocco da 44 px', () => {
  it('il lock non è cieco: ci sono i file della pagina e Bottone porta il minimo', () => {
    expect(file.length).toBeGreaterThanOrEqual(8)
    const bottone = sorgenti.find((s) => s.nome.endsWith('Bottone.tsx'))!
    expect(bottone.testo).toContain('min-h-[44px]')
  })

  it('nessun file della pagina usa `Btn` direttamente, tranne `Bottone`', () => {
    for (const s of sorgenti.filter((x) => !x.nome.endsWith('Bottone.tsx'))) {
      const usi = righe(s.testo).filter((r) => /<Btn[\s>]/.test(r))
      expect(usi, s.nome).toEqual([])
    }
  })

  it('ogni <button>, <select> e <input> (checkbox compresi, dal loro <label>) dichiara min-h-[44px] o la costante dei campi', () => {
    const senza: string[] = []
    for (const s of sorgenti) {
      const r = righe(s.testo)
      r.forEach((riga, i) => {
        const ok = (txt: string) => txt.includes('min-h-[44px]') || txt.includes('CAMPO')
        if (/<(button|select)[\s>]/.test(riga) && !ok(r.slice(i, i + 3).join(' '))) senza.push(`${s.nome}: ${riga.trim().slice(0, 80)}`)
        if (/<input[\s>]/.test(riga)) {
          const checkbox = /type="checkbox"/.test(riga)
          // Il checkbox è piccolo di suo: l'area di tocco è quella del <label> che lo contiene (stessa riga o riga prima).
          const ambito = checkbox ? `${r[i - 1] ?? ''}${riga}` : r.slice(i, i + 3).join(' ')
          if (!ok(ambito)) senza.push(`${s.nome}: ${riga.trim().slice(0, 80)}`)
        }
      })
    }
    expect(senza).toEqual([])
  })

  it('la costante CAMPO, dove c\'è, porta davvero min-h-[44px] (altrimenti «usa CAMPO» non vorrebbe dire niente)', () => {
    const dichiarazioni = sorgenti.flatMap((s) => righe(s.testo).filter((r) => /^const CAMPO\b/.test(r)).map((r) => ({ nome: s.nome, r })))
    expect(dichiarazioni.length).toBeGreaterThan(0)
    for (const d of dichiarazioni) expect(d.r, d.nome).toContain('min-h-[44px]')
  })
})
