import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NotaListino } from '@/components/features/admin/pagamenti/PropostaListino'

const LISTINO = [{ label: 'Ticket singolo', pezzi: 1, costo: 4 }, { label: 'TICKET MENSA', pezzi: 20, costo: 60 }]

describe('NotaListino', () => {
  it('la regione annunciata esiste PRIMA della proposta: una regione che nasce col suo testo spesso non si sente', () => {
    const props = { quantita: 1, importoScritto: null, onUsaListino: () => {} }
    const { container, rerender } = render(<NotaListino listino={[]} {...props} />)
    const regione = container.querySelector('[aria-live="polite"]')
    expect(regione).not.toBeNull()
    expect(regione).toHaveTextContent('')
    rerender(<NotaListino listino={LISTINO} {...props} />)
    expect(container.querySelector('[aria-live="polite"]')).toBe(regione)
    expect(regione).toHaveTextContent(/Da listino: €.4,00 \(1 singolo\)/)
  })

  it('con un ticket solo l’avviso si legge al singolare', () => {
    render(<NotaListino quantita={1} importoScritto={null} onUsaListino={() => {}}
      listino={[{ label: 'Ticket singolo', pezzi: 1, costo: 4 }, { label: 'Promo', pezzi: 2, costo: 4 }]} />)
    expect(screen.getByText(/^2 ticket costano €.4,00, come 1 ticket\.$/)).toBeInTheDocument()
  })
})
