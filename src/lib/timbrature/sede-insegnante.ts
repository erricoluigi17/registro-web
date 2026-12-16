import type { SupabaseClient } from '@supabase/supabase-js'
import { leggiRegole, type Esito, type RegoleSede } from './dati'

/**
 * Le regole della sede madre dell'insegnante, se le timbrature ci sono accese. `null` = spente (sede senza
 * regole, interruttore spento, nessuna sede madre): per chi chiama è lo stesso caso della tabella assente.
 */
export async function regoleSeAccese(
  db: SupabaseClient,
  sedeMadre: string | null | undefined,
): Promise<Esito<RegoleSede | null>> {
  if (!sedeMadre) return { ok: true, data: null }
  const r = await leggiRegole(db, [sedeMadre])
  if (!r.ok) return r
  const sede = r.data[0]
  return { ok: true, data: sede && sede.attiva ? sede : null }
}
