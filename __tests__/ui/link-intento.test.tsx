/**
 * `LinkIntento` precarica solo quando l'utente mostra di voler aprire il link.
 *
 * ⚠️ Sotto vitest `next/link` risolve il Link del PAGES Router: l'app usa quello dell'App Router
 * (alias di build di Next). Qui lo si rimette al suo posto, e del `prefetch` che riceve si lascia
 * traccia in `data-prefetch`. Il Link sotto è quello VERO: registra l'ancora nel proprio
 * `IntersectionObserver` solo se il precaricamento è acceso, ed è quello che si guarda.
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRef, type ComponentProps, type ReactElement } from 'react'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { LinkIntento } from '@/components/ui/LinkIntento'
import { NewsCard } from '@/components/features/news/NewsCard'
import { NewsPreview } from '@/components/features/parent/home/NewsPreview'
import type { NewsPost } from '@/lib/news/tipi'

// Va fatto prima che Next carichi il modulo dei link: crea l'observer all'import, e a catena
// richiede `react-server-dom-webpack/client`, che solo la build di Next sa risolvere. Qui quel nome
// punta a un modulo qualunque: nessuno dei percorsi provati lo chiama.
const { osservati, ripristinaRisoluzione } = await vi.hoisted(async () => {
  const { Module, createRequire } = await import('node:module')
  const moduli = Module as unknown as { _resolveFilename: (nome: string, ...resto: unknown[]) => string }
  const originale = moduli._resolveFilename
  const react = createRequire(import.meta.url).resolve('react')
  moduli._resolveFilename = function (nome, ...resto) {
    return nome === 'react-server-dom-webpack/client' ? react : originale.call(this, nome, ...resto)
  }
  const ripristinaRisoluzione = () => {
    moduli._resolveFilename = originale
  }

  const osservati = vi.fn<(el: Element) => void>()
  class ObserverFinto {
    observe(el: Element) {
      osservati(el)
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver = ObserverFinto as unknown as typeof IntersectionObserver
  return { osservati, ripristinaRisoluzione }
})

vi.mock('next/link', async () => {
  const { default: LinkApp } = await import('next/dist/client/app-dir/link')
  return {
    default: (props: ComponentProps<typeof LinkApp>) => (
      <LinkApp {...props} data-prefetch={String(props.prefetch)} />
    ),
  }
})

const router = {
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
}

const conRouter = (ui: ReactElement) =>
  render(<AppRouterContext.Provider value={router as never}>{ui}</AppRouterContext.Provider>)

const ancora = () => screen.getByRole('link')

const INTENTI = [
  ['il puntatore che entra', (el: Element) => fireEvent.pointerEnter(el)],
  ['il tocco', (el: Element) => fireEvent.touchStart(el)],
  ['il fuoco da tastiera', (el: Element) => fireEvent.focus(el)],
] as const

beforeEach(() => {
  osservati.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

afterAll(() => {
  ripristinaRisoluzione()
})

describe('LinkIntento', () => {
  it('al montaggio non precarica: prefetch false e ancora non osservata', () => {
    conRouter(<LinkIntento href="/parent/news/p1">Apri</LinkIntento>)

    expect(ancora()).toHaveAttribute('data-prefetch', 'false')
    expect(ancora()).toHaveAttribute('href', '/parent/news/p1')
    expect(osservati).not.toHaveBeenCalled()
  })

  it.each(INTENTI)('dopo %s passa a prefetch null e Next comincia a osservare il link', (_nome, intento) => {
    conRouter(<LinkIntento href="/parent/news/p1">Apri</LinkIntento>)
    const prima = ancora()

    intento(prima)

    expect(ancora()).toHaveAttribute('data-prefetch', 'null')
    expect(osservati).toHaveBeenCalledWith(prima)
  })

  it.each(INTENTI)('%s non rimonta l’ancora: il nodo resta lo stesso', (_nome, intento) => {
    conRouter(<LinkIntento href="/parent/news/p1">Apri</LinkIntento>)
    const prima = ancora()

    intento(prima)

    expect(ancora()).toBe(prima)
    expect(prima.isConnected).toBe(true)
  })

  it('tocco e click subito dopo sullo stesso nodo: la navigazione parte', () => {
    const onNavigate = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    conRouter(
      <LinkIntento href="/parent/news/p1" onNavigate={onNavigate}>
        Apri
      </LinkIntento>,
    )
    const nodo = ancora()

    fireEvent.touchStart(nodo)
    // Il click va sul nodo preso PRIMA del tocco: se l'ancora fosse stata rimontata andrebbe perso.
    const nonAnnullato = fireEvent.click(nodo)

    expect(nonAnnullato).toBe(false) // Next ha intercettato il click
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it('click senza alcun intento precedente: la navigazione parte lo stesso', () => {
    const onNavigate = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    conRouter(
      <LinkIntento href="/parent/news/p1" onNavigate={onNavigate}>
        Apri
      </LinkIntento>,
    )

    fireEvent.click(ancora())

    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it('i gestori del chiamante si chiamano sempre, prima e dopo l’attivazione', () => {
    const onPointerEnter = vi.fn()
    const onTouchStart = vi.fn()
    const onFocus = vi.fn()
    const onClick = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    conRouter(
      <LinkIntento
        href="/parent/news/p1"
        onPointerEnter={onPointerEnter}
        onTouchStart={onTouchStart}
        onFocus={onFocus}
        onClick={onClick}
      >
        Apri
      </LinkIntento>,
    )

    for (let giro = 0; giro < 2; giro++) {
      fireEvent.pointerEnter(ancora())
      fireEvent.touchStart(ancora())
      fireEvent.focus(ancora())
      fireEvent.click(ancora())
    }

    expect(onPointerEnter).toHaveBeenCalledTimes(2)
    expect(onTouchStart).toHaveBeenCalledTimes(2)
    expect(onFocus).toHaveBeenCalledTimes(2)
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('il prefetch del chiamante vince, anche dopo un intento', () => {
    conRouter(
      <LinkIntento href="/parent/news/p1" prefetch={false}>
        Apri
      </LinkIntento>,
    )

    fireEvent.pointerEnter(ancora())
    fireEvent.touchStart(ancora())

    expect(ancora()).toHaveAttribute('data-prefetch', 'false')
    expect(osservati).not.toHaveBeenCalled()
  })

  it('prefetch true del chiamante vale dal montaggio', () => {
    conRouter(
      <LinkIntento href="/parent/news/p1" prefetch>
        Apri
      </LinkIntento>,
    )

    expect(ancora()).toHaveAttribute('data-prefetch', 'true')
    expect(osservati).toHaveBeenCalledWith(ancora())
  })

  it('className, aria e ref arrivano all’ancora, anche dopo l’attivazione', () => {
    const ref = createRef<HTMLAnchorElement>()
    conRouter(
      <LinkIntento href="/parent/news/p1" ref={ref} className="blocco" aria-label="Leggi" aria-current="page">
        Apri
      </LinkIntento>,
    )
    const nodo = ancora()
    expect(ref.current).toBe(nodo)

    fireEvent.pointerEnter(nodo)

    expect(ref.current).toBe(nodo)
    expect(nodo).toHaveClass('blocco')
    expect(nodo).toHaveAttribute('aria-label', 'Leggi')
    expect(nodo).toHaveAttribute('aria-current', 'page')
  })
})

const post = {
  id: 'p1',
  tipo: 'articolo',
  titolo: 'Festa di primavera',
  contenuto_testo: 'Vieni alla festa.',
  pubblicata_il: '2026-04-10T09:00:00.000Z',
  pinned: false,
  copertina_url: null,
} as unknown as NewsPost

describe('le liste delle news usano LinkIntento', () => {
  it('NewsCard non precarica al montaggio', () => {
    conRouter(<NewsCard post={post} href="/parent/news/p1" />)

    expect(ancora()).toHaveAttribute('data-prefetch', 'false')
    expect(osservati).not.toHaveBeenCalled()
  })

  it('NewsPreview (home del genitore) non precarica al montaggio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ posts: [post] }))))

    conRouter(<NewsPreview parentId="genitore-finto" studentId={null} />)

    expect(await screen.findByRole('link')).toHaveAttribute('data-prefetch', 'false')
    expect(osservati).not.toHaveBeenCalled()
  })
})
