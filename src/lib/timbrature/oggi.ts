import type { SupabaseClient } from '@supabase/supabase-js'
import { dataCivile } from '@/i18n/config'
import { leggiGiornate, type Esito, type RegoleSede } from './dati'
import type { Timbratura } from './giornata'
import { prossimoVerso, type Prossimo } from './prossimo'

export interface StatoOggi {
  giorno: string
  turno: { inizio: string; fine: string } | null
  /** 'HH:MM' di Roma: l'ora concordata se c'è, altrimenti l'inizio del turno. Nulla senza turno. */
  oraAttesa: string | null
  timbrature: Timbratura[]
  prossimo: Prossimo
  entrataMancante: boolean
}

/**
 * Com'è oggi la giornata di UNA persona (le sue timbrature valide, in qualunque sede) e cosa può timbrare ora.
 * Lo usano la scheda (`GET oggi`) e il POST: chi timbra è giudicato sullo stesso stato che la scheda ha mostrato.
 */
export async function statoDiOggi(
  db: SupabaseClient,
  p: { regole: RegoleSede; utenteId: string; adesso: Date },
): Promise<Esito<StatoOggi>> {
  const giorno = dataCivile(p.adesso)
  const g = await leggiGiornate(db, { regole: p.regole, dal: giorno, al: giorno, utenteIds: [p.utenteId], adesso: p.adesso })
  if (!g.ok) return g
  const oggi = g.data.find((x) => x.giorno === giorno)
  const turno = oggi?.turno ? { inizio: oggi.turno.inizio, fine: oggi.turno.fine } : null
  const timbrature = oggi?.timbrature ?? []
  const { prossimo, entrataMancante } = prossimoVerso({ giorno, turno: oggi?.turno ?? null, timbrature, adesso: p.adesso })
  return { ok: true, data: { giorno, turno, oraAttesa: oggi?.oraAttesa ?? null, timbrature, prossimo, entrataMancante } }
}
