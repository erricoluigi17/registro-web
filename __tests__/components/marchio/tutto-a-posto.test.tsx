import type { ComponentType } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

/**
 * «Tutto a posto» lo può dire solo una risposta riuscita e vuota. Prima di queste modifiche le
 * quattro schermate mostravano «nessun avviso» / «nessuna nota» anche quando la lettura falliva:
 * con il Sindaco sorridente sopra, sarebbe stata una bugia più grande.
 */
const U = 'aaaaaaaa-0000-4000-8000-000000000011'
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/lib/auth/use-parent-identity', () => ({
  useParentIdentity: () => ({ parentId: U, studentId: 's-1', figliIds: ['s-1'], ready: true }),
}))
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: U, role: 'educator', ready: true }),
}))
vi.mock('@/lib/native/badge', () => ({ impostaBadgeNonLette: vi.fn() }))
vi.mock('@/lib/logging/client', async (orig) => ({ ...(await orig<object>()), logClient: vi.fn() }))

import AvvisiGenitore from '@/app/(dashboard)/parent/avvisi/page'
import AvvisiInsegnante from '@/app/(dashboard)/teacher/avvisi/page'
import Note from '@/app/(dashboard)/parent/primaria/note/page'
import { NotificationsPanel } from '@/components/features/shell/NotificationsPanel'

const Notifiche = () => <NotificationsPanel userId={U} area="parent" />
const apriCampanella = () => fireEvent.click(screen.getAllByRole('button')[0])

interface Caso { nome: string; Pagina: ComponentType; url: string; vuoto: unknown; testo: RegExp; prima?: () => void }
const CASI: Caso[] = [
  { nome: 'avvisi del genitore', Pagina: AvvisiGenitore, url: '/api/avvisi', vuoto: [], testo: /nessun avviso/i },
  { nome: 'avvisi dell’insegnante', Pagina: AvvisiInsegnante, url: '/api/avvisi', vuoto: [], testo: /nessun avviso/i },
  { nome: 'note disciplinari', Pagina: Note, url: '/api/parent/primaria/note', vuoto: { success: true, data: [] }, testo: /nessuna nota/i },
  { nome: 'notifiche', Pagina: Notifiche, url: '/api/notifiche', vuoto: { success: true, data: [], non_lette: 0 }, testo: /nessuna notifica/i, prima: apriCampanella },
]

const risposta = (stato: number, corpo: unknown) =>
  ({ ok: stato < 400, status: stato, json: async () => corpo, text: async () => JSON.stringify(corpo) }) as Response

function rete(url: string, lettura: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) =>
    String(u).startsWith(url) ? lettura() : Promise.resolve(risposta(200, {}))))
}
const sindaco = () => document.querySelector('[data-sindaco]')

beforeEach(() => vi.unstubAllGlobals())

describe.each(CASI)('elenco vuoto: $nome', ({ Pagina, url, vuoto, testo, prima }) => {
  it('mentre carica: niente Sindaco', async () => {
    rete(url, () => new Promise(() => {}))
    render(<Pagina />)
    prima?.()
    await waitFor(() => expect(screen.getByText(/caric/i)).toBeInTheDocument())
    expect(sindaco()).toBeNull()
  })

  it('risposta riuscita e vuota: il Sindaco si affaccia, il testo è quello di prima', async () => {
    rete(url, async () => risposta(200, vuoto))
    render(<Pagina />)
    prima?.()
    await waitFor(() => expect(screen.getByText(testo)).toBeInTheDocument())
    expect(document.querySelectorAll('[data-sindaco="affaccio"]')).toHaveLength(1)
  })

  it.each([
    ['errore 500', async () => risposta(500, { error: 'x' })],
    ['rete assente', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('%s: si dice che non si è potuto leggere, e il Sindaco non c’è', async (_caso, lettura) => {
    rete(url, lettura as () => Promise<Response>)
    render(<Pagina />)
    prima?.()
    await waitFor(() => expect(screen.getByText(/non è stato possibile leggere l’elenco/i)).toBeInTheDocument())
    expect(screen.queryByText(testo)).toBeNull()
    expect(sindaco()).toBeNull()
  })
})

it('campanella: se la rete cade dopo una lettura vuota, non dice più «nessuna notifica»', async () => {
  let giu = false
  rete('/api/notifiche', async () => (giu ? risposta(500, {}) : risposta(200, { success: true, data: [], non_lette: 0 })))
  render(<Notifiche />)
  apriCampanella()
  await waitFor(() => expect(screen.getByText(/nessuna notifica/i)).toBeInTheDocument())
  giu = true
  // Si esce dall'app e si torna: la campanella rilegge, e la rete non c'è.
  for (const nascosta of [true, false]) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => nascosta })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (nascosta ? 'hidden' : 'visible') })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  await waitFor(() => expect(screen.getByText(/non è stato possibile leggere l’elenco/i)).toBeInTheDocument())
  expect(sindaco()).toBeNull()
})
