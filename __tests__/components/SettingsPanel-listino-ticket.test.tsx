import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

import { SEDE_A, SEDE_B } from '../fixtures/sedi'

/**
 * Impostazioni → «Listino ticket mensa» (15/12/2026).
 *
 * Il difetto di partenza: la sezione riceveva `scuolaId` e non lo mandava, né leggendo né salvando, e il
 * server ripiegava sul cookie delle sedi. Con due schede aperte (Giugliano nella prima, Aversa scelta
 * dopo nella seconda) il salvataggio della prima finiva su Aversa, in silenzio.
 * Qui si misura che ogni sede legge e scrive il SUO listino, che il ticket singolo è la voce da un
 * pezzo, e che un listino non caricato non si può sovrascrivere con uno vuoto.
 */

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }))
vi.mock('next/link', async () => {
  const React = await import('react')
  return { default: ({ children, href }: { children?: React.ReactNode; href: string }) => React.createElement('a', { href }, children) }
})
vi.mock('@/lib/context/calendario-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/context/calendario-context')>()),
  useCalendarioDi: () => [],
}))

import { SettingsPanel } from '@/components/features/admin/settings/SettingsPanel'
import { logClient } from '@/lib/logging/client'

type Voce = { label: string; pezzi: number; costo: number }
let listini: Record<string, Voce[]>
let statoGet: number
const patch: Record<string, unknown>[] = []

const risposta = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response

beforeEach(() => {
  patch.length = 0
  statoGet = 200
  listini = { [SEDE_A]: [{ label: 'TICKET MENSA', pezzi: 20, costo: 60 }], [SEDE_B]: [] }
  vi.mocked(logClient).mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(url), 'http://x')
    if (u.pathname !== '/api/admin/settings') return risposta({ success: true, data: [] })
    if (init?.method === 'PATCH') {
      const corpo = JSON.parse(String(init.body)) as Record<string, unknown>
      patch.push(corpo)
      return risposta({ success: true, data: {} })
    }
    const sede = u.searchParams.get('scuola_id')
    // Le altre sezioni del pannello non interessano: senza sede, il 400 vero del server.
    if (!sede) return risposta({ error: 'Sede da specificare', codice: 'SEDE_DA_SPECIFICARE' }, 400)
    if (statoGet !== 200) return risposta({ error: 'no' }, statoGet)
    return risposta({ success: true, data: { scuola_id: sede, ticket_pacchetti: listini[sede] } })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const sezione = async () => {
  const titolo = await screen.findByRole('heading', { name: /Listino ticket mensa/ })
  return within(titolo.closest('section') as HTMLElement)
}
const listinoSalvato = () => patch.filter((p) => 'ticket_pacchetti' in p)

describe('Impostazioni · listino dei ticket mensa della sede', () => {
  it('legge il listino della sede scelta e calcola il prezzo a ticket del pacchetto', async () => {
    render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    const s = await sezione()
    expect(await s.findByDisplayValue('TICKET MENSA')).toBeInTheDocument()
    expect(s.getByLabelText('Pezzi')).toHaveValue(20)
    expect(s.getByLabelText('Costo totale (€)')).toHaveValue(60)
    expect(s.getByText(/^Prezzo a ticket: €.3,00$/)).toBeInTheDocument()
    expect(s.getByLabelText('Prezzo del ticket singolo (€)')).toHaveValue(null)
  })

  it('salva il singolo come voce da un pezzo, sulla sede scelta', async () => {
    render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    const s = await sezione()
    fireEvent.change(await s.findByLabelText('Prezzo del ticket singolo (€)'), { target: { value: '4' } })
    fireEvent.click(s.getByRole('button', { name: /Salva/ }))
    expect(await s.findByText('Listino salvato.')).toBeInTheDocument()
    expect(listinoSalvato()).toEqual([{
      scuola_id: SEDE_A,
      ticket_pacchetti: [
        { label: 'Ticket singolo', pezzi: 1, costo: 4 },
        { label: 'TICKET MENSA', pezzi: 20, costo: 60 },
      ],
    }])
  })

  it('il singolo già salvato torna nel suo campo, non fra i pacchetti; svuotarlo lo toglie', async () => {
    listini[SEDE_A] = [{ label: 'Ticket singolo', pezzi: 1, costo: 4 }, { label: 'TICKET MENSA', pezzi: 20, costo: 60 }]
    render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    const s = await sezione()
    const singolo = await s.findByLabelText('Prezzo del ticket singolo (€)')
    expect(singolo).toHaveValue(4)
    expect(s.getAllByLabelText('Pezzi')).toHaveLength(1)
    fireEvent.change(singolo, { target: { value: '' } })
    fireEvent.click(s.getByRole('button', { name: /Salva/ }))
    await s.findByText('Listino salvato.')
    expect(listinoSalvato()[0].ticket_pacchetti).toEqual([{ label: 'TICKET MENSA', pezzi: 20, costo: 60 }])
  })

  it('un prezzo del singolo ILLEGGIBILE non passa per «tolto»: si ferma, e quello salvato resta', async () => {
    // Con `type=number` il browser restituisce '' anche per «4€» o per una virgola che non accetta:
    // identico a un campo svuotato, se non si guarda `badInput`.
    listini[SEDE_A] = [{ label: 'Ticket singolo', pezzi: 1, costo: 4 }]
    render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    const s = await sezione()
    const singolo = await s.findByLabelText('Prezzo del ticket singolo (€)')
    fireEvent.change(singolo, { target: { value: '' } })
    Object.defineProperty(singolo, 'validity', { configurable: true, value: { badInput: true } })
    fireEvent.click(s.getByRole('button', { name: /Salva/ }))
    expect((await s.findByRole('alert')).textContent).toMatch(/Il prezzo del ticket singolo deve essere un importo/)
    expect(listinoSalvato()).toEqual([])
  })

  it.each([
    ['senza costo', '10', ''],
    ['da un pezzo solo', '1', '4'],
    ['con mezzo ticket', '1.5', '6'],
    ['oltre il massimo che il server accetta', '1001', '6'],
  ])('un pacchetto %s si ferma qui, con la ragione: nessun salvataggio', async (_caso, pezzi, costo) => {
    render(<SettingsPanel userId="u1" scuolaId={SEDE_B} />)
    const s = await sezione()
    fireEvent.click(await s.findByRole('button', { name: /Aggiungi pacchetto/ }))
    fireEvent.change(s.getByLabelText('Pezzi'), { target: { value: pezzi } })
    fireEvent.change(s.getByLabelText('Costo totale (€)'), { target: { value: costo } })
    fireEvent.click(s.getByRole('button', { name: /Salva/ }))
    expect((await s.findByRole('alert')).textContent).toMatch(/numero intero di pezzi, da 2 a 1000/)
    expect(listinoSalvato()).toEqual([])
  })

  it('listino NON caricato: si dice, si registra, e non c’è un modulo vuoto da salvare sopra quello vero', async () => {
    statoGet = 403
    render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    const s = await sezione()
    const avviso = await s.findByRole('alert')
    expect(avviso.textContent).toMatch(/Non è stato possibile caricare il listino/)
    expect(s.queryByRole('button', { name: /Salva/ })).toBeNull()
    expect(s.queryByLabelText('Prezzo del ticket singolo (€)')).toBeNull()
    expect(vi.mocked(logClient)).toHaveBeenCalledWith(
      expect.objectContaining({ messaggio: 'settings-ticket-non-caricati', stato: 403 }),
    )

    statoGet = 200
    fireEvent.click(s.getByRole('button', { name: /Riprova/ }))
    expect(await s.findByDisplayValue('TICKET MENSA')).toBeInTheDocument()
  })

  it('cambiando sede si vede il listino dell’altra, e ciò che era scritto a metà non la segue', async () => {
    const { rerender } = render(<SettingsPanel userId="u1" scuolaId={SEDE_A} />)
    let s = await sezione()
    fireEvent.change(await s.findByLabelText('Prezzo del ticket singolo (€)'), { target: { value: '9' } })
    rerender(<SettingsPanel userId="u1" scuolaId={SEDE_B} />)
    s = await sezione()
    await waitFor(() => expect(s.getByLabelText('Prezzo del ticket singolo (€)')).toHaveValue(null))
    expect(s.queryByDisplayValue('TICKET MENSA')).toBeNull()
  })
})
