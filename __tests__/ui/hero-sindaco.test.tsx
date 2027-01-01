import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { HeroCard } from '@/components/features/shell/HeroCard'
import { PageHeaderCard } from '@/components/ui/PageHeaderCard'

describe('dove il Sindaco si muove e dove resta fermo', () => {
  it('saluta nel riquadro delle home', () => {
    const { container } = render(<HeroCard title="Buongiorno" />)
    expect(container.querySelectorAll('[data-sindaco="saluto"]')).toHaveLength(1)
    expect(container.querySelector('img[src*="mascot-hero"]')).toBeNull()
  })

  it('nelle intestazioni delle pagine interne resta la foto ferma', () => {
    const { container } = render(<PageHeaderCard eyebrow="Scuola" title="Avvisi" />)
    expect(container.querySelector('[data-sindaco]')).toBeNull()
    expect(container.querySelector('img[src*="mascot-hero"]')).not.toBeNull()
  })
})
