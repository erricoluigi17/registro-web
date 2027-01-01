import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import path from 'node:path'
import OfflinePage from '@/app/offline/page'
import { OfflineBadge } from '@/components/ui/OfflineBadge'
import { LETTERE } from '@/lib/marchio/logo'

const leggi = (relativo: string) => fs.readFileSync(path.join(process.cwd(), relativo), 'utf8')

/** Il documento come lo rende il server: è ciò che finisce nella memoria del telefono. */
function htmlDelServer() {
  const contenitore = document.createElement('div')
  contenitore.innerHTML = renderToStaticMarkup(<OfflinePage />)
  return contenitore
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('/offline — la scritta senza rete', () => {
  it('è già nell’HTML del server: lettere grigie, un solo puntino giallo, tre archi', () => {
    const disegni = htmlDelServer().querySelectorAll('[data-senza-rete="scritta"]')
    expect(disegni).toHaveLength(1)
    const disegno = disegni[0]
    expect(disegno.getAttribute('aria-hidden')).toBe('true')
    // Le otto lettere e il ®: le due «i» sono divise, quindi il puntino non è dentro il gambo.
    expect(disegno.querySelectorAll('[data-lettera]')).toHaveLength(LETTERE.length)
    expect(disegno.querySelectorAll('[data-puntino="giallo"]')).toHaveLength(1)
    expect(disegno.querySelectorAll('[data-arco]')).toHaveLength(3)
  })

  it('nessuno script nuovo: restano i due di oggi', () => {
    expect(htmlDelServer().querySelectorAll('script')).toHaveLength(2)
  })

  it('le animazioni sono solo CSS e toccano solo l’opacità', () => {
    const componente = leggi('src/components/marchio/SenzaRete.tsx')
    expect(componente).not.toMatch(/'use client'|useEffect|useState|\.animate\(|requestAnimationFrame/)

    const stili = leggi('src/components/marchio/senza-rete.module.css')
    const fotogrammi = stili.slice(stili.indexOf('@keyframes'), stili.indexOf('@media'))
    const proprieta = [...fotogrammi.matchAll(/^\s*([a-z-]+)\s*:/gm)].map((m) => m[1])
    expect(proprieta.length).toBeGreaterThan(0)
    expect(new Set(proprieta)).toEqual(new Set(['opacity']))
  })

  it('con «riduci movimento» gli archi sono fermi e visibili', () => {
    const stili = leggi('src/components/marchio/senza-rete.module.css')
    const ridotto = stili.slice(stili.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(ridotto).toMatch(/\.arco\s*\{[^}]*animation:\s*none/)
    // A riposo l'arco ha un'opacità sua: senza animazione non sparisce.
    const fermo = stili.match(/^\.arco\s*\{[^}]*?opacity:\s*([\d.]+)/m)
    expect(Number(fermo?.[1])).toBeGreaterThan(0.5)
  })
})

describe('OfflineBadge', () => {
  beforeEach(() => vi.useFakeTimers())

  it('senza rete mostra il testo di oggi, col puntino e i tre archi', () => {
    const { getByRole } = render(<OfflineBadge offline />)
    expect(getByRole('status').textContent).toBe('Dati non aggiornati — offline')
    const disegno = getByRole('status').querySelector('[data-senza-rete="puntino"]')!
    expect(disegno.getAttribute('aria-hidden')).toBe('true')
    expect(disegno.querySelectorAll('[data-arco]')).toHaveLength(3)
    // Il badge resta piccolo: niente scritta intera.
    expect(disegno.querySelectorAll('[data-lettera]')).toHaveLength(0)
  })

  it('montato con la rete non mostra niente', () => {
    const { container } = render(<OfflineBadge offline={false} />)
    expect(container.innerHTML).toBe('')
  })

  it('quando la rete torna dice «Di nuovo in linea» per 2 secondi, poi niente', () => {
    const { container, queryByRole, rerender } = render(<OfflineBadge offline />)
    rerender(<OfflineBadge offline={false} />)
    expect(queryByRole('status')?.textContent).toBe('Di nuovo in linea')

    act(() => vi.advanceTimersByTime(1999))
    expect(queryByRole('status')?.textContent).toBe('Di nuovo in linea')

    act(() => vi.advanceTimersByTime(1))
    expect(container.innerHTML).toBe('')
  })

  it('se la rete ricade durante i 2 secondi torna subito l’avviso, e ci resta', () => {
    const { queryByRole, rerender } = render(<OfflineBadge offline />)
    rerender(<OfflineBadge offline={false} />)
    act(() => vi.advanceTimersByTime(1000))
    rerender(<OfflineBadge offline />)
    expect(queryByRole('status')?.textContent).toBe('Dati non aggiornati — offline')
    act(() => vi.advanceTimersByTime(5000))
    expect(queryByRole('status')?.textContent).toBe('Dati non aggiornati — offline')
  })

  it.each([
    'src/app/(dashboard)/parent/avvisi/page.tsx',
    'src/app/(dashboard)/parent/diary/page.tsx',
    'src/components/features/parent/mensa/MensaCalendar.tsx',
  ])('%s lo tiene montato quando la rete torna', (file) => {
    const sorgente = leggi(file)
    expect(sorgente).toMatch(/<OfflineBadge offline=\{\w+\} \/>/)
    // Con `{offline && …}` il componente sparirebbe prima di poter dire che la rete è tornata.
    expect(sorgente).not.toMatch(/(offline|menuOffline)\s*&&[^\n]*\n(\s*<div[^\n]*\n)?\s*<OfflineBadge/)
  })
})

describe('ripiego nativo — stessa grafica', () => {
  const pagina = leggi('mobile/www/offline.html')
  const documento = new DOMParser().parseFromString(pagina, 'text/html')

  it('ha la scritta grigia coi tracciati ufficiali, il puntino giallo e tre archi', () => {
    const disegno = documento.querySelector('[data-senza-rete="scritta"]')!
    expect(disegno.getAttribute('aria-hidden')).toBe('true')
    expect(disegno.querySelectorAll('[data-lettera]')).toHaveLength(LETTERE.length)
    expect(disegno.querySelectorAll('[data-puntino="giallo"]')).toHaveLength(1)
    expect(disegno.querySelectorAll('[data-arco]')).toHaveLength(3)
  })

  it('i tracciati sono gli stessi di quella servita dal sito, uno per uno', () => {
    const tracciati = (radice: ParentNode) =>
      [...radice.querySelectorAll('[data-senza-rete="scritta"] path')].map((p) => p.getAttribute('d'))
    // Senza questa riga due pagine senza scritta risulterebbero «uguali».
    expect(tracciati(htmlDelServer()).length).toBeGreaterThan(LETTERE.length)
    expect(tracciati(documento)).toEqual(tracciati(htmlDelServer()))
  })

  it('con «riduci movimento» gli archi sono fermi', () => {
    expect(pagina).toMatch(/prefers-reduced-motion:\s*reduce/)
  })
})
