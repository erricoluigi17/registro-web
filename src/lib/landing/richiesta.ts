/**
 * PAGINA DELLE VISITE · la richiesta che arriva dal modulo: regole, sede, indirizzi di ritorno.
 *
 * Il modulo è quello della landing dell'anno scorso (scelta del titolare del 10/12/2026): nome, cognome, telefono,
 * email, sede, messaggio e la casella della privacy, che da quest'anno dice anche «accetto di essere ricontattato,
 * anche su WhatsApp». L'età del bambino NON si chiede: arriva solo se il link dell'annuncio la porta (`?per=nido`,
 * campo nascosto), altrimenti la chiede l'assistente nel primo messaggio.
 *
 * Il modulo lo posta un browser, spesso senza JavaScript: per questo ogni esito è un INDIRIZZO di pagina (303), mai
 * una risposta JSON. Negli indirizzi entrano solo sede, età e un identificativo casuale, scelti fra valori noti: mai il
 * nome, mai il numero, mai un valore copiato dalla richiesta così com'è.
 */
import { z } from 'zod'
import { normalizzaEmail, normalizzaTelefono } from '@/lib/crm/contatti'
import { isScuolaE2E, type EsitoSedi, type SedeMinima } from '@/lib/scuole/reali'
import { ETA, FRASE_CONSENSO, SEDI_SLUG, type Eta, type SedeSlug } from './contenuti'

/** Le sedi del modulo: le tre vere e `prova`, che il link sceglie solo con `?sede=prova` (la pagina non la mostra). */
export const SEDI_MODULO = [...SEDI_SLUG, 'prova'] as const
export type SedeModulo = (typeof SEDI_MODULO)[number]

const UTM = ['source', 'medium', 'campaign', 'content', 'term'] as const

const facoltativo = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined))

const etaValida = (v: unknown): v is Eta => typeof v === 'string' && (ETA as readonly string[]).includes(v)
/** Aversa non ha la primaria: un'età che la sede non ha non si rifiuta, si lascia cadere (la chiede l'assistente). */
const etaDellaSede = (sede: unknown, per: unknown): Eta | undefined =>
  etaValida(per) && !(sede === 'aversa' && per === 'primaria') ? per : undefined

export const richiestaVisitaSchema = z.object({
  nome: z.string().trim().min(1).max(60),
  cognome: facoltativo(60),
  telefono: z.string().trim().max(30).refine((v) => normalizzaTelefono(v) !== null, { message: 'Numero non valido' }),
  email: z.string().trim().max(120).refine((v) => normalizzaEmail(v) !== null, { message: 'Email non valida' }),
  sede: z.enum(SEDI_MODULO),
  messaggio: facoltativo(1000),
  /** La casella della privacy: senza, il browser non manda il modulo; se arriva senza, si torna al modulo. */
  privacy: z.literal('si'),
  /** Dal link dell'annuncio, nascosto. Un valore che non è un'età si ignora. */
  per: z.string().optional(),
  v: facoltativo(40),
  utm_source: facoltativo(200),
  utm_medium: facoltativo(200),
  utm_campaign: facoltativo(200),
  utm_content: facoltativo(200),
  utm_term: facoltativo(200),
  fbclid: facoltativo(500),
}).transform(({ per, ...d }) => ({ ...d, per: etaDellaSede(d.sede, per) }))
export type RichiestaVisita = z.output<typeof richiestaVisitaSchema>

/** I campi di testo del modulo, come oggetto piatto. Un file al posto di un campo si scarta. */
export function campiDelModulo(form: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [chiave, valore] of form.entries()) if (typeof valore === 'string' && !(chiave in out)) out[chiave] = valore
  return out
}

/** Nome e cognome come li vuole la scheda del CRM (`genitore_nome`, un campo solo). */
export const nomeCompleto = (d: Pick<RichiestaVisita, 'nome' | 'cognome'>) => [d.nome, d.cognome].filter(Boolean).join(' ')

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

const slugValido = (v: unknown): v is SedeModulo => typeof v === 'string' && (SEDI_MODULO as readonly string[]).includes(v)

function query(sede: unknown, per: unknown, r?: string): string {
  const q = new URLSearchParams()
  if (slugValido(sede)) q.set('sede', sede)
  const eta = etaDellaSede(sede, per)
  if (eta) q.set('per', eta)
  if (r) q.set('r', r)
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const indirizzoGrazie = (sede: SedeModulo, per: Eta | undefined, r: string) => `/visita/grazie${query(sede, per, r)}`
export const indirizzoNonRiuscito = (sede?: unknown, per?: unknown) => `/visita/grazie${query(sede, per)}#non-riuscito`
export const indirizzoModuloErrore = (sede?: unknown, per?: unknown) => `/visita${query(sede, per)}#modulo-errore`

/**
 * I `dati` dell'evento `richiesta_sito`: età (o `null`), annuncio, versione della pagina, consenso con l'ora. Niente
 * recapiti né testo della famiglia: il messaggio va nel `testo` dell'evento, email e cognome nella scheda.
 */
export function datiRichiesta(d: RichiestaVisita, evento: string, ora: Date): Record<string, unknown> {
  const utm: Record<string, string> = {}
  for (const k of UTM) {
    const v = d[`utm_${k}`]
    if (v) utm[k] = v
  }
  return {
    eta: d.per ?? null,
    versione: d.v ?? null,
    evento,
    ...(Object.keys(utm).length ? { utm } : {}),
    ...(d.fbclid ? { fbclid: d.fbclid } : {}),
    consenso: { testo: FRASE_CONSENSO, il: ora.toISOString() },
  }
}
