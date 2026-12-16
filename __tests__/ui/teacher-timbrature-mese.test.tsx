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

  it('orari comprensibili: mai «8:17 – –» né «– – –»', async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      new Response(JSON.stringify({
        giornate: [
          giorno('2026-11-09', { turno: { inizio: '08:00', fine: '16:00' }, entrata: '2026-11-09T07:17:00Z', uscita: null }),
          giorno('2026-11-10', { turno: { inizio: '08:00', fine: '16:00' }, entrata: '2026-11-10T07:17:00Z', uscita: null, timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T07:17:00Z' }] }),
          giorno('2026-11-06', { turno: { inizio: '08:00', fine: '16:00' }, entrata: null, uscita: null, timbrature: [], stato: 'non_timbrato' }),
        ],
        riepilogo,
      }), { status: 200 }))
    const { container } = render(<TimbratureMesePage />)
    await act(async () => {})
    expect(await screen.findByText('8:17 – uscita non timbrata')).toBeInTheDocument()
    // oggi: solo l'entrata
    expect(screen.getByText('8:17')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/–\s*–/)
  })

  it('un ritardo da decidere lo dice anche sulla riga del giorno, come il riepilogo in alto', async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      new Response(JSON.stringify({
        giornate: [giorno('2026-11-09', { turno: { inizio: '08:00', fine: '16:00' }, stato: 'ritardo_da_decidere', minutiRitardo: 75 })],
        riepilogo,
      }), { status: 200 }))
    render(<TimbratureMesePage />)
    await act(async () => {})
    expect(await screen.findByText(/In ritardo di 75 minuti · da decidere/)).toBeInTheDocument()
  })

  it('«Il mio mese» e «Rileggi l’informativa» hanno un’area di tocco da 44 px', async () => {
    render(<TimbratureMesePage />)
    await act(async () => {})
    expect((await screen.findByText('Rileggi l’informativa')).className).toContain('min-h-[44px]')
  })

  it('l’informativa si rilegge dal mese', async () => {
    render(<TimbratureMesePage />)
    await act(async () => {})
    expect(await screen.findByText('Rileggi l’informativa')).toBeInTheDocument()
    expect(screen.getByText(/la segreteria la corregge a mano/)).toBeInTheDocument()
    expect(screen.getByText(/I tentativi con un codice sbagliato lasciano una traccia/)).toBeInTheDocument()
  })
})
