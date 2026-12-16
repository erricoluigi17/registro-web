import type { SupabaseClient } from '@supabase/supabase-js'
import { dataCivile } from '@/i18n/config'
import { leggiRegole, type Esito, type RegoleSede } from './dati'

/**
 * Le regole della sede madre dell'insegnante, se le timbrature ci sono accese. `null` = spente: sede senza regole,
 * interruttore spento, nessuna sede madre, oppure accensione fissata per un giorno che non è ancora arrivato
 * (`attiva_dal` nel futuro). Per chi chiama è lo stesso caso della tabella assente.
 */
export async function regoleSeAccese(
  db: SupabaseClient,
  sedeMadre: string | null | undefined,
  adesso: Date = new Date(),
): Promise<Esito<RegoleSede | null>> {
  if (!sedeMadre) return { ok: true, data: null }
  const r = await leggiRegole(db, [sedeMadre])
  if (!r.ok) return r
  const sede = r.data[0]
  const partita = sede && sede.attiva && (sede.attivaDal === null || sede.attivaDal <= dataCivile(adesso))
  return { ok: true, data: partita ? sede : null }
}
