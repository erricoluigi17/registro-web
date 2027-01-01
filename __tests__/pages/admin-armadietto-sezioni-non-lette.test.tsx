import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import shared from '../../messages/it/shared.json'
import mensa from '../../messages/it/adminMensa.json'

/** Una lettura fallita non è «nessuna sezione»: lo si dice, e si può riprovare. */
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }))
vi.mock('@/lib/auth/use-session-identity', () => ({ useSessionIdentity: () => ({ userId: 'u-1' }) }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/admin' }))
import Pagina from '@/app/(dashboard)/admin/armadietto/page'

const risposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('/admin/armadietto — le sezioni', () => {
  it('lettura fallita: lo dice, e «Riprova» la ripete', async () => {
    const rete = vi.fn(async () => risposta(500, {}))
    vi.stubGlobal('fetch', rete)
    render(<Pagina />)
    expect(await screen.findByText(shared.filtriErroreTitolo)).toBeInTheDocument()
    expect(screen.queryByText(mensa.nessunaSezioneNidoInfanzia)).toBeNull()

    rete.mockImplementation(async () => risposta(200, { success: true, data: [] }))
    fireEvent.click(screen.getByRole('button', { name: shared.paginaErroreRiprova }))
    expect(await screen.findByText(mensa.nessunaSezioneNidoInfanzia)).toBeInTheDocument()
    expect(screen.queryByText(shared.filtriErroreTitolo)).toBeNull()
  })
})
