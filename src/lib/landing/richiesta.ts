/**
 * PAGINA DELLE VISITE · la richiesta che arriva dal modulo: regole, sede, indirizzi di ritorno.
 *
 * Il modulo lo posta un browser, spesso senza JavaScript: per questo ogni esito è un INDIRIZZO di pagina (303), mai
 * una risposta JSON. Negli indirizzi entrano solo sede, età e un identificativo casuale, scelti fra valori noti: mai il
 * nome, mai il numero, mai un valore copiato dalla richiesta così com'è.
 */
import { z } from 'zod'
import { normalizzaTelefono } from '@/lib/crm/contatti'
import { isScuolaE2E, type EsitoSedi, type SedeMinima } from '@/lib/scuole/reali'
import { ETA, FRASE_CONSENSO, SEDI_SLUG, type Eta, type SedeSlug } from './contenuti'

/** Le sedi del modulo: le tre vere e `prova`, che il link sceglie solo con `?sede=prova` (la pagina non la mostra). */
export const SEDI_MODULO = [...SEDI_SLUG, 'prova'] as const
export type SedeModulo = (typeof SEDI_MODULO)[number]

const UTM = ['source', 'medium', 'campaign', 'content', 'term'] as const

const facoltativo = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined))

export const richiestaVisitaSchema = z.object({
  sede: z.enum(SEDI_MODULO),
  per: z.enum(ETA),
  nome: z.string().trim().min(1).max(60),
  cellulare: z.string().trim().max(30).refine((v) => normalizzaTelefono(v) !== null, { message: 'Numero non valido' }),
  v: facoltativo(40),
  utm_source: facoltativo(200),
  utm_medium: facoltativo(200),
  utm_campaign: facoltativo(200),
  utm_content: facoltativo(200),
  utm_term: facoltativo(200),
  fbclid: facoltativo(500),
}).refine((d) => !(d.sede === 'aversa' && d.per === 'primaria'), { path: ['per'], message: 'Ad Aversa non c’è la primaria' })
export type RichiestaVisita = z.output<typeof richiestaVisitaSchema>

/** I campi di testo del modulo, come oggetto piatto. Un file al posto di un campo si scarta. */
export function campiDelModulo(form: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [chiave, valore] of form.entries()) if (typeof valore === 'string' && !(chiave in out)) out[chiave] = valore
  return out
}

const NOME_DB: Record<SedeSlug, string> = { giugliano: 'Kidville Giugliano', aversa: 'Kidville Aversa', cesa: 'Kidville Cesa' }

/**
 * La sede del database per lo slug del modulo, cercata per NOME fra quelle vere e attive (nessun uuid nel codice).
 * `prova` è la sede di collaudo (`isScuolaE2E`): quella col nome «Demo» se c'è, altrimenti la prima di collaudo.
 */
export function sedeDaSlug(esito: EsitoSedi, slug: SedeModulo): SedeMinima | null {
  if (slug === 'prova') {
    const collaudo = esito.tutte.filter(isScuolaE2E)
    return collaudo.find((s) => /demo/i.test(s.nome)) ?? collaudo[0] ?? null
  }
  const nome = NOME_DB[slug].toLowerCase()
  return esito.reali.find((s) => s.nome.trim().toLowerCase() === nome) ?? null
}

/** Il nome di battesimo: la prima parola di quello che la famiglia ha scritto. */
export function primoNome(nome: string | null | undefined): string | null {
  const prima = (nome ?? '').trim().split(/\s+/)[0]
  return prima ? prima.slice(0, 40) : null
}

const slugValido = (v: unknown): v is SedeModulo => typeof v === 'string' && (SEDI_MODULO as readonly string[]).includes(v)
const etaValida = (v: unknown): v is Eta => typeof v === 'string' && (ETA as readonly string[]).includes(v)

function query(sede: unknown, per: unknown, r?: string): string {
  const q = new URLSearchParams()
  if (slugValido(sede)) q.set('sede', sede)
  if (etaValida(per) && !(sede === 'aversa' && per === 'primaria')) q.set('per', per)
  if (r) q.set('r', r)
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const indirizzoGrazie = (sede: SedeModulo, per: Eta, r: string) => `/visita/grazie${query(sede, per, r)}`
export const indirizzoNonRiuscito = (sede?: unknown, per?: unknown) => `/visita/grazie${query(sede, per)}#non-riuscito`
export const indirizzoModuloErrore = (sede?: unknown, per?: unknown) => `/visita${query(sede, per)}#modulo-errore`

/** I `dati` dell'evento `richiesta_sito`: età, annuncio, versione della pagina, consenso WhatsApp con l'ora. */
export function datiRichiesta(d: RichiestaVisita, evento: string, ora: Date): Record<string, unknown> {
  const utm: Record<string, string> = {}
  for (const k of UTM) {
    const v = d[`utm_${k}`]
    if (v) utm[k] = v
  }
  return {
    eta: d.per,
    versione: d.v ?? null,
    evento,
    ...(Object.keys(utm).length ? { utm } : {}),
    ...(d.fbclid ? { fbclid: d.fbclid } : {}),
    consenso: { testo: FRASE_CONSENSO, il: ora.toISOString() },
  }
}
