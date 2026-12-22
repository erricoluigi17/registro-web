import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RettaDopoRitiro, SceltaRettaAlRitiro } from '@/components/features/admin/RettaDopoRitiro'
import { PagamentiRitiratoCard } from '@/components/features/parent/home/PagamentiRitiratoCard'

const STATO = {
  disponibile: true, ritirato: true, attivo: false, cambiato_il: null, cambiato_da: null, impedimento: null,
  anno: '2026/27', mesi_da_generare: [], senza_importo: false,
}
const NOME = /Continua a pagare la retta/
const chiama = vi.fn()
const risposta = (corpo: unknown, ok = true, status = ok ? 200 : 409) => Promise.resolve({ ok, status, json: async () => corpo })
const leggi = (stato: object, puo = true) => chiama.mockImplementation(() => risposta({ stato: { ...STATO, ...stato }, puo_cambiare: puo }))

beforeEach(() => { chiama.mockReset(); vi.stubGlobal('fetch', chiama) })
afterEach(() => vi.unstubAllGlobals())

describe('nella scheda di chi è già ritirato', () => {
  it('acceso: dice chi l’ha cambiato e quali mesi sono rimasti indietro', async () => {
    leggi({ attivo: true, cambiato_il: '2026-12-01T09:30:00Z', cambiato_da: 'Persona Prova', mesi_da_generare: ['2026-11-01', '2026-12-01'] })
    render(<RettaDopoRitiro alunnoId="alu-1" />)
    expect((await screen.findByRole('switch', { name: NOME })).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/Persona Prova/).textContent).toContain('01/12/2026')
    expect(screen.getByText(/ancora da generare/).textContent).toMatch(/novembre 2026, dicembre 2026/)
  })

  it('il clic scrive il valore opposto e mostra lo stato che torna dal server', async () => {
    leggi({})
    render(<RettaDopoRitiro alunnoId="alu-1" />)
    const interruttore = await screen.findByRole('switch', { name: NOME })
    chiama.mockImplementation(() => risposta({ success: true, stato: { ...STATO, attivo: true } }))
    fireEvent.click(interruttore)
    await waitFor(() => expect(interruttore.getAttribute('aria-checked')).toBe('true'))
    expect(JSON.parse(chiama.mock.calls[1][1].body)).toEqual({ alunno_id: 'alu-1', attivo: true })
  })

  it('un rifiuto resta scritto e l’interruttore non si muove', async () => {
    leggi({})
    render(<RettaDopoRitiro alunnoId="alu-1" />)
    const interruttore = await screen.findByRole('switch', { name: NOME })
    chiama.mockImplementation(() => risposta({ error: 'x', codice: 'RETTA_DOPO_RITIRO_ANNO_CHIUSO' }, false))
    fireEvent.click(interruttore)
    expect((await screen.findByRole('alert')).textContent).toMatch(/anno scolastico del ritiro è chiuso/)
    expect(interruttore.getAttribute('aria-checked')).toBe('false')
  })

  it.each([
    ['chi non può cambiarlo', {}, false, /direzione e la segreteria/],
    ['un bambino esente', { impedimento: 'esente' }, true, /esente dalla retta/],
    ['un bambino a carico di un fratello', { impedimento: 'a_carico' }, true, /fratello o una sorella/],
  ])('%s vede il motivo e un interruttore spento', async (_n, stato, puo, motivo) => {
    leggi(stato, puo)
    render(<RettaDopoRitiro alunnoId="alu-1" />)
    expect((await screen.findByRole('switch', { name: NOME })).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(motivo)).toBeTruthy()
  })

  it('dove la funzione non c’è (database non migrato) non compare niente', async () => {
    chiama.mockImplementation(() => risposta({ stato: { disponibile: false, motivo: 'schema' }, puo_cambiare: true }))
    const { container } = render(<RettaDopoRitiro alunnoId="alu-1" />)
    await waitFor(() => expect(chiama).toHaveBeenCalled())
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })

  it('una lettura caduta si dice, e si può riprovare', async () => {
    chiama.mockImplementation(() => risposta({ error: 'x' }, false, 500))
    render(<RettaDopoRitiro alunnoId="alu-1" />)
    const riprova = await screen.findByRole('button', { name: 'Riprova' })
    leggi({ attivo: true })
    fireEvent.click(riprova)
    expect(await screen.findByRole('switch', { name: NOME })).toBeTruthy()
  })
})

describe('nel riquadro del ritiro', () => {
  it('parte spento, e il clic avvisa la scheda senza scrivere niente', async () => {
    leggi({ ritirato: false })
    const cambia = vi.fn()
    render(<SceltaRettaAlRitiro alunnoId="alu-1" valore={false} onChange={cambia} />)
    const interruttore = await screen.findByRole('switch', { name: NOME })
    expect(interruttore.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(interruttore)
    expect(cambia).toHaveBeenCalledWith(true)
    expect(chiama).toHaveBeenCalledTimes(1)
  })
})

describe('nella home della famiglia', () => {
  it('somma le voci aperte, senza contare due volte il padre delle rate, e porta ai pagamenti', async () => {
    chiama.mockImplementation(() => risposta({ data: [
      { residuo: 100, scadenza: '2027-01-05', tipo: 'singolo' }, { residuo: 50.5, scadenza: '2026-12-05', tipo: 'rata' },
      { residuo: 999, scadenza: '2026-10-01', tipo: 'padre' }, { residuo: 0, scadenza: '2026-09-05', tipo: 'singolo' },
    ] }))
    render(<PagamentiRitiratoCard parentId="gen-1" />)
    expect((await screen.findByText(/Da pagare/)).textContent).toContain('150,50')
    expect(screen.getByText(/Prima scadenza/).textContent).toContain('5 dicembre 2026')
    expect(screen.getByRole('link', { name: 'Vai ai pagamenti' }).getAttribute('href')).toBe('/parent/pagamenti')
  })

  it('genitori separati: quello che ha pagato l’altro non si toglie dalla quota di chi guarda', async () => {
    chiama.mockImplementation(() => risposta({ data: [
      { importo: 150, importo_pagato: 150, residuo: 0, scadenza: '2027-01-05', tipo: 'split', stato: 'parziale' },
      { importo: 150, importo_pagato: 300, residuo: 0, scadenza: '2026-12-05', tipo: 'split', stato: 'pagato' },
    ] }))
    render(<PagamentiRitiratoCard parentId="gen-1" />)
    expect((await screen.findByText(/Da pagare/)).textContent).toContain('150,00')
    expect(screen.getByText(/Prima scadenza/).textContent).toContain('5 gennaio 2027')
  })

  it('se i pagamenti non si leggono il link resta, e nessuno scrive «niente da pagare»', async () => {
    chiama.mockImplementation(() => risposta({}, false, 500))
    render(<PagamentiRitiratoCard parentId="gen-1" />)
    await waitFor(() => expect(chiama).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'Vai ai pagamenti' })).toBeTruthy()
    expect(screen.queryByText(/niente da pagare/)).toBeNull()
  })
})
