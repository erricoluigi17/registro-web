import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTENUTI, FOTO_DELLA_PAGINA } from '@/lib/landing/contenuti'

/**
 * Le foto della pagina sono file in `public/visita/foto`, prodotti da `scripts/landing-foto.mjs`. Una foto nominata
 * nei contenuti e mai prodotta è un riquadro vuoto sul telefono di un genitore: qui si controlla che ci siano tutte,
 * nelle tre larghezze, e che pesino quanto ci si aspetta da un WebP.
 */
const PUBBLICA = join(process.cwd(), 'public')

describe('foto della pagina /visita', () => {
  it('le foto ci sono (se l’elenco fosse vuoto, la prova non guarderebbe niente)', () => {
    expect(FOTO_DELLA_PAGINA.length).toBeGreaterThan(20)
  })

  it.each(FOTO_DELLA_PAGINA.map((f) => [f.file]))('%s: quattro larghezze in WebP', (file) => {
    for (const w of [480, 640, 828, 1200]) {
      const percorso = join(PUBBLICA, 'visita', 'foto', `${file}-${w}.webp`)
      expect(existsSync(percorso), percorso).toBe(true)
      const testa = readFileSync(percorso).subarray(0, 12)
      expect(testa.subarray(0, 4).toString('latin1') + testa.subarray(8, 12).toString('latin1')).toBe('RIFFWEBP')
      // 240 KB e non 200: il giardino di Aversa e la foto di gruppo del personale, a 1200 px, hanno tanto dettaglio
      // (foglie, venti facce) e stanno sui 210 KB anche a qualità 56. Si caricano solo quando si arriva a vederle.
      expect(statSync(percorso).size).toBeLessThan(240 * 1024)
    }
  })

  it('i nomi dei file sono quelli della regola, senza nomi di persone', () => {
    for (const f of FOTO_DELLA_PAGINA) expect(f.file).toMatch(/^kidville-[a-z0-9-]+$/)
  })

  it('la prima foto è leggera: è quella che decide quando appare la pagina', () => {
    expect(statSync(join(PUBBLICA, 'visita', 'foto', `${CONTENUTI.hero.file}-828.webp`)).size).toBeLessThan(60 * 1024)
  })

  it('anteprima per WhatsApp, logo e font ci sono', () => {
    for (const f of ['visita/foto/anteprima.jpg', 'visita/logo.webp', 'visita/barlow-700.woff2', 'visita/icona-32.png']) {
      expect(existsSync(join(PUBBLICA, f)), f).toBe(true)
    }
  })
})
