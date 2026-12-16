import type { SupabaseClient } from '@supabase/supabase-js'
import { dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { logErrore } from '@/lib/logging/logger'
import { leggiABlocchi, type QueryABlocchi } from '@/lib/db/leggi-a-blocchi'
import {
  decisioneInVigore,
  statoGiornata,
  timbratureValide,
  turnoDelGiorno,
  type Decisione,
  type EsitoGiornata,
  type OrarioSede,
  type Timbratura,
  type Turno,
  type TurnoPersonale,
  type Variazione,
} from './giornata'

/**
 * Lettura dei dati delle timbrature: regole di sede, personale e giornate calcolate.
 * Da qui dipendono la pagina dell'insegnante, quella della segreteria, l'Excel e l'avviso del
 * mattino: le firme sono un contratto. Ogni tabella si legge UNA volta per intervallo, non una per persona.
 *
 * Nessuna funzione lancia: chi chiama riceve un `Esito` e, se `ok: false`, decide cosa loggare e
 * cosa rispondere. `funzione-assente` = le tabelle nuove non esistono ancora (CI, o prima del merge):
 * la funzione è spenta, non è un guasto.
 */

export type Esito<T> =
  | { ok: true; data: T }
  | { ok: false; motivo: 'funzione-assente' | 'errore'; error: unknown }

/** Codici di tabella o colonna assente: PostgREST (`PGRST…`) e Postgres (`42…`). */
const CODICI_ASSENTI = new Set(['PGRST205', 'PGRST202', '42P01', '42883', '42703', 'PGRST204'])

export function codiceErrore(error: unknown): string | null {
  const c = (error as { code?: unknown } | null)?.code
  return typeof c === 'string' ? c : null
}

export function fallimento(error: unknown): { ok: false; motivo: 'funzione-assente' | 'errore'; error: unknown } {
  const c = codiceErrore(error)
  return { ok: false, motivo: c !== null && CODICI_ASSENTI.has(c) ? 'funzione-assente' : 'errore', error }
}

const ok = <T>(data: T): Esito<T> => ({ ok: true, data })

/**
 * Un errore su una tabella che ESISTE GIÀ (`utenti`, `anagrafica_personale`) non è «funzione spenta»: è un
 * guasto (colonna rinominata, migrazione sbagliata) e va visto. Si logga a livello `error` e si risponde `errore`.
 */
export function guasto(operazione: string, error: unknown): { ok: false; motivo: 'errore'; error: unknown } {
  logErrore({ operazione, stato: 500 }, error)
  return { ok: false, motivo: 'errore', error }
}

// ─── regole ────────────────────────────────────────────────────────────────

export interface RegoleSede {
  scuolaId: string
  attiva: boolean
  attivaDal: string | null
  provaFinoAl: string | null
  qrSecondi: number
  cifreSecondi: number
  responsabileId: string | null
  /** Il giorno in cui la sede è stata spenta (solo a sede spenta): fin lì il quadro e le decisioni restano disponibili. */
  spentaDal?: string | null
}

/** I giorni di prova si vedono ma restano fuori dai totali. Nessuna data di fine = ancora in prova. */
export function inProva(regole: RegoleSede, giorno: string): boolean {
  // Senza `attiva_dal` la sede non ha mai iniziato a contare: nessun giorno entra nei totali.
  if (regole.attivaDal === null) return true
  return regole.provaFinoAl === null || giorno <= regole.provaFinoAl
}

interface RigaRegole {
  scuola_id: string
  attiva: boolean
  attiva_dal: string | null
  prova_fino_al: string | null
  qr_secondi: number
  cifre_secondi: number
  responsabile_id: string | null
  spenta_dal?: string | null
}

export async function leggiRegole(db: SupabaseClient, scuolaIds?: string[]): Promise<Esito<RegoleSede[]>> {
  if (scuolaIds && scuolaIds.length === 0) return ok([])
  let q = db
    .from('timbrature_regole')
    .select('scuola_id, attiva, attiva_dal, prova_fino_al, qr_secondi, cifre_secondi, responsabile_id, spenta_dal')
  if (scuolaIds) q = q.in('scuola_id', scuolaIds)
  const { data, error } = await q
  if (error) return fallimento(error)
  return ok(
    ((data ?? []) as RigaRegole[]).map((r) => ({
      scuolaId: r.scuola_id,
      attiva: r.attiva === true,
      attivaDal: r.attiva_dal,
      provaFinoAl: r.prova_fino_al,
      qrSecondi: Number(r.qr_secondi),
      cifreSecondi: Number(r.cifre_secondi),
      responsabileId: r.responsabile_id,
      spentaDal: r.spenta_dal ?? null,
    })),
  )
}

// ─── personale ─────────────────────────────────────────────────────────────

/** Un intervallo di giorni civili `YYYY-MM-DD`, estremi inclusi. */
export interface Periodo {
  dal: string
  al: string
}

export interface PersonaSede {
  utenteId: string
  nome: string
  cognome: string
  scuolaId: string
  /** Primo giorno in cui la persona esiste (creazione dell'account), data di Roma. */
  dal: string
  /** Ultimo giorno in cui conta (archiviazione o cessazione), nullo se è in servizio. */
  al: string | null
}

const RUOLO_DOCENTE = 'educator'
const DA_SEMPRE = '0001-01-01'
const GRUPPO = 100

function aGruppi<T>(v: T[], n = GRUPPO): T[][] {
  const r: T[][] = []
  for (let i = 0; i < v.length; i += n) r.push(v.slice(i, i + n))
  return r
}

/** Il giorno civile di Roma di un istante ISO. */
function giornoDi(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : dataCivile(d)
}

/**
 * Gli insegnanti della sede madre (`utenti.scuola_id`; `utenti_scuole` ha solo le sedi aggiuntive e qui non conta).
 * Senza `periodo` solo chi è ancora in servizio oggi (né archiviato né cessato prima di oggi); con `periodo` anche chi è stato archiviato (o ha cessato) dentro o dopo
 * il suo inizio, perché i suoi giorni lavorati restano da mostrare.
 */
export async function personaleSede(
  db: SupabaseClient,
  scuolaId: string,
  periodo?: Periodo,
  adesso: Date = new Date(),
): Promise<Esito<PersonaSede[]>> {
  const { data, error } = await db
    .from('utenti')
    .select('id, nome, cognome, scuola_id, creato_il, archiviato_il')
    .eq('scuola_id', scuolaId)
    .eq('ruolo', RUOLO_DOCENTE)
  if (error) return guasto('timbrature/personaleSede:utenti', error)
  const righe = (data ?? []) as Array<{
    id: string
    nome: string
    cognome: string
    scuola_id: string
    creato_il: string | null
    archiviato_il: string | null
  }>

  // La data di cessazione sta in `anagrafica_personale`, che esiste già: un errore è un guasto, non una funzione spenta.
  // Si legge anche senza periodo: chi ha già cessato non è più in servizio.
  const cessato = new Map<string, string>()
  if (righe.length > 0) {
    for (const gruppo of aGruppi(righe.map((r) => r.id))) {
      const { data: an, error: errAn } = await db
        .from('anagrafica_personale')
        .select('utente_id, cessato_il')
        .in('utente_id', gruppo)
        .not('cessato_il', 'is', null)
      if (errAn) return guasto('timbrature/personaleSede:anagrafica_personale', errAn)
      for (const a of (an ?? []) as Array<{ utente_id: string; cessato_il: string | null }>) {
        if (a.cessato_il) cessato.set(a.utente_id, a.cessato_il)
      }
    }
  }

  const oggi = dataCivile(adesso)
  const persone: PersonaSede[] = []
  for (const r of righe) {
    const arch = giornoDi(r.archiviato_il)
    const cess = cessato.get(r.id) ?? null
    const fine = [arch, cess].filter((x): x is string => x !== null).sort()[0] ?? null
    // Senza periodo conta «oggi»: esce solo chi ha già finito (fine prima di oggi), non chi ha una fine futura.
    if (fine !== null && fine < (periodo ? periodo.dal : oggi)) continue
    persone.push({
      utenteId: r.id,
      nome: r.nome,
      cognome: r.cognome,
      scuolaId: r.scuola_id,
      dal: giornoDi(r.creato_il) ?? DA_SEMPRE,
      al: fine,
    })
  }
  persone.sort((a, b) => a.cognome.localeCompare(b.cognome, 'it') || a.nome.localeCompare(b.nome, 'it'))
  return ok(persone)
}

/**
 * I giorni in cui una persona conta in un periodo: dal più tardi fra inizio del periodo, prima accensione e creazione
 * dell'account, al più presto fra fine del periodo, archiviazione/cessazione e spegnimento della sede (il giorno in
 * cui è stata spenta conta ancora). Una sede mai accesa non ha limite superiore particolare.
 */
export function intervalloConteggio(
  regole: RegoleSede,
  persona: { dal: string; al: string | null },
  dal: string,
  al: string,
): { primo: string; ultimo: string } {
  const primo = [dal, regole.attivaDal ?? dal, persona.dal].sort().pop() as string
  const fini = [al, persona.al ?? al]
  if (!regole.attiva && regole.spentaDal) fini.push(regole.spentaDal)
  return { primo, ultimo: fini.sort()[0] }
}

// ─── giornate ──────────────────────────────────────────────────────────────

export interface GiornataPersona extends EsitoGiornata {
  utenteId: string
  giorno: string
  inProva: boolean
  chiusura: boolean
  turno: Turno | null
  timbrature: Timbratura[]
  variazione: Variazione | null
  decisione: Decisione | null
}

function sommaGiorni(giorno: string, n: number): string {
  const [a, m, g] = giorno.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, g + n)).toISOString().slice(0, 10)
}

const MAX_GIORNI = 400

/** Mai una lista troncata in silenzio: un intervallo oltre il tetto è un errore (chiamato dentro il `try` di `leggiGiornate`). */
function giorniDa(dal: string, al: string): string[] {
  const r: string[] = []
  for (let g = dal; g <= al; g = sommaGiorni(g, 1)) {
    if (r.length >= MAX_GIORNI) throw new RangeError(`intervallo oltre ${MAX_GIORNI} giorni`)
    r.push(g)
  }
  return r
}

type RigaDb = Record<string, unknown>

async function aBlocchi(costruisci: () => unknown): Promise<Esito<RigaDb[]>> {
  const r = await leggiABlocchi<RigaDb>(() => costruisci() as QueryABlocchi)
  if (r.ok) return ok(r.righe)
  if (r.motivo === 'tetto') return { ok: false, motivo: 'errore', error: { tetto: r.oltre } }
  return fallimento(r.error)
}

/**
 * Le giornate calcolate di un intervallo. Le timbrature si leggono PER PERSONA e in qualunque sede (si timbra
 * ovunque), a blocchi. Si saltano i giorni prima di `attivaDal`, prima della creazione dell'account e dopo
 * l'archiviazione o la cessazione. Un giorno di chiusura della sede ha il turno nullo (= riposo, mai «non timbrato»).
 */
export async function leggiGiornate(
  db: SupabaseClient,
  p: { regole: RegoleSede; dal: string; al: string; utenteIds?: string[]; adesso: Date },
): Promise<Esito<GiornataPersona[]>> {
  const { regole, dal, al } = p
  const da = istanteCivile(dal, '00:00:00')
  const a = istanteCivile(sommaGiorni(al, 1), '00:00:00')
  if (!da || !a || al < dal) return { ok: false, motivo: 'errore', error: { intervallo: 'non valido' } }

  const pers = await personaleSede(db, regole.scuolaId, { dal, al })
  if (!pers.ok) return pers
  const persone = p.utenteIds ? pers.data.filter((x) => p.utenteIds!.includes(x.utenteId)) : pers.data
  if (persone.length === 0) return ok([])
  const gruppi = aGruppi(persone.map((x) => x.utenteId))

  // ── una lettura per tabella (a gruppi di persone dove serve), mai una per persona ──
  const orariQ = await db
    .from('timbrature_orari_sede')
    .select('dal, inizio, fine, giorni, tolleranza_min')
    .eq('scuola_id', regole.scuolaId)
    .lte('dal', al)
  if (orariQ.error) return fallimento(orariQ.error)
  const orari: OrarioSede[] = ((orariQ.data ?? []) as RigaDb[]).map((r) => ({
    dal: String(r.dal),
    inizio: String(r.inizio),
    fine: String(r.fine),
    giorni: ((r.giorni as unknown[]) ?? []).map(Number),
    tolleranzaMin: Number(r.tolleranza_min),
  }))

  const chiusureQ = await db
    .from('timbrature_chiusure')
    .select('dal, al')
    .eq('scuola_id', regole.scuolaId)
    .is('annullata_il', null)
    .lte('dal', al)
    .gte('al', dal)
  if (chiusureQ.error) return fallimento(chiusureQ.error)
  const chiusure = (chiusureQ.data ?? []) as Array<{ dal: string; al: string }>

  const turniPer = new Map<string, TurnoPersonale[]>()
  const timbPer = new Map<string, Map<string, Timbratura[]>>()
  // Tutte le righe della persona, annullate comprese: dicono se una decisione riguarda ancora l'entrata di adesso.
  const storicoPer = new Map<string, Timbratura[]>()
  const varPer = new Map<string, Variazione[]>()
  const decPer = new Map<string, Map<string, Decisione[]>>()

  for (const gruppo of gruppi) {
    // A blocchi come le altre: un intervallo con molte eccezioni personali supera il `max_rows`. Si leggono solo le
    // righe ancora valide nell'intervallo (`dal` ≤ fine, `al` nullo o ≥ inizio).
    const turni = await aBlocchi(() =>
      db
        .from('turni_personale')
        .select('id, utente_id, giorno_settimana, inizio, fine, dal, al, creato_il')
        .eq('scuola_id', regole.scuolaId)
        .in('utente_id', gruppo)
        .lte('dal', al)
        .or(`al.is.null,al.gte.${dal}`),
    )
    if (!turni.ok) return turni
    for (const r of turni.data) {
      const lista = turniPer.get(String(r.utente_id)) ?? []
      lista.push({
        giornoSettimana: Number(r.giorno_settimana),
        inizio: (r.inizio as string | null) ?? null,
        fine: (r.fine as string | null) ?? null,
        dal: String(r.dal),
        al: (r.al as string | null) ?? null,
        // A parità di `dal` vince l'eccezione più recente.
        creatoIl: new Date(String(r.creato_il)).toISOString(),
      })
      turniPer.set(String(r.utente_id), lista)
    }

    const timb = await aBlocchi(() =>
      db
        .from('timbrature_personale')
        .select('id, utente_id, scuola_id, verso, avvenuta_il, metodo, annulla_id, solo_annulla, registrata_il')
        .in('utente_id', gruppo)
        .gte('avvenuta_il', da)
        .lt('avvenuta_il', a),
    )
    if (!timb.ok) return timb
    // Prima tutte le righe della persona (una correzione cade nello stesso giorno dell'originale, ma non si
    // indovina: si applica `timbratureValide` sull'intero intervallo), poi si raggruppa per giorno.
    const tutte = new Map<string, Timbratura[]>()
    for (const r of timb.data) {
      const t: Timbratura = {
        id: String(r.id),
        verso: r.verso as Timbratura['verso'],
        avvenutaIl: new Date(String(r.avvenuta_il)).toISOString(),
        metodo: r.metodo as Timbratura['metodo'],
        scuolaId: String(r.scuola_id),
        annullaId: (r.annulla_id as string | null) ?? null,
        soloAnnulla: r.solo_annulla === true,
        ...(typeof r.registrata_il === 'string' ? { registrataIl: new Date(r.registrata_il).toISOString() } : {}),
      }
      tutte.set(String(r.utente_id), [...(tutte.get(String(r.utente_id)) ?? []), t])
    }
    for (const [utente, righe] of tutte) {
      storicoPer.set(utente, righe)
      const perGiorno = new Map<string, Timbratura[]>()
      for (const t of timbratureValide(righe)) {
        const giorno = dataCivile(new Date(t.avvenutaIl))
        perGiorno.set(giorno, [...(perGiorno.get(giorno) ?? []), t])
      }
      timbPer.set(utente, perGiorno)
    }

    const vars = await aBlocchi(() =>
      db
        .from('variazioni_personale')
        .select('id, utente_id, tipo, dal, al, ora, registrata_il')
        .in('utente_id', gruppo)
        .is('annullata_il', null)
        .lte('dal', al)
        .gte('al', dal),
    )
    if (!vars.ok) return vars
    for (const r of vars.data) {
      const lista = varPer.get(String(r.utente_id)) ?? []
      lista.push({
        id: String(r.id),
        tipo: r.tipo as Variazione['tipo'],
        dal: String(r.dal),
        al: String(r.al),
        ora: (r.ora as string | null) ?? null,
      })
      varPer.set(String(r.utente_id), lista)
    }

    const decs = await aBlocchi(() =>
      db
        .from('ritardi_decisioni')
        .select('id, utente_id, giorno, esito, decisa_da, decisa_il')
        .in('utente_id', gruppo)
        .gte('giorno', dal)
        .lte('giorno', al),
    )
    if (!decs.ok) return decs
    for (const r of decs.data) {
      const perGiorno = decPer.get(String(r.utente_id)) ?? new Map<string, Decisione[]>()
      const giorno = String(r.giorno)
      perGiorno.set(giorno, [
        ...(perGiorno.get(giorno) ?? []),
        { esito: r.esito as Decisione['esito'], decisaDa: String(r.decisa_da), decisaIl: new Date(String(r.decisa_il)).toISOString() },
      ])
      decPer.set(String(r.utente_id), perGiorno)
    }
  }

  // ── il calcolo, giorno per giorno ──
  try {
    const risultato: GiornataPersona[] = []
    for (const persona of persone) {
      const { primo, ultimo } = intervalloConteggio(regole, persona, dal, al)
      for (const giorno of giorniDa(primo, ultimo)) {
        const chiusura = chiusure.some((c) => c.dal <= giorno && c.al >= giorno)
        const turno = chiusura ? null : turnoDelGiorno(orari, turniPer.get(persona.utenteId) ?? [], giorno)
        const timbrature = timbPer.get(persona.utenteId)?.get(giorno) ?? []
        const variazioni = (varPer.get(persona.utenteId) ?? []).filter((v) => v.dal <= giorno && v.al >= giorno)
        const decisioni = decPer.get(persona.utenteId)?.get(giorno) ?? []
        const storico = storicoPer.get(persona.utenteId) ?? timbrature
        const esito = statoGiornata({ giorno, turno, timbrature, variazioni, decisioni, adesso: p.adesso, storico })
        const ultima = decisioneInVigore(decisioni, storico, giorno)
        risultato.push({
          ...esito,
          utenteId: persona.utenteId,
          giorno,
          inProva: inProva(regole, giorno),
          chiusura,
          turno,
          timbrature,
          variazione: variazioni.find((v) => v.tipo === 'assenza') ?? variazioni[0] ?? null,
          decisione: ultima,
        })
      }
    }
    return ok(risultato)
  } catch (err) {
    // `turnoDelGiorno` e `statoGiornata` sollevano `RangeError` su un'ora del database malformata: la lettura
    // restituisce sempre un `Esito`, e il guasto si registra (solo il tipo e il messaggio, nessun dato di persone).
    logErrore({ operazione: 'timbrature/leggiGiornate', stato: 500 }, err)
    return { ok: false, motivo: 'errore', error: err }
  }
}
