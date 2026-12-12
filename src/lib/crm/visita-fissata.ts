/**
 * LA VISITA FISSATA, DETTA A META E A GOOGLE (spec dei tracciamenti della pagina delle visite, 10/12/2026).
 *
 * La visita nasce in due punti soli: l'agenda della segreteria (`POST /api/admin/crm/appuntamenti`) e l'assistente
 * (`POST /api/crm/ai/prenota`, solo `creata` e mai le ripetizioni). Tutti e due chiamano `annunciaVisitaFissata`,
 * che lavora dopo la risposta (`after()`): la segreteria e l'assistente non aspettano Meta né Google, e un loro guasto
 * non tocca la visita.
 *
 * Si comunica solo il PRIMO appuntamento mai creato per la scheda (anche se poi annullato): una famiglia, una visita.
 * Prima di tutto la spunta «non comunicare a Meta e Google» della scheda (colonna `non_comunicare_annunci`, la mette la
 * segreteria quando una famiglia lo chiede): vince su tutto, anche su «Accetto», sull'interruttore e sulla sede di
 * collaudo. Non richiama niente: una visita già comunicata resta com'è, la spunta vale dalle visite dopo.
 * La scelta sui cookie è quella dell'ultima richiesta dal sito che la porta, salvo un «No» dato dopo l'invio
 * (`scelta-cookie.ts`): «No» vale sempre, anche contro l'interruttore. Chi una scelta non l'ha (non è passato dal modulo) va a Meta coi soli contatti cifrati (tutti i
 * numeri della scheda e l'email, se c'è; niente codici dei cookie), e solo se il titolare ha acceso
 * `META_VISITE_NUMERO_CIFRATO` (a informativa pubblicata). Google solo con «Accetto» e l'id di
 * Analytics salvato. La sede di collaudo non manda niente, salvo con `META_TEST_EVENT_CODE`, e allora tutto è marcato.
 *
 * Una riga di log per visita, col motivo: mai nomi, numeri o email (i contatti vanno a Meta solo come impronta).
 */
import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server-client'
import { logEvento } from '@/lib/logging/logger'
import { isScuolaE2E } from '@/lib/scuole/reali'
import type { CodiciAnnuncio } from '@/lib/landing/codici'
import { ETA, type Eta } from '@/lib/landing/contenuti'
import { inviaVisitaGoogle, segretoGoogle } from '@/lib/landing/google'
import { codiceProvaMeta, gettoneMeta, inviaVisitaMeta } from '@/lib/landing/meta'
import { slugDellaSede } from '@/lib/landing/richiesta'
import { leggiSceltaCookie } from './scelta-cookie'

export type ViaVisita = 'ai' | 'segreteria'

export interface VisitaFissata {
  scuolaId: string
  schedaId: string
  appuntamentoId: string
  via: ViaVisita
}

export interface FattiVisita {
  collaudo: boolean
  codiceProva: string | null
  anonimizzata: boolean
  primoAppuntamento: boolean
  scelta: 'si' | 'no' | null
  codici: CodiciAnnuncio | null
  interruttore: boolean
  haContatti: boolean
  /** La spunta «non comunicare a Meta e Google» della scheda. */
  nonComunicare: boolean
}

export type MotivoVisita =
  | 'non-comunicare' | 'collaudo' | 'anonimizzata' | 'non-prima' | 'senza-contatti' | 'scelta-no' | 'scelta-si'
  | 'senza-scelta-spento' | 'senza-scelta-acceso'

export interface DecisioneVisita {
  meta: false | 'con-codici' | 'solo-contatti'
  google: boolean
  motivo: MotivoVisita
}

/** La tabella della spec, nell'ordine in cui si controlla. Pura. */
export function decidiVisitaFissata(f: FattiVisita): DecisioneVisita {
  const niente = (motivo: MotivoVisita): DecisioneVisita => ({ meta: false, google: false, motivo })
  if (f.nonComunicare) return niente('non-comunicare')
  if (f.collaudo && !f.codiceProva) return niente('collaudo')
  if (f.anonimizzata) return niente('anonimizzata')
  if (!f.primoAppuntamento) return niente('non-prima')
  if (!f.haContatti) return niente('senza-contatti')
  if (f.scelta === 'no') return niente('scelta-no')
  if (f.scelta === 'si') return { meta: 'con-codici', google: Boolean(f.codici?.ga), motivo: 'scelta-si' }
  if (!f.interruttore) return niente('senza-scelta-spento')
  return { meta: 'solo-contatti', google: false, motivo: 'senza-scelta-acceso' }
}

/** `META_VISITE_NUMERO_CIFRATO`: accesa SOLO col valore esatto `si`. Assente o qualsiasi altro valore → spenta. */
export function interruttoreNumeroCifrato(): boolean {
  return process.env.META_VISITE_NUMERO_CIFRATO?.trim() === 'si'
}

type Dati = Record<string, unknown>
const OPERAZIONE = 'crm/visita-fissata'

const etaValida = (v: unknown): Eta | undefined =>
  typeof v === 'string' && (ETA as readonly string[]).includes(v) ? (v as Eta) : undefined

const testo = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** I codici salvati con la richiesta, presi chiave per chiave: nel database è JSON libero. */
function codiciDi(v: unknown): CodiciAnnuncio | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Dati
  const c: CodiciAnnuncio = {
    fbp: testo(o.fbp), fbc: testo(o.fbc), ga: testo(o.ga), ga_sessione: testo(o.ga_sessione),
    gclid: testo(o.gclid), gbraid: testo(o.gbraid), wbraid: testo(o.wbraid),
  }
  for (const k of Object.keys(c) as (keyof CodiciAnnuncio)[]) if (c[k] === undefined) delete c[k]
  return Object.keys(c).length ? c : null
}

const elenco = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [])

/** Dove è avvenuta la conversione, per Meta: mai `website` (la visita non nasce sulla pagina). */
function azioneDi(via: ViaVisita, origine: string): 'chat' | 'phone_call' | 'other' {
  if (via === 'ai') return 'chat'
  return origine === 'telefonata' ? 'phone_call' : 'other'
}

/** Legge il CRM, decide, manda. Non lancia: un guasto diventa una riga `error` e la visita resta com'è. */
export async function comunicaVisitaFissata(v: VisitaFissata): Promise<void> {
  const base = { operazione: OPERAZIONE, entita_id: v.appuntamentoId, scuola_id: v.scuolaId }
  try {
    const supabase = await createAdminClient()
    // La scheda con `*`: la colonna della spunta arriva con la migrazione dell'11/12/2026, e prima non c'è. Una colonna
    // chiesta per nome farebbe fallire la lettura; senza colonna, invece, nessuno ha potuto mettere la spunta.
    const [sede, scheda, appuntamenti, cookie] = await Promise.all([
      supabase.from('schools').select('id, nome').eq('id', v.scuolaId).maybeSingle<{ id: string; nome: string }>(),
      supabase.from('crm_schede').select('*')
        .eq('id', v.schedaId).eq('scuola_id', v.scuolaId).maybeSingle<Dati>(),
      supabase.from('crm_appuntamenti').select('id, creato_il')
        .eq('scheda_id', v.schedaId).eq('scuola_id', v.scuolaId)
        .order('creato_il', { ascending: true }).order('id', { ascending: true }).limit(2),
      leggiSceltaCookie(supabase, v.schedaId, v.scuolaId),
    ])
    for (const r of [sede, scheda, appuntamenti]) if (r.error) throw new Error(`lettura del CRM: ${r.error.code}`)

    const scuola = sede.data ?? { id: v.scuolaId, nome: '' }
    const telefoni = elenco(scheda.data?.telefoni_norm)
    const email = elenco(scheda.data?.email_norm)
    const origine = testo(scheda.data?.origine) ?? 'altro'
    const { scelta } = cookie
    const conScelta = cookie.richiesta?.dati
    const eta = etaValida(conScelta?.eta) ?? cookie.richieste.map((r) => etaValida(r.dati.eta)).find(Boolean)
    const codici = scelta === 'si' ? codiciDi(conScelta?.codici) : null
    const collaudo = isScuolaE2E(scuola)
    const codiceProva = collaudo ? codiceProvaMeta() : null

    const decisione = decidiVisitaFissata({
      collaudo,
      codiceProva,
      anonimizzata: Boolean(scheda.data?.anonimizzata_il),
      primoAppuntamento: (appuntamenti.data ?? [])[0]?.id === v.appuntamentoId,
      scelta,
      codici,
      interruttore: interruttoreNumeroCifrato(),
      haContatti: telefoni.length + email.length > 0,
      nonComunicare: scheda.data?.non_comunicare_annunci === true,
    })

    const slug = slugDellaSede(scuola) ?? 'altra'
    const gettone = decisione.meta ? gettoneMeta() : null
    const segreto = decisione.google && codici?.ga ? segretoGoogle() : null
    const invii: Promise<boolean>[] = []
    if (decisione.meta && gettone) {
      invii.push(inviaVisitaMeta({
        eventId: v.appuntamentoId,
        quando: new Date(),
        telefoniNorm: telefoni,
        emailNorm: email,
        ...(decisione.meta === 'con-codici' ? { fbp: codici?.fbp, fbc: codici?.fbc } : {}),
        actionSource: azioneDi(v.via, origine),
        sede: slug,
        eta,
        fissataDa: v.via === 'ai' ? 'assistente' : 'segreteria',
        origine,
        ...(codiceProva ? { codiceProva } : {}),
      }, gettone))
    }
    if (segreto && codici?.ga) {
      invii.push(inviaVisitaGoogle({ clientId: codici.ga, sessione: codici.ga_sessione, sede: slug, eta, prova: collaudo }, segreto))
    }
    await Promise.all(invii)

    const canale = gettone && segreto ? 'meta-google' : gettone ? 'meta' : segreto ? 'google' : 'nessuno'
    logEvento('visita', 'info', { ...base, esito: decisione.motivo, canale })
  } catch (err) {
    logEvento('visita', 'error', { ...base, esito: 'visita-non-comunicata' }, err)
  }
}

/** Mette la comunicazione dopo la risposta. Non lancia: fuori da una richiesta `after()` non c'è, e allora si salta. */
export function annunciaVisitaFissata(v: VisitaFissata): void {
  try {
    after(() => comunicaVisitaFissata(v))
  } catch (err) {
    logEvento('visita', 'error', {
      operazione: OPERAZIONE, esito: 'visita-non-comunicata', entita_id: v.appuntamentoId, scuola_id: v.scuolaId,
    }, err)
  }
}
