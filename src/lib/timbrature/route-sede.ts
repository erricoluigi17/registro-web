import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { RUOLI_DIREZIONE } from '@/lib/auth/predicati-ruolo'
import { requireStaff, type AppUser } from '@/lib/auth/require-staff'
import { resolveScuolaScrittura } from '@/lib/auth/scope'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { createAdminClient } from '@/lib/supabase/server-client'
import { eResponsabile } from './accesso'
import { leggiRegole, type Esito, type RegoleSede } from './dati'
import { personaDellaSede, regoleDiDefault } from './lettura-admin'

/**
 * Il codice comune alle route della segreteria e del responsabile: gate, sede, regole, persona della sede,
 * risposte d'errore e log. Sta qui e non in nove file perché una regola di accesso ricopiata si corregge in uno
 * e resta vecchia negli altri (è già successo, vedi `rifiutoSede`).
 *
 * L'ordine è sempre lo stesso: gate di ruolo → (corpo/query) → sede (`resolveScuolaScrittura`: 400 se non è chiara,
 * 403 se non è sua) → regole → eventuale «solo il responsabile». Il gate viene prima di leggere il corpo, la sede dopo
 * perché `scuola_id` può stare nel corpo.
 */

const NO_STORE = { 'Cache-Control': 'no-store' }

export function rispondi(status: number, error: string, codice: string): NextResponse {
  return NextResponse.json({ error, codice }, { status, headers: NO_STORE })
}

export const spente = () => rispondi(409, 'Timbrature non attive', 'TIMBRATURE_SPENTE')
export const interno = () => rispondi(500, 'Errore interno', 'ERRORE_INTERNO')
export const nonTrovato = () => rispondi(404, 'Elemento non trovato', 'TIMBRATURE_NON_TROVATO')
export const personaNonDellaSede = () =>
  rispondi(403, 'La persona non appartiene alla sede', 'INSEGNANTE_NON_DELLA_SEDE')
export const dataOraNonAmmessa = () => rispondi(400, 'Data o ora non ammessa', 'DATA_ORA_NON_AMMESSA')
export const rispostaOk = (corpo: Record<string, unknown> = { success: true }, status = 200) =>
  NextResponse.json(corpo, { status, headers: NO_STORE })

/** Un `Esito` fallito diventa la risposta giusta: tabelle assenti = funzione spenta, il resto un 500 loggato. */
export function guasto(operazione: string, r: Extract<Esito<unknown>, { ok: false }>): NextResponse {
  if (r.motivo === 'funzione-assente') return spente()
  logErrore({ operazione, stato: 500 }, r.error)
  return interno()
}

/** Come `guasto`, per l'`{ error }` di una scrittura PostgREST. */
export function guastoDb(operazione: string, error: unknown): NextResponse {
  const codice = (error as { code?: unknown } | null)?.code
  if (typeof codice === 'string' && ['PGRST205', 'PGRST202', '42P01', '42883', '42703', 'PGRST204'].includes(codice)) {
    return spente()
  }
  logErrore({ operazione, stato: 500 }, error)
  return interno()
}

/** Una riga di log di una scrittura o di una lettura del quadro: solo uuid, numeri e un esito da elenco. */
export function logRiga(operazione: string, esito: string, scuolaId: string, n?: number): void {
  logEvento('timbrature', 'info', {
    operazione,
    esito,
    scuola_id: scuolaId,
    ...(n === undefined ? {} : { n }),
  })
}

export interface ContestoSede {
  user: AppUser
  db: SupabaseClient
  scuolaId: string
  regole: RegoleSede
  adesso: Date
}

/** Primo passo, PRIMA di leggere il corpo: solo segreteria e direzione (solo direzione se `soloDirezione`). */
export async function gate(
  request: NextRequest,
  opzioni: { soloDirezione?: boolean } = {},
): Promise<{ response: NextResponse } | { user: AppUser }> {
  const auth = await requireStaff(request, opzioni.soloDirezione ? RUOLI_DIREZIONE : undefined)
  if (auth.response) return { response: auth.response }
  return { user: auth.user as AppUser }
}

/**
 * Secondo passo: la sede dichiarata (verificata contro quelle dell'utente) e le sue regole. Con `soloResponsabile`
 * il quadro è del solo responsabile della sede: senza responsabile nominato nessuno lo vede (`RESPONSABILE_NON_NOMINATO`),
 * con un altro nome vale `SOLO_RESPONSABILE`; nessun ruolo basta da solo.
 */
export async function contestoSede(
  request: NextRequest,
  user: AppUser,
  scuolaIdRichiesta: string | null | undefined,
  operazione: string,
  opzioni: { soloResponsabile?: boolean } = {},
): Promise<{ response: NextResponse } | { ctx: ContestoSede }> {
  const db = await createAdminClient()
  const sede = await resolveScuolaScrittura(request, db, user, scuolaIdRichiesta)
  if (sede.response) return { response: sede.response }
  const scuolaId = sede.scuolaId as string

  const r = await leggiRegole(db, [scuolaId])
  if (!r.ok) return { response: guasto(operazione, r) }
  const regole = r.data[0] ?? regoleDiDefault(scuolaId)

  if (opzioni.soloResponsabile) {
    if (regole.responsabileId === null) {
      logRiga(operazione, 'rifiutato-senza-responsabile', scuolaId)
      return { response: rispondi(403, 'Nessun responsabile nominato', 'RESPONSABILE_NON_NOMINATO') }
    }
    if (!eResponsabile(regole, user.id)) {
      logRiga(operazione, 'rifiutato-non-responsabile', scuolaId)
      return { response: rispondi(403, 'Solo il responsabile', 'SOLO_RESPONSABILE') }
    }
  }
  return { ctx: { user, db, scuolaId, regole, adesso: new Date() } }
}

/** La persona indicata deve essere un'insegnante della sede (403 altrimenti). */
export async function verificaPersona(
  ctx: ContestoSede,
  operazione: string,
  utenteId: string,
): Promise<NextResponse | null> {
  const r = await personaDellaSede(ctx.db, ctx.scuolaId, utenteId)
  if (!r.ok) return guasto(operazione, r)
  if (!r.data) {
    logRiga(operazione, 'rifiutato-persona-altra-sede', ctx.scuolaId)
    return personaNonDellaSede()
  }
  return null
}
