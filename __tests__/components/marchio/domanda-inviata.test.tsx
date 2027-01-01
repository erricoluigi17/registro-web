import { createRef } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PannelloConferma } from '@/components/features/public/wizard/pezzi-wizard-pubblico'

describe('PannelloConferma (candidatura e anagrafica del personale)', () => {
  it('il Sindaco arriva in marcia; titolo, annuncio e fuoco restano quelli di prima', () => {
    const titolo = createRef<HTMLHeadingElement>()
    const { container } = render(<PannelloConferma titolo="Candidatura inviata" corpo="Ti scriviamo noi." riferimento={titolo} />)
    expect(container.querySelectorAll('[data-sindaco="marcia"]')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Ti scriviamo noi.')
    titolo.current!.focus()
    expect(screen.getByRole('heading', { level: 2, name: 'Candidatura inviata' })).toHaveFocus()
  })
})
