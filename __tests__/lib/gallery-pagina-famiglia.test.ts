import { describe, it, expect, vi, beforeEach } from 'vitest'

// =============================================================================
// LA PAGINA DI GALLERIA DI UNA FAMIGLIA — la lettura delle righe passa da `leggiVive`.
//
// Quali foto, in che ordine e con che totale lo decide la funzione del database
// (`galleria_pagina_genitore`); qui si leggono soltanto le righe di quegli id. Quella
// lettura dichiara `leggiVive` e non `soloVive`: dal 2026-12 «viva» vuol dire anche
// «già uscita», e sul database E2E non migrato le colonne nuove non ci sono (`42703`):
// un filtro senza via d'uscita non mostrerebbe meno, spegnerebbe la pagina.
// =============================================================================

const h = vi.hoisted(() => ({
  visibilita: vi.fn(),
  logEvento: vi.fn(),
  letture: [] as { filtri: unknown[][] }[],
  esiti: [] as { data: { id: string }[] | null; error: { code: string } | null }[],
}))

vi.mock('@/lib/anno/visibilita-genitore', () => ({ leggiVisibilita: h.visibilita }))
vi.mock('@/lib/logging/logger', () => ({
  logEvento: h.logEvento,
  logErrore: vi.fn(),
  logOk: vi.fn(),
}))

import { paginaGalleriaFamiglia } from '@/lib/gallery/pagina-famiglia'

/** Un finto client: ogni `from().select()` è una lettura nuova che consuma il prossimo esito. */
const supabase = {
  from: () => {
    const lettura = { filtri: [] as unknown[][] }
    h.letture.push(lettura)
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.is = (c: string, v: unknown) => { lettura.filtri.push(['is', c, v]); return b }
    b.not = (c: string, o: string, v: unknown) => { lettura.filtri.push(['not', c, o, v]); return b }
    b.in = (c: string, v: unknown) => { lettura.filtri.push(['in', c, v]); return b }
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(h.esiti.shift() ?? { data: [], error: null }).then(ok, ko)
    return b
  },
} as never

const opzioni = { limit: 20, offset: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  h.letture = []
  h.esiti = []
  h.visibilita.mockResolvedValue({
    stato: 'ok',
    // La funzione del database decide l'ORDINE: `b` prima di `a`.
    righe: [
      { media_id: 'b', totale: 2 },
      { media_id: 'a', totale: 2 },
    ],
  })
})

describe('paginaGalleriaFamiglia — la lettura delle righe', () => {
  it('esclude cestino E programmate, e conserva l’ordine deciso dalla funzione', async () => {
    h.esiti = [{ data: [{ id: 'a' }, { id: 'b' }], error: null }]

    const r = await paginaGalleriaFamiglia(supabase, 'genitore', 'alunno', opzioni)

    expect(r).toMatchObject({ stato: 'ok', totale: 2 })
    expect((r as { media: { id: string }[] }).media.map((m) => m.id)).toEqual(['b', 'a'])
    expect(h.letture).toHaveLength(1)
    expect(h.letture[0].filtri).toEqual([
      ['is', 'eliminato_il', null],
      ['is', 'programmata_per', null],
      ['in', 'id', ['b', 'a']],
    ])
  })

  it('su colonna assente (DB non migrato) degrada: seconda lettura col solo cestino, pagina servita, un warn', async () => {
    h.esiti = [
      { data: null, error: { code: '42703' } },
      { data: [{ id: 'a' }, { id: 'b' }], error: null },
    ]

    const r = await paginaGalleriaFamiglia(supabase, 'genitore', 'alunno', opzioni)

    expect(r.stato).toBe('ok')
    expect(h.letture).toHaveLength(2)
    expect(h.letture[1].filtri).toEqual([
      ['is', 'eliminato_il', null],
      ['in', 'id', ['b', 'a']],
    ])
    expect(h.logEvento).toHaveBeenCalledWith('galleria', 'warn', expect.objectContaining({
      operazione: 'gallery:GET',
      esito: 'degrado-programmate-colonna-assente',
    }))
  })

  it('un errore che non è «colonna assente» resta un guasto: niente ripiego senza filtro', async () => {
    h.esiti = [{ data: null, error: { code: '42501' } }]

    const r = await paginaGalleriaFamiglia(supabase, 'genitore', 'alunno', opzioni)

    expect(r).toEqual({ stato: 'guasto' })
    expect(h.letture).toHaveLength(1)
  })

  it('nessun id dalla funzione: nessuna lettura delle righe', async () => {
    h.visibilita.mockResolvedValue({ stato: 'ok', righe: [{ media_id: null, totale: 0 }] })

    const r = await paginaGalleriaFamiglia(supabase, 'genitore', 'alunno', opzioni)

    expect(r).toEqual({ stato: 'ok', media: [], totale: 0 })
    expect(h.letture).toHaveLength(0)
  })
})
