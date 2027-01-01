import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import itDiario from '../../../messages/it/diario.json'
import itMensa from '../../../messages/it/mensa.json'
import itShared from '../../../messages/it/shared.json'

/**
 * «DI NUOVO IN LINEA» LO SI DICE SOLO SE LA RETE È TORNATA DAVVERO.
 *
 * Cambiando giorno (diario) o settimana (mensa) senza rete, per una data che non è in memoria la
 * lettura FALLISCE: non è un ritorno in linea. Il saluto arriva alla prima lettura riuscita.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  useParams: () => ({}),
  usePathname: () => '/parent/diary',
}))
vi.mock('@/lib/auth/use-parent-identity', () => ({
  useParentIdentity: () => ({ parentId: 'p1', studentId: 'a1', ready: true, figliIds: ['a1'] }),
  fetchFigliIds: vi.fn(async () => ['a1']),
}))
vi.mock('@/lib/auth/use-child-school-type', () => ({ useChildSchoolType: () => ({ schoolType: 'nido', ready: true }) }))
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Errore' }))
vi.mock('@/lib/push/native-register', () => ({ isNativeApp: () => false }))

const h = vi.hoisted(() => ({ risposte: [] as Array<() => Promise<{ data: unknown; offline: boolean }>> }))
vi.mock('@/lib/offline/read-cache', () => ({
  fetchConCache: vi.fn(async (chiave: string) => {
    const prossima = h.risposte.shift()
    if (!prossima) throw new Error('nessuna risposta preparata per ' + chiave)
    return prossima()
  }),
}))

import { fetchConCache } from '@/lib/offline/read-cache'
import ParentDiaryPage from '@/app/(dashboard)/parent/diary/page'
import { MensaCalendar } from '@/components/features/parent/mensa/MensaCalendar'

const dallaCopia = (data: unknown) => () => Promise.resolve({ data, offline: true })
const dallaRete = (data: unknown) => () => Promise.resolve({ data, offline: false })
const senzaNiente = () => () => Promise.reject(new TypeError('Failed to fetch'))
const risposta = (corpo: unknown) => ({ ok: true, status: 200, json: async () => corpo })

const AVVISO = itShared.datiNonAggiornati
const SALUTO = itShared.dinuovoInLinea

async function lasciaFinire(chiamate: number) {
  await waitFor(() => expect(fetchConCache).toHaveBeenCalledTimes(chiamate))
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.risposte = []
  window.localStorage.clear()
})

describe('diario del genitore', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/diary/checkin')) return risposta({ stato: null, orario_entrata: null })
      if (String(url).startsWith('/api/diary/students')) return risposta({ nome: 'Ada', cognome: 'B' })
      return risposta({ media: [], total: 0 })
    }))
  })

  it('un giorno che non si legge non è un ritorno in linea; la lettura riuscita sì', async () => {
    h.risposte.push(dallaCopia([]), senzaNiente(), dallaRete([]))
    render(<ParentDiaryPage />)
    await screen.findByText(AVVISO)

    fireEvent.click(screen.getByLabelText(itDiario.giornoPrecedente))
    await lasciaFinire(2)
    expect(await screen.findByText(itDiario.erroreTitolo)).toBeInTheDocument()
    expect(screen.queryByText(SALUTO)).not.toBeInTheDocument()

    fireEvent.click(screen.getByText(itDiario.riprova))
    await lasciaFinire(3)
    expect(await screen.findByText(SALUTO)).toBeInTheDocument()
  })
})

describe('calendario mensa', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      status: 200,
      json: async () => ({ success: true, data: { saldo: 5, prenotazioni: [], cutoffOra: null } }),
    })))
  })

  it('una settimana che non si legge non è un ritorno in linea; la lettura riuscita sì', async () => {
    const menu = { success: true, data: [], meta: null }
    h.risposte.push(dallaCopia(menu), senzaNiente(), dallaRete(menu))
    render(<MensaCalendar userId="P1" studentId="S1" />)
    await screen.findByText(AVVISO)

    fireEvent.click(screen.getByLabelText(itMensa.settimanaPrecedente))
    await lasciaFinire(2)
    expect(await screen.findByText(itMensa.nessunGiorno)).toBeInTheDocument()
    expect(screen.queryByText(SALUTO)).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(itMensa.settimanaPrecedente))
    await lasciaFinire(3)
    expect(await screen.findByText(SALUTO)).toBeInTheDocument()
  })
})
