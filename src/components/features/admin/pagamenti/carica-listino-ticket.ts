import { logClient, nomeErrore } from '@/lib/logging/client';
import { leggiListino, type VoceListino } from '@/lib/pagamenti/listino-ticket';

export type EsitoListino = { ok: true; listino: VoceListino[] } | { ok: false };

/** Gli uuid di sede si confrontano senza badare alle maiuscole. */
const stessaSede = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Legge il listino dei ticket di UNA sede. Un solo posto per le schermate che lo usano: la sede
 * si dichiara sempre, e la risposta deve essere di QUELLA sede. Proporre (o riscrivere) il prezzo
 * di un altro plesso vorrebbe dire incassare la cifra sbagliata.
 *
 * Non rigetta mai: ogni guasto torna `{ ok: false }` ed è già registrato con il suo motivo. Chi
 * chiama non deve trattarlo come un listino vuoto: «non l'ho letto» non è «non ce l'ha».
 *
 * @param contesto prefisso dei messaggi di log, per sapere da quale schermata arrivano
 */
export async function caricaListinoTicket(
  { userId, sede, contesto }: { userId: string; sede: string; contesto: string },
): Promise<EsitoListino> {
  try {
    const res = await fetch(`/api/admin/settings?userId=${userId}&scuola_id=${encodeURIComponent(sede)}`, {
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
    });
    if (!res.ok) {
      logClient({ livello: 'warn', evento: 'fetch', messaggio: `${contesto}-non-caricati`, stato: res.status });
      return { ok: false };
    }
    const d = (await res.json()) as { success?: boolean; data?: { scuola_id?: unknown; ticket_pacchetti?: unknown } } | null;
    const lista = d?.data?.ticket_pacchetti ?? [];
    if (!d?.success || !Array.isArray(lista)) {
      logClient({ livello: 'warn', evento: 'fetch', messaggio: `${contesto}-risposta-inattesa`, stato: 200 });
      return { ok: false };
    }
    if (!stessaSede(d.data?.scuola_id, sede)) {
      logClient({ livello: 'error', evento: 'fetch', messaggio: `${contesto}-sede-diversa`, stato: 200 });
      return { ok: false };
    }
    const listino = leggiListino(lista);
    if (listino.length < lista.length) {
      logClient({ livello: 'warn', evento: 'fetch', messaggio: `${contesto}-voci-scartate`, stato: 200 });
    }
    return { ok: true, listino };
  } catch (err) {
    logClient({ livello: 'warn', evento: 'fetch', messaggio: `${contesto}-non-caricati: ${nomeErrore(err)}` });
    return { ok: false };
  }
}
