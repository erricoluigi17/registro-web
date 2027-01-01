import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import itShared from '../../../messages/it/shared.json'

const h = vi.hoisted(() => ({ logClient: vi.fn(), flush: vi.fn() }))
vi.mock('@/lib/logging/client', async (orig) => ({ ...(await orig<object>()), logClient: h.logClient, flush: h.flush }))

import { StatoElenco, testiStatoElenco } from '@/components/ui/StatoElenco'
import ErroreDiSegmento from '@/app/error'
import NonTrovata from '@/app/not-found'

const testi = testiStatoElenco((chiave: string) => (itShared as Record<string, string>)[chiave])
const scene = () => [...document.querySelectorAll('[data-scritta]')].map((s) => s.getAttribute('data-scritta'))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('StatoElenco', () => {
  it.each([
    ['senzaRisultati', ['cerca']],
    ['errore', ['inciampo']],
    ['vuoto', []],
    ['caricamento', []],
  ] as const)('%s → %o', (stato, attese) => {
    render(<StatoElenco stato={stato} testi={testi} />)
    expect(scene()).toEqual(attese)
  })

  it('errore: «Riprova» resta lì e risponde al primo tocco', () => {
    const riprova = vi.fn()
    render(<StatoElenco stato="errore" testi={testi} onRiprova={riprova} />)
    fireEvent.click(screen.getByRole('button', { name: testi.riprova }))
    expect(riprova).toHaveBeenCalledTimes(1)
  })
})

describe('pagina d’errore', () => {
  const guasto = Object.assign(new Error('guasto di prova'), { digest: 'abc12345' })

  it('inciampo, e un tocco su «Riprova» appena montata basta', () => {
    const reset = vi.fn()
    render(<ErroreDiSegmento error={guasto} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: itShared.paginaErroreRiprova }))
    expect(reset).toHaveBeenCalledTimes(1)
    expect(scene()).toEqual(['inciampo'])
  })

  it('il log parte come sempre e il codice si legge', () => {
    render(<ErroreDiSegmento error={guasto} reset={() => {}} />)
    expect(h.logClient).toHaveBeenCalledTimes(1)
    expect(h.logClient).toHaveBeenCalledWith(expect.objectContaining({ livello: 'error', evento: 'react', digest: 'abc12345' }))
    expect(h.flush).toHaveBeenCalled()
    expect(screen.getByText('abc12345')).toBeInTheDocument()
  })
})

describe('pagina non trovata', () => {
  it('manca la «v», e la strada di ritorno c’è', () => {
    const { container } = render(<NonTrovata />)
    expect(scene()).toEqual(['persa'])
    expect(screen.getByRole('link', { name: itShared.paginaNonTrovataTornaHome })).toHaveAttribute('href', '/')
    // La «v» vola di lato: senza questo, su un telefono la pagina scorrerebbe di traverso.
    expect(container.firstElementChild).toHaveClass('overflow-hidden')
  })
})

/**
 * I riquadri «lettura non riuscita» scritti a mano non passano da `StatoElenco`, e montarli tutti
 * vorrebbe dire rifare dodici schermate: qui si controlla sul sorgente che ognuno abbia la sua scena.
 */
describe('i riquadri fatti a mano', () => {
  const RIQUADRI: [string, 'inciampo' | 'cerca', number][] = [
    ['src/app/(dashboard)/admin/students/page.tsx', 'inciampo', 1],
    ['src/app/(dashboard)/admin/students/sezioni/[id]/page.tsx', 'inciampo', 1],
    ['src/components/features/admin/AlunniInArrivoView.tsx', 'inciampo', 1],
    ['src/components/features/admin/CodiciFiscaliDaVerificare.tsx', 'inciampo', 1],
    ['src/components/features/admin/AlunniArchiviatiView.tsx', 'inciampo', 1],
    ['src/components/features/admin/personale/ScadenzeDocumenti.tsx', 'inciampo', 1],
    ['src/components/features/admin/iscrizioni/CandidatureInsegnanti.tsx', 'inciampo', 1],
    ['src/components/features/admin/personale/PratichePersonale.tsx', 'inciampo', 1],
    ['src/components/features/votazioni/genitore/SchedeVotazione.tsx', 'inciampo', 1],
    ['src/components/features/teacher/anagrafica/SchedaAlunnoLettura.tsx', 'inciampo', 1],
    ['src/components/features/teacher/anagrafica/ElencoAlunniDocente.tsx', 'inciampo', 2],
    ['src/components/features/admin/AdminSearchPanel.tsx', 'cerca', 1],
  ]

  it.each(RIQUADRI)('%s → %s ×%i', (file, scena, volte) => {
    const sorgente = readFileSync(join(process.cwd(), file), 'utf8')
    expect(sorgente.split(`<Scritta scena="${scena}"`).length - 1).toBe(volte)
  })
})
