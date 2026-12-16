import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { VERSIONE_INFORMATIVA } from '@/lib/timbrature/informativa'
import { VOCI_INFORMATIVA } from '@/lib/timbrature/informativa-testi'

/**
 * Il testo dell'informativa e la sua versione stanno insieme: chi l'ha letta rivede il testo nuovo solo se la versione
 * cambia. Se questo test è rosso hai cambiato il testo (it o en): alza `VERSIONE_INFORMATIVA` e aggiorna la coppia sotto.
 */
const ATTESA = { versione: '2026-12', impronta: 'c8e7feee2c272132f20a21bdf57e571642dddc79a6c3309dbc5488103161a175' }

function impronta(): string {
  const testi: string[] = []
  for (const lingua of ['it', 'en']) {
    const cat = JSON.parse(readFileSync(join(process.cwd(), 'messages', lingua, 'timbrature.json'), 'utf8')) as Record<string, string>
    for (const k of VOCI_INFORMATIVA) testi.push(cat[`insegnanteInformativa${k}`])
  }
  return createHash('sha256').update(testi.join('\n')).digest('hex')
}

describe('informativa timbrature: testo legato alla versione', () => {
  it('ogni voce esiste in italiano e in inglese', () => {
    for (const lingua of ['it', 'en']) {
      const cat = JSON.parse(readFileSync(join(process.cwd(), 'messages', lingua, 'timbrature.json'), 'utf8')) as Record<string, string>
      for (const k of VOCI_INFORMATIVA) expect(cat[`insegnanteInformativa${k}`], `${lingua}:${k}`).toBeTruthy()
    }
  })

  it('la versione e l’impronta del testo corrispondono: se cambi il testo, alza la versione', () => {
    expect({ versione: VERSIONE_INFORMATIVA, impronta: impronta() }).toEqual(ATTESA)
  })
})
