import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'

import itChat from '../../messages/it/parentChat.json'
import itServizi from '../../messages/it/parentServizi.json'
import AvvisiPagina from '@/app/(dashboard)/parent/avvisi/page'
import ChatPagina from '@/app/(dashboard)/parent/chat/page'
import CompitiPagina from '@/app/(dashboard)/parent/compiti/page'
import DiarioPagina from '@/app/(dashboard)/parent/diary/page'
import GalleriaPagina from '@/app/(dashboard)/parent/gallery/page'
import LezioniPagina from '@/app/(dashboard)/parent/lezioni/page'
import ArmadiettoPagina from '@/app/(dashboard)/parent/locker/page'
import ModulisticaPagina from '@/app/(dashboard)/parent/modulistica/page'
import { MensaCalendar } from '@/components/features/parent/mensa/MensaCalendar'

/**
 * Gli scheletri delle pagine genitore: ci sono finché la lettura è in volo e spariscono quando
 * fallisce o torna vuota. Uno scheletro che resta su un errore è il difetto che si misura qui.
 */

const router = { replace: vi.fn(), refresh: vi.fn(), push: vi.fn(), back: vi.fn() }
const parametri = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => parametri,
  usePathname: () => '/parent',
  useParams: () => ({}),
}))
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Errore' }))
vi.mock('@/components/features/chat/useChatRealtime', () => ({ useChatRealtime: () => {} }))
vi.mock('@/components/features/chat/useUnreadNotifications', () => ({ useUnreadNotifications: () => {} }))

// Identità già risolta, con lo STESSO oggetto a ogni render: qui si misura la lettura della pagina.
const identita = {
  parentId: 'P1', studentId: 'S1', figliIds: ['S1'], inAttesa: false, senzaFigli: false,
  motivoAssenza: null, rettaContinua: false, ready: true,
}
vi.mock('@/lib/auth/use-parent-identity', async (originale) => ({
  ...(await originale<typeof import('@/lib/auth/use-parent-identity')>()),
  useParentIdentity: () => identita,
}))
const sessione = { userId: 'P1', ready: true }
vi.mock('@/lib/auth/use-session-identity', () => ({ useSessionIdentity: () => sessione }))
// Compiti e lezioni sono della primaria; il diario è di nido e infanzia.
const grado: { schoolType: 'primaria' | 'infanzia'; ready: boolean } = { schoolType: 'primaria', ready: true }
vi.mock('@/lib/auth/use-child-school-type', async (originale) => ({
  ...(await originale<typeof import('@/lib/auth/use-child-school-type')>()),
  useChildSchoolType: () => grado,
}))

// `.block` è lo scheletro: i puntini portano lo stesso attributo ma stanno nella riga.
const scheletri = () => document.querySelectorAll('[data-attesa].block').length

const risposta = (status: number, corpo: unknown) =>
  ({ ok: status < 400, status, json: async () => corpo }) as unknown as Response

const maiRisolta = () => new Promise<Response>(() => {})
const VUOTA = { success: true, data: [] }

async function scorri() {
  await act(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0))
  })
}

const fetchFinta = vi.fn()

beforeEach(() => {
  fetchFinta.mockReset()
  grado.schoolType = 'primaria'
  window.localStorage.clear()
  vi.stubGlobal('fetch', fetchFinta)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Nome, pagina, risposta «elenco vuoto» e, dove serve, il grado del bambino. */
const PAGINE: Array<[string, ComponentType, unknown, 'infanzia'?]> = [
  ['avvisi', AvvisiPagina, []],
  ['compiti', CompitiPagina, VUOTA],
  ['diario', DiarioPagina, [], 'infanzia'],
  ['galleria', GalleriaPagina, VUOTA],
  ['lezioni', LezioniPagina, VUOTA],
  ['armadietto', ArmadiettoPagina, VUOTA],
  ['modulistica', ModulisticaPagina, VUOTA],
  ['calendario mensa', () => <MensaCalendar studentId="S1" parentId="P1" />, VUOTA],
]

describe.each(PAGINE)('%s', (_nome, Pagina, vuota, gradoPagina) => {
  beforeEach(() => {
    if (gradoPagina) grado.schoolType = gradoPagina
  })

  it('durante il caricamento: tre scheletri', () => {
    fetchFinta.mockImplementation(maiRisolta)
    render(<Pagina />)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', 500, { error: 'no' }],
    ['con elenco vuoto', 200, vuota],
  ])('%s nessuno scheletro', async (_caso, status, corpo) => {
    fetchFinta.mockImplementation(async () => risposta(status, corpo))
    render(<Pagina />)
    expect(scheletri()).toBe(3)
    await scorri()
    expect(fetchFinta).toHaveBeenCalled()
    await waitFor(() => expect(scheletri()).toBe(0))
  })
})

describe('contatti della chat', () => {
  async function apriContatti(contatti: () => Promise<Response>) {
    fetchFinta.mockImplementation((url: string) =>
      String(url).startsWith('/api/chat/contacts') ? contatti() : Promise.resolve(risposta(200, [])),
    )
    render(<ChatPagina />)
    await scorri()
    expect(scheletri()).toBe(0)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: itChat.newChat }))
    })
    await scorri()
  }

  it('durante il caricamento: tre scheletri', async () => {
    await apriContatti(maiRisolta)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', 500, { error: 'no' }],
    ['con elenco vuoto', 200, []],
  ])('%s nessuno scheletro', async (_caso, status, corpo) => {
    const contatti = vi.fn(async () => risposta(status, corpo))
    await apriContatti(contatti)
    expect(contatti).toHaveBeenCalled()
    expect(scheletri()).toBe(0)
  })
})

describe('armadietto, vista mensile', () => {
  async function apriMensile(mensile: () => Promise<Response>) {
    fetchFinta.mockImplementation((url: string) =>
      String(url).includes('mode=carico') ? mensile() : Promise.resolve(risposta(200, VUOTA)),
    )
    render(<ArmadiettoPagina />)
    await waitFor(() => expect(scheletri()).toBe(0))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: itServizi.lockerTabMensile }))
    })
  }

  it('durante il caricamento: tre scheletri', async () => {
    await apriMensile(maiRisolta)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', 500, { error: 'no' }],
    ['con elenco vuoto', 200, VUOTA],
  ])('%s nessuno scheletro', async (_caso, status, corpo) => {
    const mensile = vi.fn(async () => risposta(status, corpo))
    await apriMensile(mensile)
    await scorri()
    expect(mensile).toHaveBeenCalled()
    expect(scheletri()).toBe(0)
  })
})
