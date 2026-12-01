import type { SupabaseClient } from '@supabase/supabase-js'
import { STATO_ISCRITTO } from '@/lib/alunni/stato'
import { figliAttiviDi, idDeiFigli } from '@/lib/anno/visibilita-genitore'
import { normalizzaTelefono } from '@/lib/crm/contatti'
import { logEvento } from '@/lib/logging/logger'
import { erroreDbSoloCodice } from '@/lib/supabase/errore-tecnico'
import { normalizzaTelefonoAi } from './telefono'

/**
 * Lo Sportello dell'assistente (team 9): chi scrive su WhatsApp è già un genitore iscritto? Il numero arriva dal canale
 * ufficiale e si confronta con quelli dell'app in due posti, l'account (`utenti.cellulare`, di qualunque sede: la sede la
 * decidono i figli attivi, non la sede principale dell'account) e la scheda anagrafica collegata ai bambini iscritti della
 * sede (`parents.phone_numbers`). La risposta è una sola persona con un account e almeno un figlio attivo
 * nella sede, oppure niente: due persone con lo stesso numero, o una scheda senza account, non bastano per agire a nome di
 * nessuno, e l'assistente passa alla segreteria. Un guasto resta un guasto, mai «nessuno».
 *
 * Nei log solo codici e conteggi: il numero non ci finisce mai.
 */

const PAGINA = 1000
const BLOCCO_ID = 100
const OPERAZIONE = 'crm/ai:sportello-genitore'

export interface FiglioSportello {
  alunnoId: string
  nome: string
}

export type EsitoGenitore =
  | { esito: 'uno'; genitoreId: string; figli: FiglioSportello[] }
  | { esito: 'nessuno' }
  | { esito: 'piu' }
  | { esito: 'guasto' }

class LetturaFallita extends Error {
  constructor(readonly tabella: string, readonly errore: unknown) {
    super(`lettura ${tabella} fallita`)
  }
}

type Risposta<T> = PromiseLike<{ data: T[] | null; error: unknown }>

/** Tutte le righe, a pagine: il tetto di PostgREST taglia in silenzio. */
async function aPagine<T>(tabella: string, leggi: (da: number, a: number) => Risposta<T>): Promise<T[]> {
  const righe: T[] = []
  for (let da = 0; ; da += PAGINA) {
    const { data, error } = await leggi(da, da + PAGINA - 1)
    if (error) throw new LetturaFallita(tabella, error)
    const pagina = data ?? []
    righe.push(...pagina)
    if (pagina.length < PAGINA) return righe
  }
}

async function aBlocchi<T>(tabella: string, id: string[], leggi: (blocco: string[]) => Risposta<T>): Promise<T[]> {
  const righe: T[] = []
  for (let i = 0; i < id.length; i += BLOCCO_ID) {
    const { data, error } = await leggi(id.slice(i, i + BLOCCO_ID))
    if (error) throw new LetturaFallita(tabella, error)
    righe.push(...(data ?? []))
  }
  return righe
}

/**
 * Le persone con quel numero: gli account di genitore attivi (di ogni sede) e le schede dei bambini iscritti della sede
 * che non portano a uno di quegli account.
 */
async function personeConNumero(supabase: SupabaseClient, sedeId: string, numero: string) {
  const genitori = await aPagine<{ id: string; cellulare: string | null }>('utenti', (da, a) =>
    supabase.from('utenti').select('id, cellulare')
      .eq('ruolo', 'genitore').eq('attivo', true)
      .order('id').range(da, a))
  const validi = new Set(genitori.map((g) => g.id))
  const account = new Set(genitori.filter((g) => normalizzaTelefono(g.cellulare) === numero).map((g) => g.id))

  const alunni = await aPagine<{ id: string }>('alunni', (da, a) =>
    supabase.from('alunni').select('id').eq('scuola_id', sedeId).eq('stato', STATO_ISCRITTO).order('id').range(da, a))
  const legami = await aBlocchi<{ parent_id: string }>('student_parents', alunni.map((a) => a.id), (blocco) =>
    supabase.from('student_parents').select('parent_id').in('student_id', blocco))
  const schede = await aBlocchi<{ id: string; phone_numbers: string[] | null; auth_user_id: string | null }>(
    'parents', [...new Set(legami.map((l) => l.parent_id))], (blocco) =>
      supabase.from('parents').select('id, phone_numbers, auth_user_id').in('id', blocco).is('anonimizzato_il', null))

  const senzaAccount = new Set<string>()
  for (const scheda of schede) {
    if (!(scheda.phone_numbers ?? []).some((t) => normalizzaTelefono(t) === numero)) continue
    if (scheda.auth_user_id && validi.has(scheda.auth_user_id)) account.add(scheda.auth_user_id)
    else senzaAccount.add(scheda.auth_user_id ?? `scheda:${scheda.id}`)
  }
  return { account: [...account], altre: [...senzaAccount].filter((id) => !account.has(id)).length }
}

async function figliNellaSede(supabase: SupabaseClient, sedeId: string, genitoreId: string) {
  const esito = await figliAttiviDi(supabase, genitoreId)
  if (esito.stato !== 'ok') return null
  const id = idDeiFigli(esito.righe.filter((r) => r.scuola_id === sedeId))
  if (id.length === 0) return []
  const righe = await aBlocchi<{ id: string; nome: string | null }>('alunni', id, (blocco) =>
    supabase.from('alunni').select('id, nome').in('id', blocco))
  return righe
    .map((r) => ({ alunnoId: r.id, nome: r.nome ?? '' }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'it') || a.alunnoId.localeCompare(b.alunnoId))
}

export async function trovaGenitorePerTelefono(
  supabase: SupabaseClient, sedeId: string, telefono: string,
): Promise<EsitoGenitore> {
  const numero = normalizzaTelefonoAi(telefono)
  if (!numero) return { esito: 'nessuno' }
  try {
    const { account, altre } = await personeConNumero(supabase, sedeId, numero)
    const persone = account.length + altre
    if (persone > 1) {
      logEvento('crm', 'info', { operazione: OPERAZIONE, esito: 'piu-persone', n: persone, scuola_id: sedeId })
      return { esito: 'piu' }
    }
    if (account.length === 0) return { esito: 'nessuno' }
    const figli = await figliNellaSede(supabase, sedeId, account[0])
    if (figli === null) return { esito: 'guasto' }
    if (figli.length === 0) return { esito: 'nessuno' }
    return { esito: 'uno', genitoreId: account[0], figli }
  } catch (e) {
    if (!(e instanceof LetturaFallita)) throw e
    logEvento('crm', 'error', {
      operazione: OPERAZIONE, esito: 'lettura-fallita', tabella: e.tabella, scuola_id: sedeId,
      error_code: erroreDbSoloCodice(e.errore).code,
    })
    return { esito: 'guasto' }
  }
}
