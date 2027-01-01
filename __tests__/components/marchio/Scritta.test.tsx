import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { Scritta, ScrittaCheSiRiempie } from '@/components/marchio/Scritta'
import { LETTERE } from '@/lib/marchio/logo'
import { SCENE, type Scena } from '@/lib/marchio/scritta'

type Finta = { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn>; playState: string }
let fatte: Finta[] = []
let vedi: (si: boolean) => void = () => {}
const animate = vi.fn(() => {
  const a: Finta = {
    playState: 'running',
    play: vi.fn(() => { a.playState = 'running' }),
    pause: vi.fn(() => { a.playState = 'paused' }),
    cancel: vi.fn(),
  }
  fatte.push(a)
  return a
})
const proto = Element.prototype as unknown as { animate?: unknown }
const primaMatch = window.matchMedia

function menoMovimento(si: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: si && q.includes('reduced-motion'), media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia
}
const nascondi = (si: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => si })
  document.dispatchEvent(new Event('visibilitychange'))
}
const strati = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-lettera]')]
const TUTTE: Scena[] = ['fatto', 'cerca', 'inciampo', 'persa']

beforeEach(() => {
  fatte = []
  animate.mockClear()
  proto.animate = animate
  menoMovimento(false)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (v: { isIntersecting: boolean }[]) => void) { vedi = (si) => cb([{ isIntersecting: si }]) }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => {
  delete proto.animate
  window.matchMedia = primaMatch
  nascondi(false)
  vi.unstubAllGlobals()
})

describe('Scritta', () => {
  it.each(TUTTE)('%s: i nove tracciati sono quelli ufficiali, muti per chi ascolta', (scena) => {
    const { container } = render(<Scritta scena={scena} />)
    const radice = container.querySelector(`[data-scritta="${scena}"]`)!
    expect(radice).toHaveAttribute('aria-hidden', 'true')
    expect(strati(container)).toHaveLength(9)
    const disegni = strati(container).map((s) => s.querySelector('path')!.getAttribute('d')!)
    // Nella ricerca il puntino della prima «i» sta in uno strato suo: gambo e puntino, rimessi insieme, sono la lettera.
    if (scena === 'cerca') disegni[2] += container.querySelector('[data-extra] path')!.getAttribute('d')!
    expect(disegni).toEqual([...LETTERE])
  })

  it('prima di partire la spunta di «Fatto» non si vede', () => {
    const { container } = render(<Scritta scena="fatto" />)
    expect(container.querySelector<HTMLElement>('[data-extra]')!.style.opacity).toBe('0')
  })

  it('riduci movimento: nessuna animazione, posa finale già applicata', () => {
    menoMovimento(true)
    const { container } = render(<Scritta scena="fatto" />)
    act(() => vedi(true))
    expect(animate).not.toHaveBeenCalled()
    expect(strati(container)[4].style.opacity).toBe('0')
    expect(strati(container)[4].style.transform).toBe(SCENE.fatto.lettere(4, 1.3).transform)
    expect(container.querySelector<HTMLElement>('[data-extra]')!.style.opacity).toBe('1')
  })

  it('parte quando si vede, va una volta sola, si ferma fuori schermo e in secondo piano', () => {
    render(<Scritta scena="inciampo" />)
    expect(animate).not.toHaveBeenCalled()
    act(() => vedi(true))
    expect(fatte).toHaveLength(9)
    expect(animate.mock.calls.every((c) => (c as unknown as [unknown, { iterations: number }])[1].iterations === 1)).toBe(true)
    act(() => vedi(false))
    expect(fatte.every((a) => a.playState === 'paused')).toBe(true)
    act(() => vedi(true))
    act(() => nascondi(true))
    expect(fatte.every((a) => a.playState === 'paused')).toBe(true)
    act(() => nascondi(false))
    expect(fatte.every((a) => a.playState === 'running')).toBe(true)
  })

  it('smontata non lascia animazioni vive', () => {
    const { unmount } = render(<Scritta scena="cerca" />)
    act(() => vedi(true))
    unmount()
    expect(fatte.length).toBe(10)
    expect(fatte.every((a) => a.cancel.mock.calls.length > 0)).toBe(true)
  })

  it('la larghezza la decide chi la usa', () => {
    const { container } = render(<Scritta scena="persa" className="w-24" />)
    expect(container.querySelector('[data-scritta]')).toHaveClass('w-24')
    expect(container.querySelector('[data-scritta]')).not.toHaveClass('w-40')
  })
})

describe('ScrittaCheSiRiempie', () => {
  const parte = (c: HTMLElement, nome: 'maschera' | 'giallo') =>
    c.querySelector<HTMLElement>(`[data-riempie="${nome}"]`)!.style.transform

  it.each([[0, -100], [40, -60], [100, 0]])('percentuale %i: la parte gialla è spostata di %i centesimi', (valore, spostata) => {
    const { container } = render(<ScrittaCheSiRiempie percentuale={valore} />)
    expect(parte(container, 'maschera')).toBe(`translateX(${spostata}%)`)
    // Il disegno dentro la maschera torna indietro di altrettanto: la scritta sta ferma e si scopre.
    expect(parte(container, 'giallo')).toBe(`translateX(${-spostata}%)`)
  })

  it('se la percentuale torna indietro, la scritta non si svuota', () => {
    const { container, rerender } = render(<ScrittaCheSiRiempie percentuale={40} />)
    rerender(<ScrittaCheSiRiempie percentuale={30} />)
    expect(parte(container, 'maschera')).toBe('translateX(-60%)')
    rerender(<ScrittaCheSiRiempie percentuale={Number.NaN} />)
    expect(parte(container, 'maschera')).toBe('translateX(-60%)')
    rerender(<ScrittaCheSiRiempie percentuale={55} />)
    expect(parte(container, 'maschera')).toBe('translateX(-45%)')
  })

  it.each([[Number.NaN, -100], [-5, -100], [130, 0]])('un numero che non ha senso (%d) non si inventa', (valore, spostata) => {
    const { container } = render(<ScrittaCheSiRiempie percentuale={valore} />)
    expect(parte(container, 'maschera')).toBe(`translateX(${spostata}%)`)
  })

  it('due volte i nove tracciati ufficiali, muti per chi ascolta', () => {
    const { container } = render(<ScrittaCheSiRiempie percentuale={10} />)
    expect(container.querySelector('[data-scritta="riempie"]')).toHaveAttribute('aria-hidden', 'true')
    expect([...container.querySelectorAll('path')].map((p) => p.getAttribute('d'))).toEqual([...LETTERE, ...LETTERE])
  })
})
