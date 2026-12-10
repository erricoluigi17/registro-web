/**
 * PAGINA DELLE VISITE · il «contatto» detto a Meta dal server (Conversions API).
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

/** Manda il «contatto». Non lancia: un guasto di Meta non tocca la famiglia, resta una riga nei log. */
export async function inviaLeadMeta(l: LeadMeta, gettone: string): Promise<boolean> {
  const impronta = (v: string) => createHash('sha256').update(v).digest('hex')
  const corpo = {
    access_token: gettone,
    ...(l.codiceProva ? { test_event_code: l.codiceProva } : {}),
    data: [{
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
    }],
  }
  const esito = await externalFetch('meta', `https://graph.facebook.com/${VERSIONE_GRAPH}/${CONTENUTI.pixelId}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }, { evento: 'visita', campi: { operazione: 'visita/meta-lead' } })
  if (esito.ok) logEvento('visita', 'info', { operazione: 'visita/meta-lead', esito: 'lead-inviato' })
  return esito.ok
}
