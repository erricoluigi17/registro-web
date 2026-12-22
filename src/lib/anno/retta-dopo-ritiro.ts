import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppUser, StaffRole } from '@/lib/auth/predicati-ruolo'
import { STATO_RITIRATO } from '@/lib/alunni/stato'
import { annoVisibileDiSede } from '@/lib/anno/frequenze'
import { schemaAnnoIndietro } from '@/lib/anno/schema'
import { logScrittura } from '@/lib/audit/scrittura'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { giornoDiRoma } from '@/lib/primaria/periodo'

// =============================================================================
// RETTA DOPO IL RITIRO: il ritirato la cui famiglia, da contratto, paga la retta fino a fine anno.
//
// L'interruttore sta sulla FREQUENZA dell'anno (`frequenze.retta_dopo_ritiro`), che resta `ritirato`: la didattica non se
// ne accorge, la contabilità sì (`rette_da_generare`). Questo è l'UNICO modulo TypeScript che lo scrive. Lo SPEGNE da solo
// il database quando il bambino torna (trigger `trg_frequenze_retta_dopo_ritiro`): da qui si registra soltanto chi l'ha
// fatto tornare (`registraSpegnimentoDaRientro`).
//
// Sul database della CI le colonne non ci sono: la lettura risponde `disponibile: false`, la scrittura
// `RETTA_DOPO_RITIRO_NON_DISPONIBILE`. Nei log: solo uuid, codici e conteggi, mai un importo.
// =============================================================================

/** Chi può accendere e spegnere. La coordinatrice può ritirare un bambino, ma non decidere cosa paga la famiglia. */
export const RUOLI_RETTA_DOPO_RITIRO: readonly StaffRole[] = ['admin', 'segreteria']

export type ImpedimentoRetta = 'esente' | 'a_carico'

export type StatoRettaDopoRitiro =
  | { disponibile: false; motivo: 'schema' | 'senza_frequenza' | 'anno_chiuso' }
  | {
      disponibile: true
      /** La frequenza dell'anno è già chiusa dal ritiro: solo allora l'interruttore si può accendere. */
      ritirato: boolean
      attivo: boolean
      cambiato_il: string | null
      /** Nome di chi l'ha cambiato; `null` se non è mai stato toccato o se lo ha spento il rientro. */
      cambiato_da: string | null
      /** Perché non ha senso accenderlo: il bambino non ha una retta sua. */
      impedimento: ImpedimentoRetta | null
      /** `2026/27` */
      anno: string
      /** I mesi già passati (compreso questo) la cui retta non è ancora stata generata: `AAAA-MM-01`. */
      mesi_da_generare: string[]
      /** Né la frequenza né il listino dicono un importo: la generazione salterebbe questo bambino. */
      senza_importo: boolean
    }

export type CodiceRettaDopoRitiro =
  | 'RETTA_DOPO_RITIRO_NON_RITIRATO'
  | 'RETTA_DOPO_RITIRO_ANNO_CHIUSO'
  | 'RETTA_DOPO_RITIRO_ESENTE'
  | 'RETTA_DOPO_RITIRO_A_CARICO'
  | 'RETTA_DOPO_RITIRO_NON_DISPONIBILE'
  | 'RETTA_DOPO_RITIRO_NON_SALVATA'

/** Il testo italiano (il client lo traduce dal codice) e lo stato HTTP: uno per codice, qui e in nessun altro posto. */
export const ERRORI_RETTA_DOPO_RITIRO: Record<CodiceRettaDopoRitiro, { stato: number; testo: string }> = {
  RETTA_DOPO_RITIRO_NON_RITIRATO: { stato: 409, testo: 'Questo bambino non è fra i ritirati di quest’anno: la retta segue le regole di sempre.' },
  RETTA_DOPO_RITIRO_ANNO_CHIUSO: { stato: 409, testo: 'L’anno scolastico del ritiro è chiuso: la scelta sulla retta non si può più cambiare.' },
  RETTA_DOPO_RITIRO_ESENTE: { stato: 409, testo: 'Questo bambino è esente dalla retta: non c’è niente da continuare a pagare.' },
  RETTA_DOPO_RITIRO_A_CARICO: { stato: 409, testo: 'La retta di questo bambino è a carico di un fratello, che continua a pagarla.' },
  RETTA_DOPO_RITIRO_NON_DISPONIBILE: { stato: 503, testo: 'Questa funzione non è ancora disponibile su questo ambiente: nessuna modifica è stata registrata.' },
  RETTA_DOPO_RITIRO_NON_SALVATA: { stato: 500, testo: 'La scelta sulla retta non è stata salvata. Riprova.' },
}

export type EsitoCambio =
  | { ok: true; cambiato: boolean; stato: StatoRettaDopoRitiro }
  | { ok: false; codice: CodiceRettaDopoRitiro }

interface RigaFrequenza {
  id: string
  anno_sede_id: string
  scuola_id: string
  stato: string
  retta_esente: boolean | null
  retta_a_carico_di: string | null
  retta_dopo_ritiro: boolean
  retta_dopo_ritiro_il: string | null
  retta_dopo_ritiro_da: string | null
}
interface RigaAnno { id: string; stato: string; inizio: string; fine: string }

const COLONNE = 'id, anno_sede_id, scuola_id, stato, retta_esente, retta_a_carico_di, retta_dopo_ritiro, retta_dopo_ritiro_il, retta_dopo_ritiro_da'
/** Gli anni in cui il bambino frequentava davvero. Una conferma ritirata per l'anno prossimo è `ritirato` anche lei, ma non è un ritiro. */
const ANNI_IN_CORSO: readonly string[] = ['corrente', 'in_chiusura']
const STATI_UTILI: readonly string[] = ['in_attesa', 'iscritto', STATO_RITIRATO]
const OPERAZIONE = 'anno/retta-dopo-ritiro'

type Trovata =
  | { esito: 'trovata'; riga: RigaFrequenza; anno: RigaAnno }
  | { esito: 'schema' | 'senza_frequenza' | 'anno_chiuso' | 'guasto' }

const CODICE_SENZA_FREQUENZA = {
  guasto: 'RETTA_DOPO_RITIRO_NON_SALVATA',
  schema: 'RETTA_DOPO_RITIRO_NON_DISPONIBILE',
  anno_chiuso: 'RETTA_DOPO_RITIRO_ANNO_CHIUSO',
  senza_frequenza: 'RETTA_DOPO_RITIRO_NON_RITIRATO',
} as const satisfies Record<string, CodiceRettaDopoRitiro>

function letturaCaduta(error: { code?: string | null }): Trovata {
  if (schemaAnnoIndietro(error)) {
    logEvento('pagamento', 'info', { operazione: `${OPERAZIONE}:lettura`, esito: 'schema-indietro', error_code: error.code })
    return { esito: 'schema' }
  }
  logErrore({ operazione: `${OPERAZIONE}:lettura` }, error)
  return { esito: 'guasto' }
}

/** La frequenza su cui sta l'interruttore: quella dell'anno che le schede seguono oggi, altrimenti la più recente non chiusa. */
async function trovaFrequenza(supabase: SupabaseClient, alunnoId: string, scuolaId: string): Promise<Trovata> {
  const f = await supabase.from('frequenze').select(COLONNE).eq('alunno_id', alunnoId).eq('scuola_id', scuolaId)
  if (f.error) return letturaCaduta(f.error)
  const utili = ((f.data ?? []) as unknown as RigaFrequenza[]).filter((r) => STATI_UTILI.includes(r.stato))
  if (utili.length === 0) return { esito: 'senza_frequenza' }

  const a = await supabase.from('anni_sede').select('id, stato, inizio, fine').in('id', utili.map((r) => r.anno_sede_id))
  if (a.error) return letturaCaduta(a.error)
  const anni = new Map(((a.data ?? []) as RigaAnno[]).map((x) => [x.id, x]))

  const aperte = utili.flatMap((riga) => {
    const anno = anni.get(riga.anno_sede_id)
    return anno && ANNI_IN_CORSO.includes(anno.stato) ? [{ riga, anno }] : []
  })
  if (aperte.length === 0) {
    const chiusa = utili.some((r) => r.stato === STATO_RITIRATO && anni.get(r.anno_sede_id)?.stato === 'chiuso')
    return { esito: chiusa ? 'anno_chiuso' : 'senza_frequenza' }
  }
  aperte.sort((x, y) => y.anno.inizio.localeCompare(x.anno.inizio))
  let scelta = aperte[0]
  if (aperte.length > 1) {
    const visibile = await annoVisibileDiSede(supabase, scuolaId)
    scelta = aperte.find((x) => x.anno.id === visibile) ?? scelta
  }
  return { esito: 'trovata', ...scelta }
}

const impedimentoDi = (r: RigaFrequenza): ImpedimentoRetta | null =>
  r.retta_esente ? 'esente' : r.retta_a_carico_di ? 'a_carico' : null

/** Cosa farebbe la generazione, chiesto a chi la fa davvero (`rette_da_generare`). Un guasto non ferma niente: si perde il promemoria. */
async function mesiMancanti(supabase: SupabaseClient, r: RigaFrequenza, alunnoId: string): Promise<{ mesi: string[]; senzaImporto: boolean }> {
  if (!r.retta_dopo_ritiro) return { mesi: [], senzaImporto: false }
  const { data, error } = await supabase.rpc('rette_da_generare', { p_anno_sede: r.anno_sede_id, p_periodo: null, p_alunno_ids: [alunnoId] })
  if (error) {
    logErrore({ operazione: `${OPERAZIONE}:mesi-mancanti` }, error)
    return { mesi: [], senzaImporto: false }
  }
  const oggi = giornoDiRoma(new Date().toISOString())
  const righe = ((data ?? []) as { periodo: string; esito: string; gia_generato: boolean }[])
    .filter((x) => !x.gia_generato)
    .map((x) => ({ mese: String(x.periodo).slice(0, 10), esito: x.esito }))
  return {
    mesi: righe.filter((x) => x.esito === 'da_generare' && x.mese <= oggi).map((x) => x.mese),
    senzaImporto: righe.some((x) => x.esito === 'senza_importo'),
  }
}

async function nomeDi(supabase: SupabaseClient, utenteId: string | null): Promise<string | null> {
  if (!utenteId) return null
  const { data, error } = await supabase.from('utenti').select('nome, cognome').eq('id', utenteId).maybeSingle()
  if (error) {
    logErrore({ operazione: `${OPERAZIONE}:autore` }, error)
    return null
  }
  const u = data as { nome?: string | null; cognome?: string | null } | null
  return [u?.nome, u?.cognome].filter(Boolean).join(' ') || null
}

async function componi(supabase: SupabaseClient, r: RigaFrequenza, anno: RigaAnno, alunnoId: string): Promise<StatoRettaDopoRitiro> {
  const mancanti = await mesiMancanti(supabase, r, alunnoId)
  const autore = await nomeDi(supabase, r.retta_dopo_ritiro_da)
  return {
    disponibile: true,
    ritirato: r.stato === STATO_RITIRATO,
    attivo: r.retta_dopo_ritiro,
    cambiato_il: r.retta_dopo_ritiro_il,
    cambiato_da: autore,
    impedimento: impedimentoDi(r),
    anno: `${anno.inizio.slice(0, 4)}/${anno.fine.slice(2, 4)}`,
    mesi_da_generare: mancanti.mesi,
    senza_importo: mancanti.senzaImporto,
  }
}

/** Com'è l'interruttore adesso. `null` = la lettura è caduta (già a log): chi chiama lo dice, non lo tratta da «spento». */
export async function leggiRettaDopoRitiro(
  supabase: SupabaseClient,
  { alunnoId, scuolaId }: { alunnoId: string; scuolaId: string },
): Promise<StatoRettaDopoRitiro | null> {
  const t = await trovaFrequenza(supabase, alunnoId, scuolaId)
  if (t.esito === 'guasto') return null
  if (t.esito !== 'trovata') return { disponibile: false, motivo: t.esito }
  return componi(supabase, t.riga, t.anno, alunnoId)
}

/** Accende o spegne, e registra chi e quando. Ripetere la stessa scelta non scrive niente (`cambiato: false`). */
export async function cambiaRettaDopoRitiro(
  supabase: SupabaseClient,
  { alunnoId, scuolaId, attivo, attore }: { alunnoId: string; scuolaId: string; attivo: boolean; attore: AppUser },
): Promise<EsitoCambio> {
  const rifiuta = (codice: CodiceRettaDopoRitiro): EsitoCambio => {
    logEvento('pagamento', codice === 'RETTA_DOPO_RITIRO_NON_SALVATA' ? 'error' : 'warn', {
      operazione: `${OPERAZIONE}:cambia`, esito: 'non-cambiata', error_code: codice, alunno: alunnoId,
    })
    return { ok: false, codice }
  }

  const t = await trovaFrequenza(supabase, alunnoId, scuolaId)
  if (t.esito !== 'trovata') return rifiuta(CODICE_SENZA_FREQUENZA[t.esito])
  const { riga, anno } = t
  if (riga.stato !== STATO_RITIRATO) return rifiuta('RETTA_DOPO_RITIRO_NON_RITIRATO')
  if (riga.retta_dopo_ritiro === attivo) return { ok: true, cambiato: false, stato: await componi(supabase, riga, anno, alunnoId) }
  // Spegnere si può sempre; accendere solo se c'è una retta di questo bambino.
  const impedimento = attivo ? impedimentoDi(riga) : null
  if (impedimento) return rifiuta(impedimento === 'esente' ? 'RETTA_DOPO_RITIRO_ESENTE' : 'RETTA_DOPO_RITIRO_A_CARICO')

  // `stato` nel filtro: se nel frattempo il bambino è tornato fra gli iscritti non si scrive niente. L'ora la mette il trigger.
  const { data, error } = await supabase
    .from('frequenze')
    .update({ retta_dopo_ritiro: attivo, retta_dopo_ritiro_da: attore.id })
    .eq('id', riga.id)
    .eq('stato', STATO_RITIRATO)
    .select(COLONNE)
  if (error) {
    if (schemaAnnoIndietro(error)) return rifiuta('RETTA_DOPO_RITIRO_NON_DISPONIBILE')
    if (String(error.message ?? '').includes('RETTA_DOPO_RITIRO_ALUNNO_ISCRITTO')) return rifiuta('RETTA_DOPO_RITIRO_NON_RITIRATO')
    logErrore({ operazione: `${OPERAZIONE}:cambia` }, error)
    return rifiuta('RETTA_DOPO_RITIRO_NON_SALVATA')
  }
  const scritta = ((data ?? []) as unknown as RigaFrequenza[])[0]
  if (!scritta) return rifiuta('RETTA_DOPO_RITIRO_NON_RITIRATO')

  await registra(supabase, { alunnoId, frequenza: scritta, dopo: attivo, attore, causa: 'scelta' })
  return { ok: true, cambiato: true, stato: await componi(supabase, scritta, anno, alunnoId) }
}

async function registra(
  supabase: SupabaseClient,
  o: { alunnoId: string; frequenza: { id: string; scuola_id: string }; dopo: boolean; attore: AppUser; causa: 'scelta' | 'rientro' },
): Promise<void> {
  await logScrittura(supabase, {
    attore: o.attore,
    entitaTipo: 'retta_dopo_ritiro',
    entitaId: o.alunnoId,
    azione: 'update',
    scuolaId: o.frequenza.scuola_id,
    valorePrima: { retta_dopo_ritiro: !o.dopo },
    valoreDopo: { retta_dopo_ritiro: o.dopo, frequenza_id: o.frequenza.id, causa: o.causa },
  })
  logEvento('pagamento', 'info', {
    operazione: `${OPERAZIONE}:cambia`, esito: o.dopo ? 'accesa' : 'spenta', tipo: o.causa, alunno: o.alunnoId, ruolo: o.attore.role,
  })
}

/** L'interruttore acceso di un bambino, letto PRIMA di riportarlo fra gli iscritti (il database lo spegnerà). */
export async function rettaDopoRitiroAccesa(
  supabase: SupabaseClient,
  { alunnoId, annoSedeId }: { alunnoId: string; annoSedeId: string | null },
): Promise<{ id: string; scuola_id: string } | null> {
  if (!annoSedeId) return null
  const { data, error } = await supabase
    .from('frequenze')
    .select('id, scuola_id')
    .eq('alunno_id', alunnoId)
    .eq('anno_sede_id', annoSedeId)
    .eq('retta_dopo_ritiro', true)
    .maybeSingle()
  if (error) {
    // Il rientro non si ferma: l'interruttore lo spegne comunque il database, che lascia la sua riga in `app_log`.
    if (!schemaAnnoIndietro(error)) logErrore({ operazione: `${OPERAZIONE}:prima-del-rientro` }, error)
    return null
  }
  return data as { id: string; scuola_id: string } | null
}

/** Dopo un rientro riuscito: chi ha riportato il bambino fra gli iscritti ha anche spento l'interruttore. */
export async function registraSpegnimentoDaRientro(
  supabase: SupabaseClient,
  { alunnoId, frequenza, attore }: { alunnoId: string; frequenza: { id: string; scuola_id: string }; attore: AppUser },
): Promise<void> {
  await registra(supabase, { alunnoId, frequenza, dopo: false, attore, causa: 'rientro' })
}

/** Da dove viene un ritirato che paga ancora: la classe che aveva al ritiro. */
export interface RitiratoPagante { section_id: string | null; classe_sezione: string | null }

/**
 * I ritirati con l'interruttore acceso, nell'anno non ancora chiuso delle sedi date. Serve alla CONTABILITÀ e all'elenco dei non
 * iscritti, mai a una schermata didattica. Mappa vuota sul database non migrato; `null` se la lettura è caduta (già a log).
 */
export async function ritiratiPaganti(supabase: SupabaseClient, sedi: readonly string[]): Promise<Map<string, RitiratoPagante> | null> {
  const paganti = new Map<string, RitiratoPagante>()
  if (sedi.length === 0) return paganti
  const caduta = (error: { code?: string | null }) => (letturaCaduta(error).esito === 'schema' ? paganti : null)

  const f = await supabase
    .from('frequenze')
    .select('alunno_id, anno_sede_id, retta_dopo_ritiro_section_id')
    .in('scuola_id', [...sedi])
    .eq('retta_dopo_ritiro', true)
  if (f.error) return caduta(f.error)
  const righe = (f.data ?? []) as { alunno_id: string; anno_sede_id: string; retta_dopo_ritiro_section_id: string | null }[]
  if (righe.length === 0) return paganti

  const a = await supabase.from('anni_sede').select('id, stato').in('id', [...new Set(righe.map((r) => r.anno_sede_id))])
  if (a.error) return caduta(a.error)
  const inCorso = new Set(((a.data ?? []) as { id: string; stato: string }[]).filter((x) => ANNI_IN_CORSO.includes(x.stato)).map((x) => x.id))

  const idClassi = [...new Set(righe.map((r) => r.retta_dopo_ritiro_section_id).filter((x): x is string => !!x))]
  const nomi = new Map<string, string>()
  if (idClassi.length > 0) {
    const c = await supabase.from('sections').select('id, name').in('id', idClassi)
    if (c.error) return caduta(c.error)
    for (const x of (c.data ?? []) as { id: string; name: string | null }[]) nomi.set(x.id, x.name ?? '')
  }
  for (const r of righe) {
    if (!inCorso.has(r.anno_sede_id)) continue
    const classe = r.retta_dopo_ritiro_section_id
    paganti.set(r.alunno_id, { section_id: classe, classe_sezione: classe ? nomi.get(classe) || null : null })
  }
  return paganti
}

/** La riga di un bambino con la classe di provenienza al posto di quella che non ha più, e `ritirato: true`. Le altre restano com'erano. */
export function conClasseDiProvenienza<T extends { section_id?: string | null; classe_sezione?: string | null }>(
  riga: T, provenienza: RitiratoPagante | undefined,
): T & { ritirato?: boolean } {
  return provenienza ? { ...riga, ...provenienza, ritirato: true } : riga
}
