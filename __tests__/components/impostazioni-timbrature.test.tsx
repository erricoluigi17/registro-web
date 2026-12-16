import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

import { SEDE_A, NOME_SEDE_A } from '../fixtures/sedi'
import itAdminSettings from '../../messages/it/adminSettings.json'

/** Compito 10 · la pagina Impostazioni ha la voce «Timbrature insegnanti» e `?sezione=timbrature` la apre. */

const nav = vi.hoisted(() => ({ search: '' }))
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/impostazioni',
}))
vi.mock('@/lib/auth/use-session-identity', () => ({ useSessionIdentity: () => ({ userId: 'u1', role: 'admin', ready: true }) }))
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'u1', ruolo: 'admin', withUser: (h: string) => h }),
  AdminIdentityProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'ignoto' }))

import { SedeProvider } from '@/lib/context/sede-context'
import AdminImpostazioniPage from '@/app/(dashboard)/admin/impostazioni/page'

const risposta = (corpo: unknown) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => corpo, text: async () => JSON.stringify(corpo) })
const fetchMock = vi.fn(async (url: string) => {
  const u = String(url)
  if (u.startsWith('/api/admin/sedi')) return risposta([{ id: SEDE_A, nome: NOME_SEDE_A }])
  if (u.includes('/api/admin/timbrature/regole')) return risposta({ regole: { scuolaId: SEDE_A, attiva: false, attivaDal: null, provaFinoAl: null, qrSecondi: 10, cifreSecondi: 20, responsabileId: null }, orari: [], responsabile: null, direzione: [], sonoResponsabile: false })
  return risposta({ success: true, data: [] })
})

beforeEach(() => {
  vi.clearAllMocks()
  document.cookie = `sedi_attive=${SEDE_A}; path=/`
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); document.cookie = 'sedi_attive=; path=/'; vi.unstubAllGlobals() })

describe('Impostazioni · voce Timbrature insegnanti', () => {
  it('la voce c’è nel menu', async () => {
    nav.search = 'userId=u1&sezione=sede'
    render(<SedeProvider><AdminImpostazioniPage /></SedeProvider>)
    expect((await screen.findAllByText(itAdminSettings.voceTimbrature)).length).toBeGreaterThan(0)
  })

  it('?sezione=timbrature apre il pannello con l’interruttore', async () => {
    nav.search = 'userId=u1&sezione=timbrature'
    render(<SedeProvider><AdminImpostazioniPage /></SedeProvider>)
    expect(await screen.findByRole('heading', { name: 'Timbrature spente' })).toBeInTheDocument()
  })
})
