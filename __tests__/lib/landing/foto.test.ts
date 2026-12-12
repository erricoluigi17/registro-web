import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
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
      // 240 KB e non 200: il giardino di Aversa, a 1200 px, ha tanto dettaglio (foglie) e sta sui 210 KB anche a
      // qualità 56. Si carica solo quando si arriva a vederlo.
      expect(statSync(percorso).size).toBeLessThan(240 * 1024)
    }
  })

  it('i nomi dei file sono quelli della regola, senza nomi di persone', () => {
    for (const f of FOTO_DELLA_PAGINA) expect(f.file).toMatch(/^kidville-[a-z0-9-]+$/)
  })

  it('nessuna foto in cartella che la pagina non usa (e nessuna stanza coi disegni Disney)', () => {
    const usate = new Set(FOTO_DELLA_PAGINA.flatMap((f) => [480, 640, 828, 1200].map((w) => `${f.file}-${w}.webp`)))
    const inCartella = readdirSync(join(PUBBLICA, 'visita', 'foto')).filter((f) => f.endsWith('.webp'))
    expect(inCartella.filter((f) => !usate.has(f))).toEqual([])
    expect(inCartella.join(' ')).not.toMatch(/toy-story|peter-pan|dumbo/)
  })

  it.each(FOTO_DELLA_PAGINA.map((f) => [f.file, f]))('%s: le misure dichiarate hanno la forma del file', async (_, f) => {
    // Le misure finiscono negli attributi width/height dell'immagine: se il file è stato ritagliato e le misure no, il
    // telefono riserva un riquadro della forma sbagliata e la pagina salta mentre carica.
    const { width, height } = await sharp(join(PUBBLICA, 'visita', 'foto', `${f.file}-1200.webp`)).metadata()
    expect(Math.abs(width! / height! - f.larghezza / f.altezza)).toBeLessThan(0.01)
  })

  // Le stanze con pupazzi o disegni Disney (Paperino sul muro e pupazzi sulla vasca della sala gioco di Giugliano,
  // pupazzi sui materassini della nanna, il Topolino di peluche nella sala del nido di Cesa) escono ritagliate da
  // `scripts/landing-foto.mjs`: se qualcuno rigenera le foto senza ritaglio, il file torna grande e qui si vede.
  it.each([
    ['kidville-giugliano-nido-sala-gioco', 940, 782],
    ['kidville-giugliano-nido-sala-gioco-2', 740, 1160],
    ['kidville-giugliano-nido-stanza-nanna', 1164, 727],
    ['kidville-cesa-nido-sala-volte', 1200, 960],
  ])('%s: esce ritagliata, senza pupazzi né disegni Disney', async (file, larghezza, altezza) => {
    const { width, height } = await sharp(join(PUBBLICA, 'visita', 'foto', `${file}-1200.webp`)).metadata()
    expect([width, height]).toEqual([larghezza, altezza])
  })

  it('la foto grande di «Perché scegliere Kidville» è in 4:5, come l’ha scelta il titolare; la fascia è tutta quadrata', () => {
    // Un 16:10 di quel fotogramma lascerebbe fuori metà di quello che il titolare ha visto (la tela, la mano, il viso).
    expect(CONTENUTI.perche.foto.larghezza / CONTENUTI.perche.foto.altezza).toBeCloseTo(4 / 5, 3)
    for (const b of CONTENUTI.fotoBambini) expect(b.foto.larghezza, b.foto.file).toBe(b.foto.altezza)
  })

  it('le righe sotto le foto dei bambini sono quelle viste dal titolare: niente punto finale', () => {
    expect(CONTENUTI.fotoBambini).toHaveLength(6)
    for (const b of CONTENUTI.fotoBambini) expect(b.riga).not.toMatch(/[.]$/)
  })

  it('le immagini del primo schermo sono leggere: logo, Sindaco e casette insieme sotto i 60 KB', () => {
    const peso = ['logo-giallo.webp', 'sindaco.webp', 'casette.webp'].reduce((n, f) => n + statSync(join(PUBBLICA, 'visita', f)).size, 0)
    expect(peso).toBeLessThan(60 * 1024)
  })

  it('marchio, icone, caratteri, video e anteprima per WhatsApp ci sono', () => {
    const file = [
      'foto/anteprima.jpg', 'icona-32.png', 'logo-giallo.webp', 'sindaco.webp', 'casette.webp', 'casette-larga.webp',
      'video-kidville.mp4', 'video-kidville.webp',
      'barlow-condensed-400.woff2', 'barlow-condensed-700.woff2', 'barlow-condensed-800.woff2', 'maven-pro.woff2',
      ...new Set([...CONTENUTI.perche.punti, ...CONTENUTI.laboratori.elenco].map((x) => `icone/${x.icona}.webp`)),
    ]
    for (const f of file) expect(existsSync(join(PUBBLICA, 'visita', f)), f).toBe(true)
  })

  it('il logo giallo vecchio con la scritta nascosta non c’è', () => {
    expect(existsSync(join(PUBBLICA, 'visita', 'logo.webp'))).toBe(false)
    expect(existsSync(join(PUBBLICA, 'visita', '22_logo_yellow.png'))).toBe(false)
  })
})
