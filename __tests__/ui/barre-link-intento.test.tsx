/**
 * Le barre di navigazione precaricano una voce solo quando si mostra di volerla aprire
 * (`LinkIntento`), e il tocco che accende il precaricamento non cambia niente del resto: stessa
 * ancora, foglio che si chiude quando deve, navigazione che parte.
 *
 * Il Link sotto è quello VERO dell'App Router (sotto vitest `next/link` risolverebbe quello del
 * Pages Router, vedi `link-intento.test.tsx`): del `prefetch` che riceve resta traccia in
 * `data-prefetch`, e il suo `IntersectionObserver` dice quali ancore Next sta per precaricare.
 * Al posto del router di Next c'è una spia su `dispatchNavigateAction`: è la chiamata con cui il
 * Link avvia davvero la navigazione.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { type ComponentProps, type ReactElement } from 'react'
import { Bell, Home, LayoutGrid } from 'lucide-react'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'

// Tutto prima che Next carichi il modulo dei link (vedi `link-intento.test.tsx` per il primo
// trucco). Il secondo: il click del Link chiede `app-router-instance` con un `require`, che
// `vi.mock` non vede; si mette la spia direttamente nella cache dei moduli di Node.
const { osservati, naviga, ripristina } = await vi.hoisted(async () => {
  const { Module, createRequire } = await import('node:module')
  const richiedi = createRequire(import.meta.url)
  const moduli = Module as unknown as { _resolveFilename: (nome: string, ...resto: unknown[]) => string }
  const originale = moduli._resolveFilename
  const react = richiedi.resolve('react')
  moduli._resolveFilename = function (nome, ...resto) {
    return nome === 'react-server-dom-webpack/client' ? react : originale.call(this, nome, ...resto)
  }

  const naviga = vi.fn()
  const istanza = richiedi.resolve('next/dist/client/components/app-router-instance')
  richiedi.cache[istanza] = {
    id: istanza,
    filename: istanza,
    loaded: true,
    exports: { dispatchNavigateAction: naviga },
  } as unknown as NodeJS.Module

  const osservati = vi.fn<(el: Element) => void>()
  class ObserverFinto {
    observe(el: Element) {
      osservati(el)
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver = ObserverFinto as unknown as typeof IntersectionObserver

  const ripristina = () => {
    moduli._resolveFilename = originale
    delete richiedi.cache[istanza]
  }
  return { osservati, naviga, ripristina }
})

vi.mock('next/link', async () => {
  const { default: LinkApp } = await import('next/dist/client/app-dir/link')
  return {
    default: (props: ComponentProps<typeof LinkApp>) => (
      <LinkApp {...props} data-prefetch={String(props.prefetch)} />
    ),
  }
})

const stub = vi.hoisted(() => ({ pathname: '/parent', params: new URLSearchParams() }))

vi.mock('next/navigation', () => ({
  usePathname: () => stub.pathname,
  useSearchParams: () => stub.params,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))

// ⚠️ Un componente per tag, sempre lo STESSO: con uno nuovo a ogni accesso React rimonterebbe il
// contenuto del foglio a ogni render, e «stesso nodo <a>» fallirebbe per colpa del finto.
vi.mock('framer-motion', async () => {
  const React = await import('react')
  const DI_ANIMAZIONE = ['initial', 'animate', 'exit', 'transition']
  const perTag = new Map<string, (props: Record<string, unknown>) => unknown>()
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_t, tag: string) => {
      if (!perTag.has(tag)) {
        perTag.set(tag, (props) =>
          React.createElement(
            tag,
            Object.fromEntries(Object.entries(props).filter(([k]) => !DI_ANIMAZIONE.includes(k))),
          ),
        )
      }
      return perTag.get(tag)
    },
  })
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    useReducedMotion: () => true,
  }
})

vi.mock('next-intl', async () => {
  const { createTranslator } = await import('use-intl')
  const messaggi = {
    nav: (await import('../../messages/it/nav.json')).default,
    teacherNav: (await import('../../messages/it/teacherNav.json')).default,
    adminNav: (await import('../../messages/it/adminNav.json')).default,
  }
  return {
    useTranslations: (namespace: string) =>
      createTranslator({ locale: 'it', messages: messaggi as never, namespace: namespace as never }),
    useLocale: () => 'it',
  }
})

vi.mock('@/lib/auth/use-child-school-type', () => ({
  useChildSchoolType: () => ({ schoolType: 'infanzia', loading: false }),
}))
vi.mock('@/lib/auth/use-teacher-identity', () => ({
  useTeacherIdentity: () => ({ userId: 'u1', pronta: true, withUser: (href: string) => `${href}?userId=u1` }),
}))
vi.mock('@/lib/auth/use-teacher-gradi', () => ({
  useTeacherGradi: () => ({
    gradi: [],
    isPrimaria: false,
    isInfanziaOnly: false,
    isPrimariaOnly: false,
    diarioPrimariaVisibile: false,
    ready: false,
  }),
}))
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'u1', ruolo: 'segreteria', withUser: (href: string) => `${href}?userId=u1` }),
}))
vi.mock('@/components/features/admin/AdminMenuSheet', () => ({ AdminMenuSheet: () => null }))
vi.mock('@/components/ui/LogoutMenuButton', () => ({ LogoutMenuButton: () => null }))
vi.mock('@/components/ui/CambiaProfiloMenuButton', () => ({ CambiaProfiloMenuButton: () => null }))
vi.mock('@/components/ui/ContrastMenuButton', () => ({ ContrastMenuButton: () => null }))

const { default: BottomNav } = await import('@/components/features/parent/BottomNav')
const { default: TeacherBottomNav } = await import('@/components/features/teacher/TeacherBottomNav')
const { AdminBottomNav } = await import('@/components/features/admin/AdminBottomNav')
const { BarraLaterale } = await import('@/components/features/shell/BarraLaterale')

const router = {
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
}

const conRouter = (ui: ReactElement) => (
  <AppRouterContext.Provider value={router as never}>{ui}</AppRouterContext.Provider>
)

const laterale = (formato: 'binario' | 'sidebar') => (
  <BarraLaterale
    formato={formato}
    ariaNav="Navigazione principale"
    tab={[
      { id: 'home', label: 'Home', icon: Home, href: '/parent' },
      { id: 'avvisi', label: 'Avvisi', icon: Bell, href: '/parent/avvisi' },
      { id: 'menu', label: 'Menu', icon: LayoutGrid, href: null },
    ]}
    gruppi={[
      {
        label: 'Scuola',
        items: [{ id: 'news', label: 'News', sub: 'Dalla scuola', icon: Bell, href: '/parent/news', tint: '#006A5F' }],
      },
    ]}
    pathname={stub.pathname}
    isActive={(href) => (href === '/parent' ? stub.pathname === href : stub.pathname.startsWith(href))}
    menuAcceso={false}
    hrefDi={(href) => href}
    idBadge="chat"
    nonLetti={{ descrittoDa: undefined, descrizione: null, badge: null }}
    testi={{ ariaMenu: 'Apri il menu', eyebrow: 'Kidville', titolo: 'Menu', chiudi: 'Chiudi', inArrivo: 'In arrivo' }}
  />
)

const apriMenu = () => fireEvent.click(screen.getByRole('button', { name: /menu/i }))
const voce = (contenitore: HTMLElement, href: string) => {
  const trovata = within(contenitore)
    .getAllByRole('link')
    .find((a) => a.getAttribute('href') === href)
  if (!trovata) throw new Error(`nessun link verso ${href}`)
  return trovata
}

/** Dove si guarda: la barra, con il suo menu già aperto se la voce sta lì dentro. */
const SUPERFICI: [string, () => ReactElement, string, () => HTMLElement, string][] = [
  ['BottomNav genitore, tab', () => <BottomNav />, '/parent', () => screen.getByRole('navigation'), '/parent/avvisi'],
  ['BottomNav genitore, menu', () => <BottomNav />, '/parent', () => (apriMenu(), screen.getByRole('dialog')), '/parent/news'],
  [
    'TeacherBottomNav, tab',
    () => <TeacherBottomNav />,
    '/teacher',
    () => screen.getByRole('navigation'),
    '/teacher/chat?userId=u1',
  ],
  [
    'TeacherBottomNav, menu',
    () => <TeacherBottomNav />,
    '/teacher',
    () => (apriMenu(), screen.getByRole('link', { name: /News/ }).closest('.max-h-\\[70vh\\]') as HTMLElement),
    '/teacher/news?userId=u1',
  ],
  [
    'AdminBottomNav',
    () => <AdminBottomNav />,
    '/admin',
    () => screen.getByRole('navigation'),
    '/admin/avvisi?userId=u1',
  ],
  ['BarraLaterale binario, tab', () => laterale('binario'), '/parent', () => screen.getByRole('navigation'), '/parent/avvisi'],
  ['BarraLaterale binario, pannello', () => laterale('binario'), '/parent', () => (apriMenu(), screen.getByRole('dialog')), '/parent/news'],
  ['BarraLaterale sidebar', () => laterale('sidebar'), '/parent', () => screen.getByRole('navigation'), '/parent/news'],
]

beforeEach(() => {
  osservati.mockClear()
  naviga.mockClear()
})

afterAll(() => {
  ripristina()
})

describe.each(SUPERFICI)('%s', (_nome, barra, rotta, apri, meta) => {
  const monta = () => {
    stub.pathname = rotta
    render(conRouter(barra()))
    return apri()
  }

  it('al montaggio nessun link precarica', () => {
    const contenitore = monta()

    const link = screen.getAllByRole('link')
    expect(within(contenitore).getAllByRole('link').length).toBeGreaterThan(0)
    for (const a of link) expect(a).toHaveAttribute('data-prefetch', 'false')
    expect(osservati).not.toHaveBeenCalled()
  })

  it('il tocco accende il precaricamento di quella voce sola, sulla stessa ancora', () => {
    const contenitore = monta()
    const nodo = voce(contenitore, meta)

    fireEvent.touchStart(nodo)

    expect(voce(contenitore, meta)).toBe(nodo)
    expect(nodo.isConnected).toBe(true)
    expect(nodo).toHaveAttribute('data-prefetch', 'null')
    expect(osservati.mock.calls.map(([el]) => el)).toEqual([nodo])
    for (const a of screen.getAllByRole('link')) {
      if (a !== nodo) expect(a).toHaveAttribute('data-prefetch', 'false')
    }
  })

  it('tocco e click: la navigazione parte, e l’ancora è ancora a schermo', async () => {
    const contenitore = monta()
    const nodo = voce(contenitore, meta)

    fireEvent.touchStart(nodo)
    await act(async () => {
      fireEvent.click(nodo)
    })

    expect(naviga).toHaveBeenCalledTimes(1)
    expect(naviga.mock.calls[0][0]).toBe(meta)
    expect(nodo.isConnected).toBe(true)
  })
})

// Le tre barre che hanno un foglio o un pannello, dopo il tocco su una sua voce.
describe.each([
  ['foglio del genitore', () => <BottomNav />, '/parent', '/parent/news', '/parent/news'],
  ['foglio del docente', () => <TeacherBottomNav />, '/teacher', '/teacher/news?userId=u1', '/teacher/news'],
  ['pannello del binario', () => laterale('binario'), '/parent', '/parent/news', '/parent/news'],
] as [string, () => ReactElement, string, string, string][])('%s', (_nome, barra, partenza, href, arrivo) => {
  const toccaECliccca = async () => {
    apriMenu()
    const nodo = voce(document.body, href)
    fireEvent.touchStart(nodo)
    await act(async () => {
      fireEvent.click(nodo)
    })
    return nodo
  }
  const chiudi = () => screen.queryByRole('button', { name: /chiudi/i })

  it('resta aperto nel click e si chiude quando la rotta è cambiata', async () => {
    stub.pathname = partenza
    const { rerender } = render(conRouter(barra()))

    const nodo = await toccaECliccca()

    expect(naviga).toHaveBeenCalledTimes(1)
    expect(nodo.isConnected).toBe(true)
    expect(chiudi()).not.toBeNull()

    stub.pathname = arrivo
    rerender(conRouter(barra()))

    expect(chiudi()).toBeNull()
  })

  it('sulla voce della rotta in cui si è già si chiude subito', async () => {
    stub.pathname = arrivo
    render(conRouter(barra()))

    await toccaECliccca()

    expect(chiudi()).toBeNull()
  })
})
