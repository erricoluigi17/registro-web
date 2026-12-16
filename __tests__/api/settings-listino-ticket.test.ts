import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { DBFinto, Riga, Scrittura } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B, NOME_SEDE_A, NOME_SEDE_B } from '../fixtures/sedi'

// =============================================================================
// `PATCH /api/admin/settings` — il listino dei ticket mensa di una sede (15/12/2026).
//
// `ticket_pacchetti` passava come `z.unknown()`: si poteva salvare un pacchetto senza costo, con
// mezzo ticket, o due prezzi diversi per il ticket singolo. Da oggi quei numeri PROPONGONO un
// importo a chi incassa, quindi si controllano all'ingresso. L'asserzione è sul database finto,
// non solo sullo stato della risposta: un 400 che ha già scritto non protegge nessuno.
// =============================================================================

const h = vi.hoisted(() => ({
  requireStaff: vi.fn(),
  db: {} as DBFinto,
  tabelle: [] as string[],
  scritture: [] as Scrittura[],
  errori: {} as Record<string, { code: string }>,
  logEvento: vi.fn(),
}))

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: h.requireStaff }))
vi.mock('@/lib/logging/logger', async (importActual) => {
  const vero = await importActual<typeof import('@/lib/logging/logger')>()
  h.logEvento.mockImplementation(vero.logEvento)
  return { ...vero, logEvento: h.logEvento }
})
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase } = await import('../fixtures/finto-supabase')
  return {
    createAdminClient: async () => creaFintoSupabase(h.db, h.tabelle, { scritture: h.scritture, errori: h.errori }),
    createClient: async () => creaFintoSupabase(h.db, h.tabelle, { scritture: h.scritture, errori: h.errori }),
  }
})

import { PATCH } from '@/app/api/admin/settings/route'

const VECCHIO = [{ label: 'TICKET MENSA', pezzi: 20, costo: 60 }]
const NUOVO = [{ label: 'Ticket singolo', pezzi: 1, costo: 4 }, { label: 'TICKET MENSA', pezzi: 20, costo: 60 }]

const patch = (corpo: unknown) =>
  PATCH(new NextRequest('http://localhost/api/admin/settings', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }))

const impostazioni = (sede: string): Riga | undefined => h.db.admin_settings.find((s) => s.scuola_id === sede)
const salvataggi = () =>
  h.logEvento.mock.calls.filter(([, , c]) => (c as { esito?: string })?.esito === 'listino-ticket-salvato')

beforeEach(() => {
  vi.clearAllMocks()
  h.db = {
    schools: [{ id: SEDE_A, nome: NOME_SEDE_A }, { id: SEDE_B, nome: NOME_SEDE_B }],
    scuole: [{ id: SEDE_A, attiva: true }, { id: SEDE_B, attiva: true }],
    utenti_scuole: [{ utente_id: 'admin-1', scuola_id: SEDE_A }, { utente_id: 'admin-1', scuola_id: SEDE_B }],
    admin_settings: [
      { scuola_id: SEDE_A, retta_giorno_scadenza: 5, ticket_pacchetti: VECCHIO },
      { scuola_id: SEDE_B, retta_giorno_scadenza: 9, ticket_pacchetti: [] },
    ],
  }
  h.tabelle = []
  h.scritture = []
  h.errori = {}
  h.requireStaff.mockResolvedValue({ user: { id: 'admin-1', role: 'admin', scuola_id: SEDE_A } })
})

describe('PATCH /api/admin/settings — listino dei ticket', () => {
  it('salva il listino SOLO sulla sede dichiarata, e lo registra', async () => {
    const res = await patch({ scuola_id: SEDE_B, ticket_pacchetti: NUOVO })
    expect(res.status).toBe(200)
    expect(impostazioni(SEDE_B)?.ticket_pacchetti).toEqual(NUOVO)
    expect(impostazioni(SEDE_A)?.ticket_pacchetti).toEqual(VECCHIO)
    expect(salvataggi()).toEqual([
      ['config', 'info', expect.objectContaining({ esito: 'listino-ticket-salvato', scuola_id: SEDE_B, n: 2 })],
    ])
  })

  it('un listino vuoto è ammesso: la sede toglie i suoi prezzi', async () => {
    expect((await patch({ scuola_id: SEDE_A, ticket_pacchetti: [] })).status).toBe(200)
    expect(impostazioni(SEDE_A)?.ticket_pacchetti).toEqual([])
  })

  it.each([
    ['mezzo ticket', [{ label: 'x', pezzi: 1.5, costo: 4 }]],
    ['zero pezzi', [{ label: 'x', pezzi: 0, costo: 4 }]],
    ['costo negativo', [{ label: 'x', pezzi: 10, costo: -1 }]],
    ['costo con tre decimali', [{ label: 'x', pezzi: 10, costo: 3.333 }]],
    ['costo mancante', [{ label: 'x', pezzi: 10, costo: null }]],
    ['due prezzi per il ticket singolo', [{ label: 'a', pezzi: 1, costo: 4 }, { label: 'b', pezzi: 1, costo: 5 }]],
    ['non è una lista', { label: 'x', pezzi: 1, costo: 4 }],
  ])('rifiuta %s con 400 e non scrive niente', async (_caso, listino) => {
    const res = await patch({ scuola_id: SEDE_A, ticket_pacchetti: listino })
    expect(res.status).toBe(400)
    expect(h.scritture.filter((s) => s.tabella === 'admin_settings')).toEqual([])
    expect(impostazioni(SEDE_A)?.ticket_pacchetti).toEqual(VECCHIO)
  })

  it('importi con due decimali passano: 4,10 € non è un errore di virgola mobile', async () => {
    const res = await patch({ scuola_id: SEDE_A, ticket_pacchetti: [{ label: '', pezzi: 1, costo: 4.1 }] })
    expect(res.status).toBe(200)
  })

  it('chi salva un’altra impostazione non tocca il listino e non lascia il suo log', async () => {
    expect((await patch({ scuola_id: SEDE_A, retta_giorno_scadenza: 7 })).status).toBe(200)
    expect(impostazioni(SEDE_A)?.ticket_pacchetti).toEqual(VECCHIO)
    expect(salvataggi()).toEqual([])
  })
})
