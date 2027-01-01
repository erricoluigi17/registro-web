import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'

/**
 * Gli elenchi delle Impostazioni, mentre si leggono, mostrano tre scheletri, che
 * spariscono anche quando la lettura fallisce o non trova niente.
 */
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }))
const contestoSedi = {
  sedi: [{ id: 'sc-alfa', nome: 'Kidville Alfa' }],
  selezionate: [],
  effettive: ['sc-alfa'],
  sedeCorrente: 'sc-alfa',
  reFetchKey: 'sc-alfa',
  epocaSede: 0,
  errore: false,
  loading: false,
  toggle: vi.fn(),
  soloSede: vi.fn(),
  tutte: vi.fn(),
  ricarica: vi.fn(),
}
vi.mock('@/lib/context/sede-context', () => ({ useSediAttive: () => contestoSedi }))
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'u-1', ruolo: 'admin', role: 'admin', withUser: (h: string) => h }),
  useRuoloCockpit: () => 'admin',
}))
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/impostazioni',
}))

import { StaffPanel } from '@/components/features/admin/settings/StaffPanel'
import { OblioPanel } from '@/components/features/admin/settings/OblioPanel'
import { SchoolsPanel } from '@/components/features/admin/settings/SchoolsPanel'
import { RichiesteCancellazionePanel } from '@/components/features/admin/settings/RichiesteCancellazionePanel'

type Esito = 'attesa' | 'errore' | 'vuoto'

function finto(esito: Esito, vuoto: unknown) {
  const f = vi.fn(async () => {
    if (esito === 'attesa') return new Promise<Response>(() => {})
    if (esito === 'errore') return new Response(JSON.stringify({ error: 'guasto finto' }), { status: 500 })
    return new Response(JSON.stringify(vuoto), { status: 200 })
  })
  vi.stubGlobal('fetch', f)
  return f
}

const ELENCHI: Array<[string, () => React.ReactElement, unknown]> = [
  ['StaffPanel', () => <StaffPanel userId="u-1" />, { success: true, data: [] }],
  ['OblioPanel', () => <OblioPanel userId="u-1" />, []],
  ['SchoolsPanel', () => <SchoolsPanel userId="u-1" />, []],
  ['RichiesteCancellazionePanel', () => <RichiesteCancellazionePanel userId="u-1" />, []],
]

const attese = (c: HTMLElement) => c.querySelectorAll('[data-attesa]')

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each(ELENCHI)('%s', (_nome, monta, vuoto) => {
  it('durante la lettura mostra tre scheletri', () => {
    finto('attesa', vuoto)
    const { container } = render(monta())
    expect(attese(container)).toHaveLength(3)
  })

  it.each(['errore', 'vuoto'] as const)('dopo una lettura con esito «%s» non ne resta nessuno', async (esito) => {
    const f = finto(esito, vuoto)
    const { container } = render(monta())
    expect(attese(container)).toHaveLength(3)
    await waitFor(() => expect(attese(container)).toHaveLength(0))
    expect(f).toHaveBeenCalled()
  })
})
