import { logEvento } from '@/lib/logging/logger'

/**
 * IL PASSO FRA DUE EMAIL — uno solo, e per una ragione che è cambiata.
 *
 * ─── PERCHÉ NON SONO PIÙ 550 ms ─────────────────────────────────────────────
 * Fino al 2026-08-20 la pausa era 550 ms in tre file e 500 nel digest, con lo
 * stesso commento copiato quattro volte: «~2 al secondo, che è il limite del
 * provider». Era vero sul piano Resend **Free**: 100 email al giorno e ~2
 * richieste al secondo.
 *
 * Dal 2026-08-20 il piano è **Pro**: nessun tetto giornaliero, 50.000 email al
 * mese, e un limite di RITMO — **10 richieste al secondo per team** (verificato
 * sulla documentazione Resend il 2026-08-20; alzabile su richiesta).
 *
 * 150 ms sono ~6,7 al secondo: due terzi di quel che si può. Il terzo che resta
 * non è prudenza generica, è **per chi non fa parte di questo giro**. Il limite è
 * PER TEAM: una candidatura che arriva mentre l'import sta spedendo, un codice
 * OTP, il digest del 1° settembre attingono alla stessa cordata. Un 429 preso da
 * noi lo paga qualcun altro — e in `copia-alla-sede.ts` un 429 significa la
 * copia di una candidatura che nessuna sede vedrà mai.
 *
 * ─── ⚠️ NON È IL COLLO DI BOTTIGLIA, E CREDERLO PORTA FUORI STRADA ──────────
 * Misurato in produzione il 2026-08-20 sull'inoltro arretrato delle candidature,
 * che spedisce **senza nessuna pausa**: 50 email in 57,2 secondi, cioè **1.167 ms
 * per email**. La chiamata a Resend, da sola, ne pesa ~356. Gli altri ~800 sono
 * le chiamate al database che stanno attorno a ogni invio.
 *
 * Quindi: stringere questa pausa non fa uscire quasi niente in più, e allargarla
 * non è ciò che rallenta. Chi vuole un giro più veloce guardi il numero di
 * chiamate per destinatario, non questo numero.
 *
 * ─── DAL 2026-12-29 IL PIANO PUÒ TORNARE GRATUITO ───────────────────────────
 * Lo dice `EMAIL_TETTO_MASSA_GIORNO`, qui sotto. Assente: piano Pro, tutto come sopra. Presente:
 * piano gratuito, 100 email al giorno in tutto; la pausa torna a 550 ms e chi spedisce in massa
 * si ferma al tetto. Prima dell'import delle iscrizioni si riattiva Pro e si toglie la variabile.
 */
export const PAUSA_FRA_EMAIL_MS = 150

/** Il passo col tetto attivo: il piano gratuito regge ~2 richieste al secondo. */
export const PAUSA_FRA_EMAIL_TETTO_MS = 550

/**
 * IL TETTO DELLE EMAIL IN MASSA — `EMAIL_TETTO_MASSA_GIORNO` (2026-12-29).
 *
 * Il piano gratuito di Resend dà 100 email al giorno in tutto, e codici OTP e password ci
 * devono stare: chi spedisce in massa si ferma al numero scritto qui e riprende al giro
 * dopo. Senza la variabile non cambia niente; per tornare a Pro basta toglierla.
 */
const VARIABILE_TETTO = 'EMAIL_TETTO_MASSA_GIORNO'
const TETTO_MASSIMO = 100

/** Lettura muta: la usa anche la pausa, che non deve scrivere una riga a ogni email. */
function leggiTetto(): { tetto: number | null; valido: boolean } {
  const grezzo = (process.env[VARIABILE_TETTO] ?? '').trim()
  if (grezzo === '') return { tetto: null, valido: true }
  const n = /^\d+$/.test(grezzo) ? Number(grezzo) : Number.NaN
  if (n >= 1 && n <= TETTO_MASSIMO) return { tetto: n, valido: true }
  return { tetto: null, valido: false }
}

/**
 * Il tetto da rispettare, o `null` se non ce n'è. Un valore che non è un intero da 1 a 100
 * vale come assente, ma è un incidente di configurazione: riga `error`. Chi spedisce in
 * massa lo chiede UNA volta per giro.
 */
export function tettoMassaEmail(): number | null {
  const { tetto, valido } = leggiTetto()
  if (!valido) {
    logEvento('config', 'error', {
      operazione: 'email-tetto-massa',
      esito: 'tetto-email-non-valido',
      msg: `${VARIABILE_TETTO} non è un intero da 1 a ${TETTO_MASSIMO}: invii in massa SENZA tetto`,
    })
  }
  return tetto
}

/**
 * La pausa, come funzione.
 *
 * Esiste perché i test possano contarla e sostituirla senza aspettare davvero, e
 * perché il ritmo resti UNO: un `setTimeout` scritto a mano accanto a un invio è
 * il modo in cui le quattro copie di prima sono nate.
 */
export async function pausaFraEmail(): Promise<void> {
  const ms = leggiTetto().tetto === null ? PAUSA_FRA_EMAIL_MS : PAUSA_FRA_EMAIL_TETTO_MS
  await new Promise((r) => setTimeout(r, ms))
}
