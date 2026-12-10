/**
 * PAGINA DELLE VISITE · il «contatto» e la visita fissata detti a Meta dal server (Conversions API).
 *
 * Parte SOLO se la famiglia ha risposto «Accetto» alla domanda sui cookie del modulo (il campo `cookie`, non il cookie
 * del riquadro: piano del 10/12/2026) e SOLO se `META_CAPI_TOKEN` esiste (facoltativa,
 * `docs/env.md`): senza, conta solo il Pixel della pagina di grazie. Lo stesso `event_id` del Pixel fa sì che Meta
 * conti il contatto una volta sola. Numero ed email vanno a Meta solo come impronta SHA-256, come chiede la loro guida;
 * nome, cognome e messaggio non ci vanno mai. Il gettone sta nel corpo, non nell'indirizzo: gli indirizzi finiscono nei log.
 */
import { createHash } from 'node:crypto'
import { externalFetch } from '@/lib/logging/external'
import { logEvento } from '@/lib/logging/logger'
import { CONTENUTI, type Eta } from './contenuti'

const VERSIONE_GRAPH = 'v21.0'

export interface LeadMeta {
  eventId: string
  telefonoNorm: string
  /** Già normalizzata (minuscolo, senza spazi): è la forma che Meta vuole prima dell'impronta. */
  emailNorm: string
  sede: string
  /** Solo se il link dell'annuncio la portava. */
  eta?: Eta
  quando: Date
  url: string
  ip: string
  userAgent: string | null
  fbp?: string
  fbc?: string
  /** Il codice degli eventi di prova di Meta: solo per la sede di collaudo. */
  codiceProva?: string
}

/** Un cookie per nome, o `null`. */
export function cookieDi(request: Request, nome: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${nome}=([^;]*)`).exec(request.headers.get('cookie') ?? '')
  return m ? decodeURIComponent(m[1]) : null
}

export function gettoneMeta(): string | null {
  const t = process.env.META_CAPI_TOKEN?.trim()
  return t ? t : null
}

/** `META_TEST_EVENT_CODE` (facoltativa): con questa la sede di collaudo manda a Meta, marcata come prova. */
export function codiceProvaMeta(): string | null {
  const c = process.env.META_TEST_EVENT_CODE?.trim()
  return c ? c : null
}

const impronta = (v: string) => createHash('sha256').update(v).digest('hex')

/**
 * Spedisce un evento della Conversions API sul set di dati del Pixel. È l'unica strada per tutti e due gli eventi
 * (`Lead` dalla pagina, `Schedule` dal CRM): stesso indirizzo, stessa versione, gettone nel corpo. Non lancia.
 */
async function spedisci(evento: Record<string, unknown>, gettone: string, codiceProva: string | undefined,
  operazione: string, esitoBuono: string): Promise<boolean> {
  const corpo = { access_token: gettone, ...(codiceProva ? { test_event_code: codiceProva } : {}), data: [evento] }
  const esito = await externalFetch('meta', `https://graph.facebook.com/${VERSIONE_GRAPH}/${CONTENUTI.pixelId}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }, { evento: 'visita', campi: { operazione } })
  if (esito.ok) logEvento('visita', 'info', { operazione, esito: esitoBuono })
  return esito.ok
}

/** Manda il «contatto». Non lancia: un guasto di Meta non tocca la famiglia, resta una riga nei log. */
export async function inviaLeadMeta(l: LeadMeta, gettone: string): Promise<boolean> {
  return spedisci({
    event_name: 'Lead',
    event_time: Math.floor(l.quando.getTime() / 1000),
    event_id: l.eventId,
    action_source: 'website',
    event_source_url: l.url,
    user_data: {
      ph: [impronta('39' + l.telefonoNorm)],
      em: [impronta(l.emailNorm)],
      client_ip_address: l.ip,
      ...(l.userAgent ? { client_user_agent: l.userAgent } : {}),
      ...(l.fbp ? { fbp: l.fbp } : {}),
      ...(l.fbc ? { fbc: l.fbc } : {}),
    },
    custom_data: { sede: l.sede, ...(l.eta ? { eta: l.eta } : {}) },
  }, gettone, l.codiceProva, 'visita/meta-lead', 'lead-inviato')
}

/**
 * La visita fissata, per Meta (spec dei tracciamenti del 10/12/2026). La decide `src/lib/crm/visita-fissata.ts`; qui
 * si spedisce e basta. `eventId` è l'id dell'appuntamento: un secondo invio della stessa visita Meta lo scarta.
 */
export interface VisitaMeta {
  eventId: string
  quando: Date
  /** I numeri della scheda, già normalizzati (senza prefisso): uno o più. */
  telefoniNorm: readonly string[]
  emailNorm: readonly string[]
  fbp?: string
  fbc?: string
  /** `chat` se la famiglia è arrivata da WhatsApp o dai social, `phone_call` dal telefono, altrimenti `other`. */
  actionSource: 'chat' | 'phone_call' | 'other'
  sede: string
  eta?: Eta
  fissataDa: 'assistente' | 'segreteria'
  /** L'origine della scheda nel CRM (`sito`, `whatsapp`, `telefonata`…). */
  origine: string
  codiceProva?: string
}

/**
 * Manda `Schedule`. Mai IP, browser o indirizzo della pagina: l'evento nasce nel CRM, non sul telefono della famiglia.
 * Le chiavi senza valore non compaiono. Non lancia.
 */
export async function inviaVisitaMeta(v: VisitaMeta, gettone: string): Promise<boolean> {
  return spedisci({
    event_name: 'Schedule',
    event_time: Math.floor(v.quando.getTime() / 1000),
    event_id: v.eventId,
    action_source: v.actionSource,
    user_data: {
      ph: v.telefoniNorm.map((t) => impronta('39' + t)),
      ...(v.emailNorm.length ? { em: v.emailNorm.map(impronta) } : {}),
      ...(v.fbp ? { fbp: v.fbp } : {}),
      ...(v.fbc ? { fbc: v.fbc } : {}),
    },
    custom_data: { sede: v.sede, ...(v.eta ? { eta: v.eta } : {}), fissata_da: v.fissataDa, origine: v.origine },
  }, gettone, v.codiceProva, 'visita/meta-visita', 'visita-inviata')
}
