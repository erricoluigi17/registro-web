import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { logEvento } from '@/lib/logging/logger'
import type { SupabaseAdmin } from '@/lib/mensa/prenota-server'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBody } from '@/lib/validation/http'
import {
  assertSedeDelToken, chiudiChiamataAi, ricontrollaChiaveAttiva, requireIntegrazioneAi, rifiutoAi,
  type ContestoAi,
} from './accesso'
import { sedeSportelloAmmessa, sediSportelloAi } from './interruttore'
import { trovaGenitorePerTelefono, type FiglioSportello } from './sportello'

/**
 * Il cancello comune delle porte dello Sportello, nell'ordine: la chiave (il gate di sempre), la sede della chiave dentro
 * `CRM_AI_SPORTELLO_SEDI`, il corpo, la sede del corpo uguale a quella della chiave, la chiave ancora attiva in SQL.
 * Poi la persona: il numero deve portare a un solo genitore con figli attivi nella sede, e il bambino nominato deve
 * essere uno di quelli. L'id del bambino che arriva dal Mac non basta mai da solo.
 */

export type OperazioneSportello = 'sportello-leggi' | 'sportello-pranzo'

export async function apriSportello<S extends z.ZodType<{ sede: string }>>(
  request: Request, operazione: OperazioneSportello, schema: S,
): Promise<{ ai: ContestoAi; dati: z.output<S>; supabase: SupabaseAdmin } | { response: NextResponse }> {
  const g = await requireIntegrazioneAi(request, operazione)
  if ('response' in g) return g
  const { ai } = g

  if (!sedeSportelloAmmessa(ai.scuolaId)) {
    const vuota = sediSportelloAi().length === 0
    logEvento('crm', vuota ? 'info' : 'warn', {
      operazione: 'crm/ai:' + operazione, esito: vuota ? 'sportello-spento' : 'sportello-sede-fuori',
      scuola_id: ai.scuolaId, integrazione_id: ai.integrazioneId,
    })
    return { response: chiudiChiamataAi(ai, rifiutoAi('SEDE_NON_AMMESSA', 403), { codice: 'SEDE_NON_AMMESSA' }) }
  }

  const b = await parseBody(request, schema)
  if ('response' in b) return { response: chiudiChiamataAi(ai, b.response) }

  const altraSede = assertSedeDelToken(ai, b.data.sede)
  if (altraSede) return { response: chiudiChiamataAi(ai, altraSede, { codice: 'SEDE_NON_ACCESSIBILE' }) }

  const supabase = await createAdminClient()
  const revocata = await ricontrollaChiaveAttiva(supabase, ai)
  if (revocata) return { response: revocata }
  return { ai, dati: b.data, supabase }
}

/** Risposta «non trovato»: 200, perché per il Mac è un esito normale (passa alla segreteria), non un errore. */
export function nonTrovato(ai: ContestoAi): NextResponse {
  return chiudiChiamataAi(ai, NextResponse.json({ esito: 'non-trovato' }), { codice: 'NON_TROVATO' })
}

export function guastoSportello(ai: ContestoAi): NextResponse {
  return chiudiChiamataAi(ai, NextResponse.json(
    { error: 'L’operazione non è riuscita. Riprova fra poco.', codice: 'CRM_OPERAZIONE_NON_RIUSCITA' },
    { status: 500 },
  ), { codice: 'CRM_OPERAZIONE_NON_RIUSCITA' })
}

/** I figli attivi nella sede del genitore di quel numero, oppure la risposta già chiusa. */
export async function figliDelNumero(
  supabase: SupabaseAdmin, ai: ContestoAi, telefono: string,
): Promise<{ genitoreId: string; figli: FiglioSportello[] } | { response: NextResponse }> {
  const trovato = await trovaGenitorePerTelefono(supabase, ai.scuolaId, telefono)
  if (trovato.esito === 'guasto') return { response: guastoSportello(ai) }
  if (trovato.esito !== 'uno') return { response: nonTrovato(ai) }
  return { genitoreId: trovato.genitoreId, figli: trovato.figli }
}

/** Il bambino nominato, se è figlio attivo nella sede del genitore di quel numero. */
export async function figlioDelNumero(
  supabase: SupabaseAdmin, ai: ContestoAi, telefono: string, alunnoId: string,
): Promise<{ genitoreId: string; figlio: FiglioSportello } | { response: NextResponse }> {
  const r = await figliDelNumero(supabase, ai, telefono)
  if ('response' in r) return r
  const figlio = r.figli.find((f) => f.alunnoId.toLowerCase() === alunnoId.toLowerCase())
  if (!figlio) return { response: nonTrovato(ai) }
  return { genitoreId: r.genitoreId, figlio }
}
