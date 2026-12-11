/**
 * L'ORARIO DI UNA PUBBLICAZIONE PROGRAMMATA — libreria PURA.
 *
 * Nessun import di moduli server: la usano anche i moduli del client (la scelta dell'orario nel modulo di
 * caricamento). Le cifre che la persona legge sull'orologio sono di Roma (`YYYY-MM-DDTHH:MM`, `zDataOraLocale`);
 * la conversione in istante sta in `istanteDaLocale`, l'unico posto dove vive la matematica dell'offset di Roma.
 */
import { dataCivile } from '@/i18n/config'
import { istanteCivile, istanteDaLocale, oraCivile } from '@/lib/format/confini-giorno'

/** Quanto lontano si può programmare. Oltre, è quasi certamente un anno sbagliato. */
export const GIORNI_MASSIMI_PROGRAMMAZIONE = 60

export type RifiutoOrario = 'FORMATO' | 'TROPPO_LONTANO' | 'NEL_PASSATO'

const MS_GIORNO = 86_400_000

/**
 * Le cifre di Roma → l'istante ISO UTC, con i limiti della programmazione.
 *
 * `ammettiPassato`: la POST lo accende (`true`) perché un orario che a metà del caricamento è già passato NON è un
 * rifiuto — il contenuto nasce programmato ed esce al giro successivo. Il modulo lo spegne (`false`) per dire
 * alla persona che ha scelto un orario che non ha senso.
 */
export function istanteProgrammato(
  cifreRoma: string,
  opzioni: { ammettiPassato: boolean; adesso?: Date },
): { ok: true; istante: string } | { ok: false; motivo: RifiutoOrario } {
  const istante = istanteDaLocale(cifreRoma)
  if (istante === null) return { ok: false, motivo: 'FORMATO' }
  const adesso = (opzioni.adesso ?? new Date()).getTime()
  const quando = Date.parse(istante)
  if (quando > adesso + GIORNI_MASSIMI_PROGRAMMAZIONE * MS_GIORNO) return { ok: false, motivo: 'TROPPO_LONTANO' }
  if (!opzioni.ammettiPassato && quando < adesso) return { ok: false, motivo: 'NEL_PASSATO' }
  return { ok: true, istante }
}

/**
 * L'istante → le cifre di Roma `YYYY-MM-DDTHH:MM` (il `value` di un `<input type="datetime-local">`).
 * `''` se l'istante non è leggibile: qui si riempie un campo, e un campo vuoto si vede.
 */
export function cifreRomaDaIstante(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${dataCivile(d)}T${oraCivile(iso)}`
}

/** L'orario che il modulo propone: oggi alle 16:00 di Roma se a Roma è prima delle 15:00, altrimenti domani alle 16:00. */
export function orarioProposto(adesso: Date = new Date()): string {
  const oggi = dataCivile(adesso)
  const primaDelleQuindici = Number(oraCivile(adesso.toISOString()).slice(0, 2)) < 15
  const giorno = primaDelleQuindici
    ? oggi
    : new Date(Date.parse(`${oggi}T00:00:00Z`) + MS_GIORNO).toISOString().slice(0, 10)
  // `istanteCivile` è null solo per una data inesistente: qui il giorno viene da un calendario vero.
  return istanteCivile(giorno, '16:00:00.000') as string
}
