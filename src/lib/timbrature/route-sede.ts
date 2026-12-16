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

// Ogni risposta d'errore ha il suo `codice` scritto per intero: il lock `errori-con-codice` non sa leggere un codice
// che arriva da un parametro, e a schermo un codice non dichiarato ricadrebbe sulla prosa italiana.
const risposta = (status: number, corpo: { error: string; codice: string }): NextResponse =>
  NextResponse.json(corpo, { status, headers: NO_STORE })

export const spente = () => risposta(409, { error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' })
export const interno = () => risposta(500, { error: 'Errore interno', codice: 'ERRORE_INTERNO' })
export const nonTrovato = () => risposta(404, { error: 'Elemento non trovato', codice: 'TIMBRATURE_NON_TROVATO' })
export const personaNonDellaSede = () =>
  risposta(403, { error: 'La persona non appartiene alla sede', codice: 'INSEGNANTE_NON_DELLA_SEDE' })
export const dataOraNonAmmessa = () => risposta(400, { error: 'Data o ora non ammessa', codice: 'DATA_ORA_NON_AMMESSA' })
export const giornataNonInRitardo = () =>
  risposta(409, { error: 'La giornata non è in ritardo', codice: 'GIORNATA_NON_IN_RITARDO' })
export const variazioneGiaPresente = () =>
  risposta(409, { error: 'C’è già una variazione per quel giorno', codice: 'VARIAZIONE_GIA_PRESENTE' })
export const responsabileNonNominato = (status: 403 | 409) =>
  risposta(status, { error: 'Nessun responsabile nominato', codice: 'RESPONSABILE_NON_NOMINATO' })
export const soloResponsabile = () => risposta(403, { error: 'Solo il responsabile', codice: 'SOLO_RESPONSABILE' })
export const timbraturaGiaSostituita = () =>
  risposta(409, { error: 'Timbratura già sostituita', codice: 'TIMBRATURA_GIA_SOSTITUITA' })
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
      return { response: responsabileNonNominato(403) }
    }
    if (!eResponsabile(regole, user.id)) {
      logRiga(operazione, 'rifiutato-non-responsabile', scuolaId)
      return { response: soloResponsabile() }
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
