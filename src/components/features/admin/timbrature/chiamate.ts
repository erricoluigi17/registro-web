import { logClient, nomeErrore } from '@/lib/logging/client'
import { erroreDaRisposta } from '@/lib/ui/esito-fetch'

/**
 * Le chiamate della pagina Timbrature. Ogni rifiuto torna come TESTO già pronto (catalogo se il codice è dichiarato,
 * altrimenti il fallback): la schermata lo mostra e non fa sembrare riuscito niente. Senza rete lo dice a parte.
 */
export type Esito<T> = { ok: true; dati: T } | { ok: false; testo: string; codice?: string | null; stato?: number }

export function url(percorso: string, scuolaId: string, extra: Record<string, string> = {}): string {
  return `/api/admin/timbrature/${percorso}?${new URLSearchParams({ scuola_id: scuolaId, ...extra }).toString()}`
}

export async function chiama<T = unknown>(
  indirizzo: string,
  opzioni: { metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; corpo?: unknown; fallback: string; senzaRete: string },
): Promise<Esito<T>> {
  try {
    const res = await fetch(indirizzo, {
      method: opzioni.metodo ?? 'GET',
      cache: 'no-store',
      ...(opzioni.corpo !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opzioni.corpo) }
        : {}),
    })
    if (!res.ok) {
      const e = await erroreDaRisposta(res, opzioni.fallback)
      logClient({ livello: 'warn', evento: 'js', messaggio: 'admin-timbrature-rifiutata', campi: { stato: res.status } })
      return { ok: false, testo: e.testo, codice: e.codice, stato: res.status }
    }
    let dati: T
    try {
      dati = (await res.json()) as T
    } catch (err) {
      // Risposta ok ma non leggibile (HTML di un proxy, corpo troncato): non si dà per fatto quello che non si può verificare.
      logClient({ livello: 'error', evento: 'js', messaggio: 'admin-timbrature-risposta-illeggibile', campi: { stato: res.status, tipo: nomeErrore(err) } })
      return { ok: false, testo: opzioni.fallback, stato: res.status }
    }
    return { ok: true, dati }
  } catch (err) {
    logClient({ livello: 'warn', evento: 'js', messaggio: 'admin-timbrature-senza-rete', campi: { tipo: nomeErrore(err) } })
    return { ok: false, testo: opzioni.senzaRete }
  }
}

/** Indirizzo di una route senza query (per le scritture, che portano la sede nel corpo). */
export function api(nome: string): string {
  return `/api/admin/timbrature/${nome}`
}
