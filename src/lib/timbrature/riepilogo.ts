import type { EsitoGiornata } from './giornata'

export interface RiepilogoMese {
  giorniLavorati: number
  ritardiNonComunicati: number
  minutiNonComunicati: number
  ritardiComunicati: number
  minutiComunicati: number
  daDecidere: number
  assenze: number
  nonTimbrate: number
}

/** Totali del mese. I giorni di prova si vedono altrove ma restano fuori dai totali. */
export function riepilogoMese(giornate: Array<EsitoGiornata & { inProva: boolean }>): RiepilogoMese {
  const r: RiepilogoMese = {
    giorniLavorati: 0,
    ritardiNonComunicati: 0,
    minutiNonComunicati: 0,
    ritardiComunicati: 0,
    minutiComunicati: 0,
    daDecidere: 0,
    assenze: 0,
    nonTimbrate: 0,
  }
  for (const g of giornate) {
    if (g.inProva) continue
    if (g.entrata) r.giorniLavorati++
    switch (g.stato) {
      case 'ritardo_non_comunicato':
        r.ritardiNonComunicati++
        r.minutiNonComunicati += g.minutiRitardo
        break
      case 'ritardo_comunicato':
        r.ritardiComunicati++
        r.minutiComunicati += g.minutiRitardo
        break
      case 'ritardo_da_decidere':
        r.daDecidere++
        break
      case 'assente':
        r.assenze++
        break
      case 'non_timbrato':
        r.nonTimbrate++
        break
    }
  }
  return r
}
