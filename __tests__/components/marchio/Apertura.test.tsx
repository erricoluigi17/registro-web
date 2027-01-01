import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stato = vi.hoisted(() => ({ nativa: true, barra: vi.fn(async () => {}) }))
vi.mock('@/lib/push/native-register', () => ({ isNativeApp: () => stato.nativa }))
vi.mock('@/lib/mobile/status-bar', () => ({ applicaStiloStatusBar: stato.barra }))

const OGGI = new Date('2027-01-01T08:00:00Z')
const primaMatch = window.matchMedia
const carica = async () => {
  vi.resetModules()
  const { Apertura } = await import('@/components/marchio/Apertura')
  const { accorciaApertura } = await import('@/lib/marchio/apertura')
  return { Apertura, accorciaApertura }
}
const scena = () => document.querySelector<HTMLElement>('div[data-apertura]')
const passa = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
/** L'immagine fissa se ne va: da qui parte il tempo. */
const via = () => act(() => { window.dispatchEvent(new Event('kv:splash-via')) })
const giaOggi = () => localStorage.setItem('kv:apertura-giorno', '2027-01-01')

beforeEach(() => {
  vi.useFakeTimers({ now: OGGI })
  stato.nativa = true
  stato.barra.mockClear()
  sessionStorage.clear()
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  window.matchMedia = primaMatch
  delete document.documentElement.dataset.apertura
})

describe('Apertura', () => {
  it('nel browser non disegna nulla, e l’HTML del server non la contiene mai', async () => {
    const { Apertura } = await carica()
    expect(renderToString(<Apertura />)).not.toContain('data-apertura')
    stato.nativa = false
    const web = await carica()
    render(<web.Apertura />)
    expect(scena()).toBeNull()
    expect(document.documentElement.dataset.apertura).toBeUndefined()
  })

  it('completa: in scena fino a 2,6 s, poi via e la barra di stato si aggiorna', async () => {
    const { Apertura } = await carica()
    render(<Apertura />)
    expect(scena()).toHaveAttribute('data-apertura', 'completa')
    expect(document.documentElement.dataset.apertura).toBe('completa')
    expect(document.querySelectorAll('[data-sindaco="apertura"]')).toHaveLength(1)
    expect(stato.barra).toHaveBeenCalledTimes(1) // icone scure sul crema
    via()
    passa(2599)
    expect(scena()).not.toBeNull()
    passa(1)
    expect(scena()).toBeNull()
    expect(document.documentElement.dataset.apertura).toBeUndefined()
    expect(stato.barra).toHaveBeenCalledTimes(2)
  })

  it('il Sindaco spunta dalla scritta con tutto il viso, come nel catalogo approvato', async () => {
    const { Apertura } = await carica()
    render(<Apertura />)
    const figura = document.querySelector<HTMLElement>('[data-sindaco="apertura"]')!.parentElement!
    // Larghezze di scritta fra il bordo alto della figura e il centro della scritta: sopra 0,9 si
    // vedono cappello, viso e mano; a 0,51 si vedeva solo il cappello.
    const sopra = -Number(/\* (-[\d.]+)/.exec(figura.style.marginTop)![1])
    expect(sopra).toBeCloseTo(1.007, 2)
  })

  it('veloce: via a 1,2 s', async () => {
    giaOggi()
    const { Apertura } = await carica()
    render(<Apertura />)
    expect(scena()).toHaveAttribute('data-apertura', 'veloce')
    via()
    passa(1199)
    expect(scena()).not.toBeNull()
    passa(1)
    expect(scena()).toBeNull()
  })

  it('se nessuno dice che l’immagine fissa è via, parte da sola: non resta mai appesa', async () => {
    giaOggi()
    const { Apertura } = await carica()
    render(<Apertura />)
    passa(800 + 1200)
    expect(scena()).toBeNull()
  })

  it('un tocco la chiude, e non arriva al pulsante che sta sotto', async () => {
    const { Apertura } = await carica()
    const sotto = vi.fn()
    render(<div onClick={sotto}><button onClick={sotto}>Paga</button><Apertura /></div>)
    via()
    passa(300)
    fireEvent.click(scena()!)
    expect(sotto).not.toHaveBeenCalled()
    expect(scena()).not.toBeNull() // si dissolve, e intanto assorbe il secondo tocco
    passa(200)
    expect(scena()).toBeNull()
  })

  it('toccata prima ancora di partire: se ne va e non lascia un velo invisibile sulla pagina', async () => {
    const { Apertura } = await carica()
    render(<Apertura />)
    fireEvent.click(scena()!)
    via()
    passa(200)
    expect(scena()).toBeNull()
  })

  it('chi tocca una notifica aspetta meno: la completa finisce a 1,2 s, o subito se è già oltre', async () => {
    const { Apertura, accorciaApertura } = await carica()
    const prima = render(<Apertura />)
    via()
    passa(300)
    act(() => accorciaApertura())
    passa(899)
    expect(scena()).not.toBeNull()
    passa(1)
    expect(scena()).toBeNull()
    prima.unmount()

    sessionStorage.clear(); localStorage.clear()
    const altra = await carica()
    render(<altra.Apertura />)
    via()
    passa(1500)
    act(() => altra.accorciaApertura())
    passa(200)
    expect(scena()).toBeNull()
  })

  it('riduci movimento: ferma, e via dopo 0,6 s', async () => {
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduced-motion'), media: q, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    })) as typeof window.matchMedia
    const { Apertura } = await carica()
    render(<Apertura />)
    via()
    passa(600)
    expect(scena()).toBeNull()
  })

  it('smontata e rimontata: non si ripete', async () => {
    const { Apertura } = await carica()
    const r = render(<Apertura />)
    via()
    passa(2600)
    r.unmount()
    render(<Apertura />)
    expect(scena()).toBeNull()
  })

  it('è muta per chi ascolta lo schermo e non nasconde la pagina', async () => {
    const { Apertura } = await carica()
    render(<><h1>Buongiorno</h1><Apertura /></>)
    expect(scena()).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('heading', { name: 'Buongiorno' })).toBeInTheDocument()
  })
})

describe('l’apertura è collegata davvero', () => {
  const senzaCommenti = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
  it('RootProviders la monta', () => {
    expect(senzaCommenti('src/components/providers/RootProviders.tsx')).toMatch(/<Apertura\s*\/>/)
  })
  it('il tocco su una notifica la accorcia, e chi toglie l’immagine fissa la fa partire', () => {
    expect(senzaCommenti('src/lib/mobile/native-shell.ts')).toMatch(/accorciaApertura\(\)[\s\S]{0,80}apriLinkNotifica\(url/)
    expect(senzaCommenti('src/lib/mobile/splash.ts')).toMatch(/kv:splash-via[\s\S]{0,200}SplashScreen\.hide/)
  })
})
