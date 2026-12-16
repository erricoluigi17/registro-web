/**
 * @vitest-environment jsdom
 *
 * Il mese dell'insegnante: un riposo o una chiusura con una timbratura sopra dicono «Riposo» o «Chiusura» con gli orari
 * (mai «In attesa»), e l'informativa si può rileggere da qui.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'errore' }))

import TimbratureMesePage from '@/app/(dashboard)/teacher/timbrature/page'

const riepilogo = { giorniLavorati: 0, ritardiNonComunicati: 0, minutiNonComunicati: 0, ritardiComunicati: 0, minutiComunicati: 0, daDecidere: 0, assenze: 0, nonTimbrate: 0 }
const giorno = (g: string, extra: Record<string, unknown>) => ({
  giorno: g, stato: 'in_attesa', minutiRitardo: 0, entrata: '2026-11-07T07:00:00Z', uscita: '2026-11-07T12:00:00Z', inProva: false,
  chiusura: false, turno: null, timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-07T07:00:00Z' }], ...extra,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T09:00:00Z') })
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({
      giornate: [
        giorno('2026-11-07', { turno: null }),
        giorno('2026-11-06', { chiusura: true }),
        giorno('2026-11-05', { turno: { inizio: '08:00', fine: '16:00' } }),
      ],
      riepilogo,
    }), { status: 200 })))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('mese insegnante', () => {
  it('riposo e chiusura con una timbratura non sono «In attesa»; un giorno con turno sì', async () => {
    render(<TimbratureMesePage />)
    await act(async () => {})
    expect(await screen.findByText('Riposo')).toBeInTheDocument()
    expect(screen.getByText('Chiusura')).toBeInTheDocument()
    expect(screen.getAllByText('In attesa')).toHaveLength(1)
  })

  it('l’informativa si rilegge dal mese', async () => {
    render(<TimbratureMesePage />)
    await act(async () => {})
    expect(await screen.findByText('Rileggi l’informativa')).toBeInTheDocument()
    expect(screen.getByText(/La segreteria può correggere a mano/)).toBeInTheDocument()
    expect(screen.getByText(/I tentativi con un codice sbagliato lasciano una traccia/)).toBeInTheDocument()
  })
})
