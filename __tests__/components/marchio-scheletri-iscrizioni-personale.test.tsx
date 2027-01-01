import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'

/**
 * Gli elenchi di iscrizioni e personale, mentre si leggono, mostrano tre scheletri.
 * Lo scheletro deve sparire anche quando la lettura FALLISCE o non trova niente:
 * uno scheletro che resta dice «sto ancora guardando» a una lettura già finita.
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
const identita = { userId: 'u-1', ruolo: 'admin', withUser: (h: string) => h }
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => identita,
  useRuoloCockpit: () => 'admin',
}))
const parametri = new URLSearchParams('tab=personale')
vi.mock('next/navigation', () => ({
  useSearchParams: () => parametri,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/modulistica',
}))

import { ScadenzeDocumenti } from '@/components/features/admin/personale/ScadenzeDocumenti'
import { CandidatureInsegnanti } from '@/components/features/admin/iscrizioni/CandidatureInsegnanti'
import { PratichePersonale } from '@/components/features/admin/personale/PratichePersonale'
import { ModuliInviabili } from '@/components/features/admin/iscrizioni/ModuliInviabili'
import { ElencoClassi } from '@/components/features/admin/iscrizioni/ElencoClassi'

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
  ['ScadenzeDocumenti', () => <ScadenzeDocumenti userId="u-1" />, { data: [] }],
  ['CandidatureInsegnanti', () => <CandidatureInsegnanti />, { data: [], total: 0 }],
  ['PratichePersonale', () => <PratichePersonale />, { data: [], total: 0 }],
  ['ModuliInviabili', () => <ModuliInviabili />, []],
  ['ElencoClassi', () => <ElencoClassi />, { elenchi: [] }],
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
