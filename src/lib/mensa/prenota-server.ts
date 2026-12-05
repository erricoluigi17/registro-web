/**
 * AIUTI DELLA PRENOTAZIONE DEL PASTO, COMUNI AL POST DEI GENITORI (`/api/mensa/prenotazioni`) E ALLO SPORTELLO
 * DELL'ASSISTENTE (`/api/crm/ai/sportello/mensa`). Portati qui dalla route dei genitori senza cambiarne il comportamento:
 * saldo, scalo atomico del ticket (con il suo ripiego) e anno attivo della sede.
 */

import { logEvento } from '@/lib/logging/logger'
import type { createAdminClient } from '@/lib/supabase/server-client'
import { caricaCalendario, statoCalendario } from '@/lib/anno/calendario'
import { annoAttivoDelCalendario } from '@/lib/anno-scolastico'

export type SupabaseAdmin = Awaited<ReturnType<typeof createAdminClient>>

/**
 * PR 4.4: l'anno attivo della sede del bambino, per le date del genitore. `null` = non si controlla, come oggi: il calendario non
 * c'è ancora (la CI) o la sede non ha un anno attivo, e in quel caso nessun figlio è attivo e il gate ha già risposto.
 */
export async function annoAttivoDellaSede(supabase: SupabaseAdmin, scuolaId: string) {
  const calendario = await caricaCalendario(supabase, scuolaId)
  if ((await statoCalendario(supabase, scuolaId)) === 'guasto') return 'guasto' as const
  return annoAttivoDelCalendario(calendario)
}

/**
 * Il saldo ticket dell'alunno; 0 se non ha ancora una riga. Un GUASTO lancia (lo prende il
 * `catch` della route, 500): letto 0 per un database che non risponde, il saldo verrebbe poi
 * SCRITTO sopra quello vero dal percorso di ripiego, e il genitore si vedrebbe «saldo esaurito».
 */
export async function saldoCorrente(supabase: SupabaseAdmin, alunnoId: string): Promise<number> {
  const { data, error } = await supabase.from('ticket_mensa').select('saldo_ticket').eq('alunno_id', alunnoId).maybeSingle()
  if (error) throw error
  return Number(data?.saldo_ticket ?? 0)
}

export async function setSaldo(supabase: SupabaseAdmin, alunnoId: string, saldo: number) {
  return supabase.from('ticket_mensa').upsert(
    { alunno_id: alunnoId, saldo_ticket: saldo, ultimo_carico: new Date().toISOString() },
    { onConflict: 'alunno_id' }
  )
}

// La RPC transazionale manca dal DB (E2E CI non migrato) quando PostgREST non la
// trova nel cache dello schema (PGRST202) o Postgres non la conosce (42883).
export function rpcAssente(err: { code?: string } | null | undefined): boolean {
  return err?.code === 'PGRST202' || err?.code === '42883'
}

export type EsitoScalo = { ok: boolean; saldo: number; motivo?: string; fallback: boolean }
export type OptsScalo = {
  alunnoId: string; scuolaId: string; data: string; origine: string
  /** Chi prenota; `null` per l'assistente della vendita, che non è un utente. */
  utenteId: string | null
  saldoPrima: number
  /** L'operazione nei registri; senza, quella del POST dei genitori. */
  operazione?: string
}

// Scala 1 ticket + prenota + movimento di ledger in TRANSAZIONE atomica (RPC).
// Prima erano 3 scritture separate: se il movimento falliva, saldo e ledger
// divergevano in silenzio (findings m6). Se la RPC non c'è → fallback pulito.
export async function scalaTicketPrenotaAtomico(supabase: SupabaseAdmin, opts: OptsScalo): Promise<EsitoScalo> {
  const { data: nuovoSaldo, error: rpcErr } = await supabase.rpc('scala_ticket_e_prenota', {
    p_alunno_id: opts.alunnoId, p_scuola_id: opts.scuolaId, p_data: opts.data,
    p_origine: opts.origine, p_utente_id: opts.utenteId,
  })
  if (!rpcErr) return { ok: true, saldo: Number(nuovoSaldo), fallback: false }
  if (rpcAssente(rpcErr)) return scalaTicketPrenotaFallback(supabase, opts)
  // Errore RPC "vero" (constraint, ecc.): la transazione ha fatto ROLLBACK, quindi
  // saldo e ledger NON divergono. Si logga e si segna la data come fallita.
  logEvento('db', 'error', { operazione: opts.operazione ?? 'mensa/prenotazioni:POST', esito: 'rpc-scala-ticket-fallita' }, rpcErr)
  return { ok: false, saldo: opts.saldoPrima, motivo: 'Errore prenotazione', fallback: false }
}

// Percorso storico a 3 scritture (usato solo quando la RPC non esiste ancora).
export async function scalaTicketPrenotaFallback(supabase: SupabaseAdmin, opts: OptsScalo): Promise<EsitoScalo> {
  const nuovo = opts.saldoPrima - 1
  const { error: sErr } = await setSaldo(supabase, opts.alunnoId, nuovo)
  if (sErr) return { ok: false, saldo: opts.saldoPrima, motivo: 'Errore saldo', fallback: true }

  const { data: pren, error: pErr } = await supabase.from('mensa_prenotazioni').upsert(
    { alunno_id: opts.alunnoId, scuola_id: opts.scuolaId, data: opts.data, stato: 'prenotato', origine: opts.origine, ticket_scalato: 1, prenotato_da: opts.utenteId },
    { onConflict: 'alunno_id,data' }
  ).select('id').single()
  if (pErr) {
    const { error: rErr } = await setSaldo(supabase, opts.alunnoId, opts.saldoPrima) // ripristina il saldo
    // Il ticket resta scalato senza pasto: è la divergenza che la RPC elimina, e va vista.
    if (rErr) logEvento('db', 'error', { operazione: opts.operazione ?? 'mensa/prenotazioni:POST', esito: 'saldo-non-ripristinato' }, rErr)
    return { ok: false, saldo: opts.saldoPrima, motivo: 'Errore prenotazione', fallback: true }
  }

  const { error: mErr } = await supabase.from('mensa_ticket_movimenti').insert({
    alunno_id: opts.alunnoId, scuola_id: opts.scuolaId, tipo: 'consumo', delta: -1,
    saldo_dopo: nuovo, prenotazione_id: pren?.id, origine: opts.origine, data: opts.data, creato_da: opts.utenteId,
  })
  if (mErr) {
    // Senza transazione il ticket È SCALATO ma il movimento non è nel ledger: divergenza
    // silenziosa (è esattamente il difetto che la RPC elimina). `error`, non `info`.
    logEvento('db', 'error', {
      operazione: opts.operazione ?? 'mensa/prenotazioni:POST', esito: 'movimento-consumo-non-registrato', tipo: 'consumo',
    }, mErr)
  }
  return { ok: true, saldo: nuovo, fallback: true }
}
