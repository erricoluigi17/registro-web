/**
 * La visita fissata detta a Google Analytics dal server (Measurement Protocol di GA4), spec dei tracciamenti del
 * 10/12/2026. Va solo per chi ha risposto «Accetto»: l'id anonimo di Analytics (`_ga`) e la sessione sono quelli
 * salvati con la sua richiesta. Google Ads la prende da Analytics come risultato (lo imposta la regia nel pannello).
 *
 * Indirizzo europeo (`region1`), come dice la guida di Google per raccogliere i dati nell'Unione. Il segreto sta
 * nell'indirizzo, perché così lo vuole Google: `externalFetch` scrive nei log solo il percorso (`/mp/collect`), mai
 * la query, e l'operazione è dichiarata a mano.
 */
import { externalFetch } from '@/lib/logging/external'
import { logEvento } from '@/lib/logging/logger'
import { CONTENUTI, type Eta } from './contenuti'

/** `GA4_MP_SECRET` (facoltativa, `docs/env.md`): senza, a Google non va niente. */
export function segretoGoogle(): string | null {
  const s = process.env.GA4_MP_SECRET?.trim()
  return s ? s : null
}

export interface VisitaGoogle {
  /** Le ultime due parti di `_ga` (`1234567890.1700000000`). */
  clientId: string
  /** Il numero di sessione letto da `_ga_<id>`, se c'era. */
  sessione?: string
  sede: string
  eta?: Eta
  /** Sede di collaudo: l'evento si vede in DebugView e non nei rapporti. */
  prova?: boolean
}

/** Manda `visita_fissata`. Non lancia: un guasto di Google resta una riga nei log. */
export async function inviaVisitaGoogle(v: VisitaGoogle, segreto: string): Promise<boolean> {
  const operazione = 'visita/google-visita'
  const corpo = {
    client_id: v.clientId,
    consent: { ad_user_data: 'GRANTED', ad_personalization: 'GRANTED' },
    events: [{
      name: 'visita_fissata',
      params: {
        ...(v.sessione ? { session_id: v.sessione } : {}),
        engagement_time_msec: 1,
        sede: v.sede,
        ...(v.eta ? { eta: v.eta } : {}),
        ...(v.prova ? { debug_mode: 1 } : {}),
      },
    }],
  }
  const indirizzo = `https://region1.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(CONTENUTI.googleId)}` +
    `&api_secret=${encodeURIComponent(segreto)}`
  const esito = await externalFetch('google', indirizzo, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }, { evento: 'visita', campi: { operazione } })
  if (esito.ok) logEvento('visita', 'info', { operazione, esito: 'visita-inviata' })
  return esito.ok
}
