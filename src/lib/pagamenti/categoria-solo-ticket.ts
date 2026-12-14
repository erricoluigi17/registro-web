import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logEvento } from '@/lib/logging/logger'
import { rispostaGuastoDb } from '@/lib/pagamenti/guasto-db'

/**
 * UNA VOCE DI CATEGORIA MENSA NASCE SOLO DA UNA RICARICA DI TICKET.
 * (Decisione del titolare, 14/12/2026 — le guardie in un posto solo.)
 *
 * PERCHÉ ESISTE. I soldi della mensa si potevano registrare in due modi che a schermo si
 * somigliano: la ricarica (`ricarica_ticket_mensa`, o una riga `voci_ticket` di una transazione:
 * voce + incasso + saldo + registro, tutto insieme) e una voce NORMALE di categoria Mensa, che
 * scrive solo la contabilità. Misurato in produzione il 14/12/2026: 429 voci Mensa pagate senza
 * un solo ticket accreditato, 5.771 €, 75 bambini con il saldo sotto zero pur avendo pagato.
 * Nessun errore, nessun log: la voce era «valida».
 *
 * COSA FA. Chi sta per creare una voce con una categoria scelta dal client chiama
 * `rifiutaVoceSoloTicket` PRIMA di scrivere: se la categoria è Mensa la voce non nasce
 * (`400 VOCE_MENSA_SOLO_TICKET`) e la risposta dice dove andare. Le ricariche non passano da
 * qui: la voce Mensa la crea il database, nella stessa transazione del movimento.
 *
 * ⚠️ UN ERRORE DI LETTURA NON LASCIA PASSARE. PostgREST non lancia: restituisce `{ error }`.
 * Senza sapere che categoria è, la voce non nasce (500) — altrimenti la guardia si spegnerebbe
 * in silenzio proprio quando il database arranca, cioè come è nato questo difetto.
 *
 * La categoria si riconosce dallo `slug`: `mensa` è una categoria di sistema, la stessa che
 * `ricarica_ticket_mensa` cerca con `WHERE slug = 'mensa'`.
 */
export const SLUG_CATEGORIA_SOLO_TICKET = 'mensa'

export type EsitoCategoriaSoloTicket =
  | { esito: 'libera' }
  | { esito: 'solo_ticket' }
  | { esito: 'non_letta'; error: unknown }

/**
 * Fra queste categorie ce n'è una che ammette solo ticket? Niente categoria = `libera`
 * (una voce senza categoria non è una voce Mensa). Non logga e non risponde: decide soltanto,
 * così la usa anche chi non restituisce una `NextResponse` (`registraConciliazione`).
 */
export async function leggiCategoriaSoloTicket(
  supabase: SupabaseClient,
  categoriaIds: readonly (string | null | undefined)[],
): Promise<EsitoCategoriaSoloTicket> {
  const ids = [...new Set(categoriaIds.filter((c): c is string => typeof c === 'string' && c !== ''))]
  if (ids.length === 0) return { esito: 'libera' }

  const { data, error } = await supabase.from('payment_categories').select('id, slug').in('id', ids)
  if (error) return { esito: 'non_letta', error }

  const righe = (data ?? []) as { id: string; slug?: string | null }[]
  return righe.some((c) => c.slug === SLUG_CATEGORIA_SOLO_TICKET) ? { esito: 'solo_ticket' } : { esito: 'libera' }
}

/** La riga di log del rifiuto. Solo uuid e numeri: la descrizione della voce è testo libero. */
export function logVoceSoloTicketRifiutata(operazione: string, contesto: Record<string, string | number | null> = {}): void {
  logEvento('pagamento', 'warn', { operazione, esito: 'voce_mensa_senza_ticket_rifiutata', ...contesto })
}

/**
 * La guardia per le route: `null` = si può creare la voce; altrimenti la risposta da restituire
 * così com'è (400 con il codice, o 500 se la categoria non si è potuta leggere).
 */
export async function rifiutaVoceSoloTicket(
  supabase: SupabaseClient,
  categoriaIds: readonly (string | null | undefined)[],
  operazione: string,
  contesto: Record<string, string | number | null> = {},
): Promise<NextResponse | null> {
  const letta = await leggiCategoriaSoloTicket(supabase, categoriaIds)
  if (letta.esito === 'libera') return null
  if (letta.esito === 'non_letta') return rispostaGuastoDb(operazione, 'db:payment_categories', letta.error)

  logVoceSoloTicketRifiutata(operazione, contesto)
  return NextResponse.json(
    {
      error: 'Una voce Mensa non accredita pasti al bambino: registra una ricarica di ticket mensa.',
      codice: 'VOCE_MENSA_SOLO_TICKET',
    },
    { status: 400 },
  )
}
