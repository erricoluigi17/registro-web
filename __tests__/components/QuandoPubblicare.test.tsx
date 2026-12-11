import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { axe, toHaveNoViolations } from 'jest-axe'

import itShared from '../../messages/it/shared.json'
import { QuandoPubblicare, orarioValido } from '@/components/features/gallery/QuandoPubblicare'
import { cifreRomaDaIstante } from '@/lib/gallery/orario-programmato'
import { istanteDaLocale } from '@/lib/format/confini-giorno'

/**
 * «QUANDO PUBBLICARE» — la scelta Subito / Programma del caricamento in galleria (compito 10, bozzetto del 10/12/2026).
 *
 * Il componente non decide niente sull'orario: `orarioValido` passa da `istanteProgrammato` (la stessa funzione del
 * server), così lo schermo e il server non possono dire due cose diverse sui 60 giorni.
 */

// «Adesso» fisso: mercoledì 16 dicembre 2026, 10:00 a Roma (09:00 UTC, ora solare). Secondi e millisecondi a zero:
// un orario scelto con i campi data+ora ha sempre i secondi a zero, e il confine dei 60 giorni si prova al minuto.
expect.extend(toHaveNoViolations)

const ADESSO = new Date('2026-12-16T09:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
})
afterEach(() => vi.useRealTimers())

const tra = (ms: number) => new Date(ADESSO.getTime() + ms).toISOString()
const ORA = 3_600_000
const GIORNO = 24 * ORA

function Campo({ iniziale = '', modo = 'programma', disabilitato = false, onModo = vi.fn() }: {
  iniziale?: string; modo?: 'subito' | 'programma'; disabilitato?: boolean; onModo?: (m: 'subito' | 'programma') => void
}) {
  const [istante, setIstante] = useState(iniziale)
  return (
    <QuandoPubblicare modo={modo} onModo={onModo} istante={istante} onIstante={setIstante} programmaDisabilitato={disabilitato} />
  )
}

describe('QuandoPubblicare', () => {
  it('è un gruppo di due radio col nome «Quando pubblicare»; «Subito» è scelta e non mostra giorno né ora', () => {
    render(<Campo modo="subito" />)
    const gruppo = screen.getByRole('radiogroup', { name: itShared.galleriaQuandoTitolo })
    expect(gruppo).toBeInTheDocument()
    const radio = screen.getAllByRole('radio')
    expect(radio).toHaveLength(2)
    expect(screen.getByRole('radio', { name: itShared.galleriaQuandoSubito })).toBeChecked()
    expect(screen.getByRole('radio', { name: itShared.galleriaQuandoProgramma })).not.toBeChecked()
    expect(screen.queryByLabelText(itShared.galleriaQuandoGiorno)).toBeNull()
    expect(screen.queryByLabelText(itShared.galleriaQuandoOra)).toBeNull()
  })

  it('un tocco su «Programma» avvisa il padre; su «Subito» pure', () => {
    const onModo = vi.fn()
    render(<Campo modo="subito" onModo={onModo} />)
    fireEvent.click(screen.getByRole('radio', { name: itShared.galleriaQuandoProgramma }))
    expect(onModo).toHaveBeenCalledWith('programma')
  })

  it('con «Programma» compaiono giorno e ora, e la riga dice quando escono e che le famiglie non vedono nulla', () => {
    render(<Campo iniziale={tra(2 * GIORNO)} />)
    expect(screen.getByLabelText(itShared.galleriaQuandoGiorno)).toBeInTheDocument()
    expect(screen.getByLabelText(itShared.galleriaQuandoOra)).toBeInTheDocument()
    // Fra due giorni, alle 10:00: giovedì 18/12 → «gio 18/12 alle 10:00».
    const riga = screen.getByText(/Escono .*10:00\./)
    expect(riga.textContent).toMatch(/^Escono .*18\/12.* alle 10:00\. Fino ad allora le famiglie non li vedono\.$/)
  })

  it('un orario di oggi si dice «oggi alle …», uno di domani «domani alle …»', () => {
    const { unmount } = render(<Campo iniziale={tra(2 * ORA)} />)
    expect(screen.getByText('Escono oggi alle 12:00. Fino ad allora le famiglie non li vedono.')).toBeInTheDocument()
    unmount()
    render(<Campo iniziale={tra(GIORNO)} />)
    expect(screen.getByText('Escono domani alle 10:00. Fino ad allora le famiglie non li vedono.')).toBeInTheDocument()
  })

  it('un orario già passato dice «Scegli un orario futuro.» e non promette l’uscita', () => {
    render(<Campo iniziale={tra(-ORA)} />)
    expect(screen.getByText('Scegli un orario futuro.')).toBeInTheDocument()
    expect(screen.queryByText(/Escono/)).toBeNull()
  })

  it('oltre 60 giorni dice «Puoi programmare al massimo 60 giorni avanti.»', () => {
    render(<Campo iniziale={tra(61 * GIORNO)} />)
    expect(screen.getByText('Puoi programmare al massimo 60 giorni avanti.')).toBeInTheDocument()
    expect(screen.queryByText(/Escono/)).toBeNull()
  })

  it('l’errore è legato ai campi (aria-describedby) e annunciato', () => {
    render(<Campo iniziale={tra(-ORA)} />)
    const errore = screen.getByText('Scegli un orario futuro.')
    expect(errore).toHaveAttribute('role', 'alert')
    expect(screen.getByLabelText(itShared.galleriaQuandoGiorno).getAttribute('aria-describedby')).toContain(errore.id)
    expect(screen.getByLabelText(itShared.galleriaQuandoOra).getAttribute('aria-describedby')).toContain(errore.id)
  })

  it('con `programmaDisabilitato` la seconda radio è spenta e dice perché', () => {
    render(<Campo modo="subito" disabilitato />)
    const programma = screen.getByRole('radio', { name: itShared.galleriaQuandoProgramma })
    expect(programma).toBeDisabled()
    const spiegazione = screen.getByText('Con una data di competenza passata i contenuti escono subito.')
    expect(programma.getAttribute('aria-describedby')).toContain(spiegazione.id)
    expect(screen.getByRole('radio', { name: itShared.galleriaQuandoSubito })).toBeEnabled()
  })

  it('senza `programmaDisabilitato` la spiegazione non c’è', () => {
    render(<Campo modo="subito" />)
    expect(screen.queryByText(/data di competenza passata/)).toBeNull()
  })

  it('cambiare il giorno scrivendo non azzera l’ora già scelta, e il padre riceve l’istante nuovo', () => {
    const onIstante = vi.fn()
    render(<QuandoPubblicare modo="programma" onModo={vi.fn()} istante={tra(2 * GIORNO)} onIstante={onIstante} />)
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '17:30' } })
    const ultimo = onIstante.mock.calls.at(-1)![0] as string
    expect(cifreRomaDaIstante(ultimo)).toBe('2026-12-18T17:30')
  })

  it('nessuna violazione axe (Subito, Programma valido, Programma con errore, disabilitata)', async () => {
    for (const el of [
      <Campo key="a" modo="subito" />,
      <Campo key="b" iniziale={tra(2 * GIORNO)} />,
      <Campo key="c" iniziale={tra(-ORA)} />,
      <Campo key="d" modo="subito" disabilitato />,
    ]) {
      const { container, unmount } = render(el)
      expect(await axe(container)).toHaveNoViolations()
      unmount()
    }
  })
})

describe('orarioValido', () => {
  it('è falso su una stringa vuota', () => {
    expect(orarioValido('', ADESSO)).toBe(false)
  })
  it('è falso su un istante illeggibile', () => {
    expect(orarioValido('non-una-data', ADESSO)).toBe(false)
  })
  it('è falso su un minuto fa', () => {
    expect(orarioValido(tra(-60_000), ADESSO)).toBe(false)
  })
  it('è falso su 61 giorni avanti', () => {
    expect(orarioValido(tra(61 * GIORNO), ADESSO)).toBe(false)
  })
  it('è vero su 60 giorni esatti (come li conta il server: 60 × 24 ore da adesso)', () => {
    expect(orarioValido(tra(60 * GIORNO), ADESSO)).toBe(true)
  })
  it('è falso un minuto oltre i 60 giorni', () => {
    expect(orarioValido(tra(60 * GIORNO + 60_000), ADESSO)).toBe(false)
  })
  it('è vero su fra un’ora', () => {
    expect(orarioValido(tra(ORA), ADESSO)).toBe(true)
  })
  it('senza «adesso» usa l’orologio vero', () => {
    expect(orarioValido(tra(ORA))).toBe(true)
    expect(orarioValido(tra(-ORA))).toBe(false)
  })
  it('un istante vero di Roma passa dalle stesse cifre del server', () => {
    // 2027-02-10 16:00 a Roma = 15:00 UTC, entro i 60 giorni da 16/12/2026 (56 giorni).
    const iso = istanteDaLocale('2027-02-10T16:00')!
    expect(orarioValido(iso, ADESSO)).toBe(true)
  })
})
