import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }))

import { caricaListinoTicket } from '@/components/features/admin/pagamenti/carica-listino-ticket'
import { logClient } from '@/lib/logging/client'
import { SEDE_A } from '../fixtures/sedi'

// I guasti (403, rete, risposta inattesa, altra sede) si misurano dalle schermate che lo usano.
// Qui resta ciò che a schermo non si vede: una voce illeggibile che sparisce dal listino.
describe('caricaListinoTicket — le voci scartate lasciano una traccia', () => {
  beforeEach(() => vi.mocked(logClient).mockClear())
  afterEach(() => vi.unstubAllGlobals())
  const conListino = (ticket_pacchetti: unknown[]) =>
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ success: true, data: { scuola_id: SEDE_A, ticket_pacchetti } }),
    })))

  it('una voce senza costo non si propone, e si registra', async () => {
    conListino([{ label: 'Venti', pezzi: 20, costo: 60 }, { label: 'Rotto', pezzi: 10, costo: null }])
    const esito = await caricaListinoTicket({ userId: 'u1', sede: SEDE_A, contesto: 'prova' })
    expect(esito).toEqual({ ok: true, listino: [{ label: 'Venti', pezzi: 20, costo: 60 }] })
    expect(vi.mocked(logClient).mock.calls.map(([x]) => x.messaggio)).toEqual(['prova-voci-scartate'])
  })

  it('un listino buono non registra niente', async () => {
    conListino([{ label: 'Venti', pezzi: 20, costo: 60 }])
    expect((await caricaListinoTicket({ userId: 'u1', sede: SEDE_A, contesto: 'prova' })).ok).toBe(true)
    expect(logClient).not.toHaveBeenCalled()
  })
})
