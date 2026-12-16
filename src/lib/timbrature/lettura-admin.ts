import type { SupabaseClient } from '@supabase/supabase-js'
import { RUOLI_DIREZIONE } from '@/lib/auth/predicati-ruolo'
import { leggiABlocchi, type QueryABlocchi } from '@/lib/db/leggi-a-blocchi'
import { fallimento, guasto, type Esito, type RegoleSede } from './dati'

/**
 * Letture di contorno delle route della segreteria e del responsabile: nomi, schermo, persone della sede.
 * Come `dati.ts`, nessuna funzione lancia: restituiscono un `Esito`, e chi chiama decide cosa loggare e rispondere.
 * I nomi si danno solo a chi ha diritto (le route lo hanno già verificato) e non entrano mai nei log.
 */

const ok = <T>(data: T): Esito<T> => ({ ok: true, data })
const GRUPPO = 100
const RUOLO_DOCENTE = 'educator'
const RUOLO_ADMIN = 'admin'

function aGruppi<T>(v: T[], n = GRUPPO): T[][] {
  const r: T[][] = []
  for (let i = 0; i < v.length; i += n) r.push(v.slice(i, i + n))
  return r
}

/** Regole di una sede che non ha ancora la sua riga: spenta, con i valori di partenza della tabella. */
export function regoleDiDefault(scuolaId: string): RegoleSede {
  return {
    scuolaId,
    attiva: false,
    attivaDal: null,
    provaFinoAl: null,
    qrSecondi: 10,
    cifreSecondi: 20,
    responsabileId: null,
  }
}

type RigaDb = Record<string, unknown>

/** Lettura a blocchi (oltre le 1.000 righe di PostgREST); al tetto è un guasto, mai un elenco troncato. */
export async function leggiTutte(costruisci: () => unknown): Promise<Esito<RigaDb[]>> {
  const r = await leggiABlocchi<RigaDb>(() => costruisci() as QueryABlocchi)
  if (r.ok) return ok(r.righe)
  if (r.motivo === 'tetto') return { ok: false, motivo: 'errore', error: { tetto: r.oltre } }
  return fallimento(r.error)
}

export interface NomePersona {
  nome: string
  cognome: string
}

export async function nomiUtenti(db: SupabaseClient, ids: string[]): Promise<Esito<Map<string, NomePersona>>> {
  const mappa = new Map<string, NomePersona>()
  for (const gruppo of aGruppi([...new Set(ids)])) {
    const { data, error } = await db.from('utenti').select('id, nome, cognome').in('id', gruppo)
    if (error) return guasto('timbrature/nomiUtenti:utenti', error)
    for (const r of (data ?? []) as Array<{ id: string; nome: string; cognome: string }>) {
      mappa.set(r.id, { nome: r.nome, cognome: r.cognome })
    }
  }
  return ok(mappa)
}

export async function nomiSedi(db: SupabaseClient, ids: string[]): Promise<Esito<Map<string, string>>> {
  const mappa = new Map<string, string>()
  for (const gruppo of aGruppi([...new Set(ids)])) {
    const { data, error } = await db.from('schools').select('id, nome').in('id', gruppo)
    if (error) return guasto('timbrature/nomiSedi:schools', error)
    for (const r of (data ?? []) as Array<{ id: string; nome: string }>) mappa.set(r.id, r.nome)
  }
  return ok(mappa)
}

/** Lo stato dello schermo della sede. Mai il segreto né l'impronta: si leggono SOLO queste due colonne. */
export async function leggiSchermo(
  db: SupabaseClient,
  scuolaId: string,
): Promise<Esito<{ abbinato: boolean; vistoIl: string | null }>> {
  const { data, error } = await db.from('timbrature_schermi').select('scuola_id, visto_il').eq('scuola_id', scuolaId)
  if (error) return fallimento(error)
  const riga = ((data ?? []) as Array<{ visto_il: string | null }>)[0]
  return ok({ abbinato: !!riga, vistoIl: riga?.visto_il ?? null })
}

export interface PersonaDirezione {
  id: string
  nome: string
  cognome: string
}

/**
 * Le persone non archiviate con uno dei `ruoli` la cui SEDE MADRE (`utenti.scuola_id`) è questa. Sta in un punto solo
 * perché il lock `destinatari-con-ponte` ammette quella query per funzione: chi vuole il ponte lo aggiunge sopra.
 */
async function utentiDellaSedeMadre(
  db: SupabaseClient,
  scuolaId: string,
  ruoli: string[],
  utenteId?: string,
): Promise<Esito<PersonaDirezione[]>> {
  let q = db
    .from('utenti')
    .select('id, nome, cognome')
    .eq('scuola_id', scuolaId)
    .in('ruolo', ruoli)
    .is('archiviato_il', null)
  if (utenteId) q = q.eq('id', utenteId)
  const { data, error } = await q
  if (error) return guasto('timbrature/utentiDellaSedeMadre:utenti', error)
  return ok((data ?? []) as PersonaDirezione[])
}

/** La persona è un'insegnante della sede (sede madre), non archiviata. */
export async function personaDellaSede(db: SupabaseClient, scuolaId: string, utenteId: string): Promise<Esito<boolean>> {
  const r = await utentiDellaSedeMadre(db, scuolaId, [RUOLO_DOCENTE], utenteId)
  return r.ok ? ok(r.data.length > 0) : r
}

/** Le persone della direzione che possono essere nominate responsabili della sede (sede madre o aggiuntiva). */
export async function direzioneDellaSede(
  db: SupabaseClient,
  scuolaId: string,
): Promise<Esito<PersonaDirezione[]>> {
  const ruoli = [...RUOLI_DIREZIONE] as string[]
  const madre = await utentiDellaSedeMadre(db, scuolaId, ruoli)
  if (!madre.ok) return madre
  const persone = new Map<string, PersonaDirezione>()
  for (const r of madre.data) persone.set(r.id, r)

  // Le sedi aggiuntive (`utenti_scuole`) contano solo per l'admin, come in `scuoleDiUtente`: un coordinator vede la sua
  // sede madre e basta, e non può essere nominato responsabile di un'altra.
  const extra = await db.from('utenti_scuole').select('utente_id').eq('scuola_id', scuolaId)
  if (extra.error) return guasto('timbrature/direzioneDellaSede:utenti_scuole', extra.error)
  const ids = ((extra.data ?? []) as Array<{ utente_id: string }>).map((r) => r.utente_id).filter((id) => !persone.has(id))
  for (const gruppo of aGruppi(ids)) {
    const { data, error } = await db
      .from('utenti')
      .select('id, nome, cognome')
      .in('id', gruppo)
      .eq('ruolo', RUOLO_ADMIN)
      .is('archiviato_il', null)
    if (error) return guasto('timbrature/direzioneDellaSede:utenti', error)
    for (const r of (data ?? []) as Array<{ id: string; nome: string; cognome: string }>) persone.set(r.id, r)
  }
  return ok([...persone.values()].sort((a, b) => a.cognome.localeCompare(b.cognome, 'it') || a.nome.localeCompare(b.nome, 'it')))
}

/**
 * Il responsabile indicato nelle regole, se è ANCORA della direzione della sede (non archiviato, ruolo ancora di
 * direzione); altrimenti `null`: il posto è vacante e la direzione può nominarne un altro. Il quadro dei ritardi non si
 * apre a una persona che non dovrebbe più vederlo.
 */
export async function responsabileInCarica(db: SupabaseClient, regole: RegoleSede): Promise<Esito<string | null>> {
  if (regole.responsabileId === null) return ok(null)
  const direzione = await direzioneDellaSede(db, regole.scuolaId)
  if (!direzione.ok) return direzione
  return ok(direzione.data.some((p) => p.id === regole.responsabileId) ? regole.responsabileId : null)
}
