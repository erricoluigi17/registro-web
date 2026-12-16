import { istanteCivile } from '@/lib/format/confini-giorno'
import type { Timbratura, Turno } from './giornata'

export type Prossimo = 'entrata' | 'uscita' | null

/**
 * Cosa può timbrare ora l'insegnante. `timbrature` sono quelle VALIDE di oggi, in ordine di tempo.
 *  · nessuna timbratura: l'entrata; ma se il turno è già finito l'entrata dimenticata non si inventa alle 16
 *    (nascerebbe un'entrata falsa): resta l'uscita, con `entrataMancante`, e la segreteria sistema il resto;
 *  · ultima = entrata: l'uscita;
 *  · ultima = uscita: un'altra entrata solo prima della fine del turno, dopo nulla.
 */
export function prossimoVerso(p: {
  giorno: string
  turno: Turno | null
  timbrature: Pick<Timbratura, 'verso'>[]
  adesso: Date
}): { prossimo: Prossimo; entrataMancante: boolean } {
  const fineIso = p.turno ? istanteCivile(p.giorno, `${p.turno.fine}:00`) : null
  const finito = fineIso !== null && p.adesso.getTime() >= Date.parse(fineIso)
  const ultima = p.timbrature[p.timbrature.length - 1]
  if (!ultima) return finito ? { prossimo: 'uscita', entrataMancante: true } : { prossimo: 'entrata', entrataMancante: false }
  if (ultima.verso === 'entrata') return { prossimo: 'uscita', entrataMancante: false }
  return { prossimo: finito ? null : 'entrata', entrataMancante: false }
}
