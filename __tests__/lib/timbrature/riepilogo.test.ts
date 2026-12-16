import { describe, it, expect } from 'vitest'
import { riepilogoMese } from '@/lib/timbrature/riepilogo'
import type { EsitoGiornata } from '@/lib/timbrature/giornata'

const g = (stato: EsitoGiornata['stato'], minuti = 0, inProva = false, entrata: string | null = '2027-03-26T07:00:00Z') => ({
  stato,
  minutiRitardo: minuti,
  oraAttesa: '08:00',
  entrata,
  uscita: null,
  inProva,
})

describe('riepilogoMese', () => {
  it('2 giorni di prova e 3 veri: contano solo i 3 veri', () => {
    const r = riepilogoMese([
      g('ritardo_non_comunicato', 30, true),
      g('assente', 0, true, null),
      g('puntuale'),
      g('ritardo_non_comunicato', 17),
      g('non_timbrato', 0, false, null),
    ])
    expect(r.giorniLavorati).toBe(2)
    expect(r.ritardiNonComunicati).toBe(1)
    expect(r.minutiNonComunicati).toBe(17)
    expect(r.nonTimbrate).toBe(1)
    expect(r.assenze).toBe(0)
  })

  it('somma i minuti e conta ogni categoria', () => {
    const r = riepilogoMese([
      g('ritardo_comunicato', 55),
      g('ritardo_comunicato', 20),
      g('ritardo_da_decidere', 12),
      g('assente', 0, false, null),
      g('riposo', 0, false, null),
    ])
    expect(r).toEqual({
      giorniLavorati: 3,
      ritardiNonComunicati: 0,
      minutiNonComunicati: 0,
      ritardiComunicati: 2,
      minutiComunicati: 75,
      daDecidere: 1,
      assenze: 1,
      nonTimbrate: 0,
    })
  })
})
