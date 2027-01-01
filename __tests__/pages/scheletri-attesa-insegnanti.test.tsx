import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'

import itTeacher from '../../messages/it/teacherComunicazioni.json'
import itServizi from '../../messages/it/teacherServizi.json'
import AppelloPagina from '@/app/(dashboard)/teacher/attendance/page'
import AvvisiPagina from '@/app/(dashboard)/teacher/avvisi/page'
import ChatPagina from '@/app/(dashboard)/teacher/chat/page'
import DiarioPagina from '@/app/(dashboard)/teacher/diary/page'
import GalleriaPagina from '@/app/(dashboard)/teacher/gallery/page'
import ArmadiettoPagina from '@/app/(dashboard)/teacher/locker/page'
import MensaPagina from '@/app/(dashboard)/teacher/mensa/page'
import ModulisticaPagina from '@/app/(dashboard)/teacher/modulistica/page'
import MaterialiPagina from '@/app/(dashboard)/teacher/settings/locker/page'
import CompitiPersonaliPagina from '@/app/(dashboard)/teacher/tasks/page'
import { AppelloGiornaliero } from '@/components/features/teacher/attendance/AppelloGiornaliero'
import { MonthlyAttendanceTable } from '@/components/features/teacher/attendance/MonthlyAttendanceTable'

/**
 * Gli scheletri delle schermate insegnante: ci sono finché la lettura è in volo e spariscono quando
 * fallisce o torna vuota. Uno scheletro che resta su un errore è il difetto che si misura qui.
 */

const router = { replace: vi.fn(), refresh: vi.fn(), push: vi.fn(), back: vi.fn() }
const parametri = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => parametri,
  usePathname: () => '/teacher',
  useParams: () => ({}),
}))
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Errore' }))
vi.mock('@/components/features/chat/useChatRealtime', () => ({ useChatRealtime: () => {} }))
vi.mock('@/components/features/chat/useUnreadNotifications', () => ({ useUnreadNotifications: () => {} }))
const sessione = { userId: 'T1', ready: true }
vi.mock('@/lib/auth/use-session-identity', () => ({ useSessionIdentity: () => sessione }))

// `.block` è lo scheletro: i puntini portano lo stesso attributo ma stanno nella riga.
const scheletri = () => document.querySelectorAll('[data-attesa].block').length

const risposta = (status: number, corpo: unknown) =>
  ({ ok: status < 400, status, json: async () => corpo, headers: new Headers() }) as unknown as Response

const maiRisolta = () => new Promise<Response>(() => {})

const CLASSE = 'TEST 1A'
const SEZIONI = { sectionNames: [CLASSE], sections: [{ id: 'sec-1', name: CLASSE }] }
const eElencoSezioni = (url: string) => url.startsWith('/api/educator-sections') || url.startsWith('/api/admin/sections')

async function scorri() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
  })
}

const fetchFinta = vi.fn()
/** La classe c'è, ma ogni elenco è vuoto. */
const tuttoVuoto = async (url: string) => risposta(200, eElencoSezioni(String(url)) ? SEZIONI : [])
const tuttoRotto = async () => risposta(500, { error: 'no' })

beforeEach(() => {
  fetchFinta.mockReset()
  window.localStorage.clear()
  window.localStorage.setItem('kv_user_id', 'T1')
  vi.stubGlobal('fetch', fetchFinta)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const SCHERMATE: Array<[string, ComponentType]> = [
  ['appello, attesa delle classi', AppelloPagina],
  ['avvisi', AvvisiPagina],
  ['diario', DiarioPagina],
  ['galleria', GalleriaPagina],
  ['mensa', MensaPagina],
  ['modulistica', ModulisticaPagina],
  ['materiali dell’armadietto', MaterialiPagina],
  ['compiti personali', CompitiPersonaliPagina],
  ['appello del giorno', () => <AppelloGiornaliero sezione={CLASSE} sectionId="sec-1" />],
  ['registro del mese', () => <MonthlyAttendanceTable sezione={CLASSE} sectionId="sec-1" />],
]

describe.each(SCHERMATE)('%s', (_nome, Schermata) => {
  it('durante il caricamento: tre scheletri', () => {
    fetchFinta.mockImplementation(maiRisolta)
    render(<Schermata />)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', tuttoRotto],
    ['con elenco vuoto', tuttoVuoto],
  ])('%s nessuno scheletro', async (_caso, rete) => {
    fetchFinta.mockImplementation(rete)
    render(<Schermata />)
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
      fireEvent.click(screen.getByRole('button', { name: itTeacher.chatNuova }))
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
  async function apriMensile(inventario: () => Promise<Response>) {
    fetchFinta.mockImplementation((url: string) => {
      if (eElencoSezioni(String(url))) return Promise.resolve(risposta(200, SEZIONI))
      return inventario()
    })
    render(<ArmadiettoPagina />)
    await scorri()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(itServizi.lockerTabMensile) }))
    })
    await scorri()
  }

  it('durante il caricamento: tre scheletri', async () => {
    await apriMensile(maiRisolta)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', 500, { error: 'no' }],
    ['con elenco vuoto', 200, []],
  ])('%s nessuno scheletro', async (_caso, status, corpo) => {
    const inventario = vi.fn(async () => risposta(status, corpo))
    await apriMensile(inventario)
    expect(inventario).toHaveBeenCalled()
    await waitFor(() => expect(scheletri()).toBe(0))
  })
})
