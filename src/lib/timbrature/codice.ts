import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Codici a rotazione dello schermo all'ingresso (progetto timbrature).
 * Funzioni pure: nessun database, nessun orologio implicito (l'istante lo passa il chiamante).
 */

export type Canale = 'qr' | 'cifre'

/** Il QR porta questo prefisso davanti ai 16 caratteri del codice: lo toglie chi lo legge, prima di `codiceValido`. */
export const PREFISSO_QR = 'KVT1:'

/** Numero della finestra di `secondi` secondi in cui cade `adesso` (epoca Unix, quindi indipendente dal fuso). */
export function finestraDi(secondi: number, adesso: Date): number {
  return Math.floor(adesso.getTime() / 1000 / secondi)
}

/**
 * HMAC-SHA256(segreto, `${canale}:${finestra}`). Il canale entra nel messaggio: le cifre
 * non valgono sul canale `qr` e viceversa.
 */
export function codiceSchermo(segreto: string, canale: Canale, finestra: number): string {
  const h = createHmac('sha256', segreto).update(`${canale}:${finestra}`).digest()
  if (canale === 'qr') return h.toString('base64url').slice(0, 16)
  // Troncamento dinamico di RFC 4226, poi 6 cifre con gli zeri davanti.
  const o = h[h.length - 1] & 0x0f
  const n =
    ((h[o] & 0x7f) << 24) | ((h[o + 1] & 0xff) << 16) | ((h[o + 2] & 0xff) << 8) | (h[o + 3] & 0xff)
  return String(n % 1_000_000).padStart(6, '0')
}

function ugualiATempoCostante(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  if (x.length !== y.length) return false
  return timingSafeEqual(x, y)
}

/**
 * Vale la finestra attuale e quella appena passata (chi inquadra quando lo schermo cambia non
 * resta fuori). Lunghezza diversa o tipo sbagliato = `false`, mai un'eccezione.
 */
export function codiceValido(
  segreto: string,
  canale: Canale,
  codice: string,
  secondi: number,
  adesso: Date,
): boolean {
  if (typeof codice !== 'string') return false
  const f = finestraDi(secondi, adesso)
  // Entrambi i confronti si fanno sempre: niente scorciatoia che dica quale finestra ha colpito.
  const attuale = ugualiATempoCostante(codice, codiceSchermo(segreto, canale, f))
  const precedente = ugualiATempoCostante(codice, codiceSchermo(segreto, canale, f - 1))
  return attuale || precedente
}
