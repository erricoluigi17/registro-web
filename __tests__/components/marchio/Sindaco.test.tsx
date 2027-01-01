import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { Sindaco } from '@/components/marchio/Sindaco'
import { logClient } from '@/lib/logging/client'

vi.mock('@/lib/logging/client', async (orig) => ({ ...(await orig<object>()), logClient: vi.fn() }))

type Finta = { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn>; playState: string }
let fatte: Finta[] = []
let vedi: (si: boolean) => void = () => {}
const animate = vi.fn(() => {
  const a: Finta = {
    playState: 'running',
    play: vi.fn(() => { a.playState = 'running' }),
    // Come nel browser: anche un'animazione FINITA, se la si mette in pausa, diventa `paused`, e il
    // `play()` dopo la fa ripartire da zero.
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
const pronte = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })

beforeEach(() => {
  fatte = []
  animate.mockClear()
  vi.mocked(logClient).mockClear()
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

describe('Sindaco', () => {
  it('monta i quattro pezzi nell’ordine giusto, muti per chi ascolta', () => {
    const { container } = render(<Sindaco gesto="saluto" />)
    const img = [...container.querySelectorAll('img')]
    expect([...container.querySelectorAll('[data-pezzo]')].map((p) => p.getAttribute('data-pezzo'))).toEqual(['mano', 'braccio', 'corpo', 'testa'])
    // Un file solo: con quattro, su rete lenta il corpo arrivava prima della testa.
    expect(img.map((i) => i.getAttribute('src'))).toEqual(Array(4).fill('/marchio/sindaco.webp'))
    expect(img.every((i) => i.getAttribute('alt') === '')).toBe(true)
    expect(container.querySelector('[data-sindaco="saluto"]')).toHaveAttribute('aria-hidden', 'true')
  })

  it('un pezzo che non arriva: torna la foto di oggi, e lo si scrive una volta sola', () => {
    const { container } = render(<Sindaco gesto="saluto" />)
    const [mano, , , testa] = container.querySelectorAll('img')
    act(() => { fireEvent.error(testa); fireEvent.error(mano) })
    const img = container.querySelectorAll('img')
    expect(img).toHaveLength(1)
    expect(img[0]).toHaveAttribute('src', '/mascot-hero.png')
    expect(logClient).toHaveBeenCalledTimes(1)
    expect(logClient).toHaveBeenCalledWith(expect.objectContaining({ livello: 'warn', evento: 'marchio' }))
  })

  it('riduci movimento: nessuna animazione, figura al suo posto', async () => {
    menoMovimento(true)
    const { container } = render(<Sindaco gesto="affaccio" />)
    await pronte()
    act(() => vedi(true))
    expect(animate).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLElement>('[data-figura]')!.style.transform).toContain('translate(0.000%,0.000%)')
  })

  it('parte quando si vede, si ferma fuori schermo e in secondo piano', async () => {
    render(<Sindaco gesto="saluto" />)
    await pronte()
    expect(animate).not.toHaveBeenCalled()
    act(() => vedi(true))
    expect(fatte.length).toBeGreaterThan(0)
    act(() => vedi(false))
    expect(fatte.every((a) => a.playState === 'paused')).toBe(true)
    act(() => vedi(true))
    expect(fatte.every((a) => a.playState === 'running')).toBe(true)
    act(() => nascondi(true))
    expect(fatte.every((a) => a.playState === 'paused')).toBe(true)
    act(() => nascondi(false))
    expect(fatte.every((a) => a.playState === 'running')).toBe(true)
  })

  it('chi ha già finito non rifà la scena quando si torna nell’app', async () => {
    render(<Sindaco gesto="marcia" />)
    await pronte()
    act(() => vedi(true))
    fatte.forEach((a) => { a.playState = 'finished' })
    const prima = fatte.map((a) => a.play.mock.calls.length)
    act(() => nascondi(true))
    act(() => nascondi(false))
    act(() => vedi(false))
    act(() => vedi(true))
    expect(fatte.every((a) => a.playState === 'finished')).toBe(true)
    expect(fatte.map((a) => a.play.mock.calls.length)).toEqual(prima)
  })

  it('smontato non lascia animazioni vive', async () => {
    const { unmount } = render(<Sindaco gesto="saluto" />)
    await pronte()
    act(() => vedi(true))
    unmount()
    expect(fatte.length).toBeGreaterThan(0)
    expect(fatte.every((a) => a.cancel.mock.calls.length > 0)).toBe(true)
  })
})
