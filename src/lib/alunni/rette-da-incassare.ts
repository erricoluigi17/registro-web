import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { schemaAnnoIndietro } from '@/lib/anno/schema'
import { logErrore, logEvento } from '@/lib/logging/logger'

// =============================================================================
// CHI HA RETTE DA INCASSARE NON SI CANCELLA E NON SI ANONIMIZZA (titolare, 2026-12-22).
//
// Vale per ogni bambino ritirato con una retta non saldata, e per chi continua a pagarla fino a fine anno anche se in questo
// momento non deve niente: senza nome, codice fiscale e intestatario non si sollecita e non si fattura. Protegge anche il
// genitore. Porte: `admin/students/elimina`, `admin/students/libera-spazio`, `admin/gdpr/erase`, `admin/gdpr/candidates`,
// `admin/gdpr/richieste`, e `@/lib/gdpr/orfano` (il genitore raggiunto da un fratello).
//
// La regola è UNA, e sta nel database: `alunni_con_rette_da_incassare`. La usa anche `elimina_alunno_definitivo`.
//
// «Non ce ne sono» e «non ho potuto guardare» sono due risposte diverse: la seconda FERMA, perché quello che c'è dopo non ha
// un annulla. Se la funzione non esiste (la CI, la finestra del deploy) si va avanti come prima, e lo si scrive a log.
// =============================================================================

export type RetteDaIncassare = { rette: number; continua_a_pagare: boolean }

export type EsitoRetteDaIncassare =
  | { ok: true; bloccati: Map<string, RetteDaIncassare> }
  | { ok: false; errore: unknown }

const FUNZIONE = 'alunni_con_rette_da_incassare'
/** PostgREST taglia le risposte a 1000 righe: a blocchi, un bambino bloccato non può restare fuori dal taglio. */
const BLOCCO = 500

export async function alunniConRetteDaIncassare(
  supabase: SupabaseClient,
  alunnoIds: (string | null | undefined)[],
): Promise<EsitoRetteDaIncassare> {
  const ids = [...new Set(alunnoIds.filter((v): v is string => typeof v === 'string' && v.length > 0))]
  const bloccati = new Map<string, RetteDaIncassare>()
  for (let i = 0; i < ids.length; i += BLOCCO) {
    const { data, error } = await supabase.rpc(FUNZIONE, { p_alunni: ids.slice(i, i + BLOCCO) })
    if (error) {
      if (schemaAnnoIndietro(error)) {
        logEvento('db', 'warn', { operazione: 'rette-da-incassare', esito: 'funzione-assente-nessun-blocco', error_code: error.code })
        return { ok: true, bloccati: new Map() }
      }
      return { ok: false, errore: error }
    }
    if (!Array.isArray(data)) return { ok: false, errore: { message: 'risposta senza righe' } }
    for (const r of data as { alunno_id: string; rette_aperte: number; continua_a_pagare: boolean }[]) {
      bloccati.set(r.alunno_id, { rette: Number(r.rette_aperte), continua_a_pagare: r.continua_a_pagare === true })
    }
  }
  return { ok: true, bloccati }
}

export function rispostaRetteDaIncassare(blocco: RetteDaIncassare | null, effetti?: unknown): NextResponse {
  return NextResponse.json(
    {
      error: 'Ci sono rette ancora da incassare: i dati servono finché non sono saldate.',
      codice: 'RETTE_DA_INCASSARE',
      ...(blocco ?? {}),
      ...(effetti === undefined ? {} : { effetti }),
    },
    { status: 409 },
  )
}

/**
 * La guardia di chi agisce su UN bambino: `null` = si può andare avanti. Va chiamata nella prova a vuoto come nell'esecuzione,
 * perché l'anteprima non prometta un'operazione che poi viene rifiutata.
 */
export async function fermaSeRetteDaIncassare(
  supabase: SupabaseClient,
  { alunnoId, operazione }: { alunnoId: string; operazione: string },
): Promise<NextResponse | null> {
  const esito = await alunniConRetteDaIncassare(supabase, [alunnoId])
  if (!esito.ok) {
    logErrore({ operazione, stato: 500, evento: 'rette_da_incassare' }, esito.errore)
    return NextResponse.json({ error: 'Non è stato possibile controllare se ci sono rette da incassare: non è stato toccato niente.', codice: 'RETTE_DA_INCASSARE_NON_LETTE' }, { status: 500 })
  }
  const blocco = esito.bloccati.get(alunnoId)
  if (!blocco) return null
  logEvento('gdpr', 'warn', {
    operazione, esito: 'rifiutata-rette-da-incassare', entita_tipo: 'alunni', entita_id: alunnoId, n: blocco.rette,
  })
  return rispostaRetteDaIncassare(blocco)
}
