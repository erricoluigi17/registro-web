// @vitest-environment node
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { FOGLIO, GESTI, PEZZI, TELA } from '@/lib/marchio/sindaco'

/**
 * Il Sindaco animato dev'essere quello ufficiale, pixel per pixel: il titolare ha bocciato ogni
 * ricostruzione. Qui i quattro pezzi si rimontano fermi e si confrontano con una copia ridotta
 * dell'originale (`sindaco_3d.png`, che nel repository non c'è).
 */
const FILE = join(process.cwd(), 'public/marchio/sindaco.webp')
const L = 431
const A = 539
const ORDINE = ['mano', 'braccio', 'corpo', 'testa'] as const

async function suCrema(img: Buffer): Promise<Buffer> {
  return sharp(img).resize(L, A, { fit: 'fill' }).flatten({ background: '#FEF1E4' }).removeAlpha().raw().toBuffer()
}

async function scarto(spostaTesta = 0): Promise<number> {
  const pezzi = await Promise.all(ORDINE.map(async (nome) => {
    const [x, y, w, h] = PEZZI[nome]
    const [left, top, width, height] = FOGLIO.pezzi[nome]
    return {
      input: await sharp(await sharp(FILE).extract({ left, top, width, height }).png().toBuffer()).resize(Math.round(w), Math.round(h), { fit: 'fill' }).png().toBuffer(),
      left: Math.round(x) + (nome === 'testa' ? spostaTesta : 0),
      top: Math.round(y),
    }
  }))
  const montato = await sharp({ create: { width: TELA[0], height: TELA[1], channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(pezzi).png().toBuffer()
  const a = await suCrema(montato)
  const b = await suCrema(readFileSync(join(process.cwd(), '__tests__/fixtures/marchio/sindaco-rif.png')))
  let somma = 0
  for (let i = 0; i < a.length; i++) somma += Math.abs(a[i] - b[i])
  return somma / a.length
}

describe('il Sindaco è quello ufficiale', () => {
  it('rimontato, coincide con l’originale', async () => {
    expect(await scarto()).toBeLessThanOrEqual(1.5)
  })

  it('il confronto vede davvero: la testa spostata di 20 px lo fa fallire', async () => {
    expect(await scarto(20)).toBeGreaterThan(1.5)
  })

  it('i quattro pezzi insieme pesano meno di 70 KB, come la foto ferma di prima', () => {
    expect(statSync(FILE).size).toBeLessThanOrEqual(70_000)
  })

  it('le misure del foglio sono quelle vere', async () => {
    const { width, height } = await sharp(FILE).metadata()
    expect([width, height]).toEqual(FOGLIO.misura)
  })
})

describe('accesso: il Sindaco si vede anche prima che il programma sia pronto', () => {
  it('la posa di partenza, quella scritta dal server, è già in scena', () => {
    for (let t = 0; t <= GESTI.accesso.durata; t += 0.1) expect(GESTI.accesso.posa(t).sale).toBe(1)
  })
  it("l'entrata la fa il foglio di stile, e con «riduci movimento» non c'è", () => {
    const css = readFileSync(join(process.cwd(), 'src/app/auth/login/page.module.css'), 'utf8')
    expect(css).toMatch(/\.figura \{[^}]*animation: affaccia/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.figura \{\s*animation: none/)
  })
})
