import type { SupabaseClient } from '@supabase/supabase-js'
import { codiceErrore, fallimento, type Esito } from './dati'

/**
 * L'informativa sulle timbrature (art. 4, c. 3, L. 300/1970): senza presa visione non si timbra.
 * La versione cambia quando cambia il testo (messaggi `timbrature.insegnanteInformativa*`): chi l'ha già letta
 * rivede la nuova una volta sola. La presa visione sta in `informative_personale_viste`, chiusa al client.
 */
export const VERSIONE_INFORMATIVA = '2026-12'

export async function informativaVista(db: SupabaseClient, utenteId: string): Promise<Esito<boolean>> {
  const { data, error } = await db
    .from('informative_personale_viste')
    .select('utente_id')
    .eq('utente_id', utenteId)
    .eq('versione', VERSIONE_INFORMATIVA)
    .limit(1)
  if (error) return fallimento(error)
  return { ok: true, data: (data ?? []).length > 0 }
}

/** Registra la presa visione. Chi l'ha già data (doppio tocco) non è un errore: la chiave primaria dice 23505. */
export async function registraPresaVisione(db: SupabaseClient, utenteId: string): Promise<Esito<true>> {
  const { error } = await db
    .from('informative_personale_viste')
    .insert({ utente_id: utenteId, versione: VERSIONE_INFORMATIVA })
  if (error && codiceErrore(error) !== '23505') return fallimento(error)
  return { ok: true, data: true }
}
