import { dataCivile, formattaIstante } from '@/i18n/config'

/** Aritmetica sui giorni civili `YYYY-MM-DD` (senza ore: nessun fuso, nessun passaggio all'ora legale da gestire). */
export function sommaGiorniCivili(giorno: string, n: number): string {
  const [a, m, g] = giorno.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, g + n)).toISOString().slice(0, 10)
}

export function meseDi(giorno: string): string {
  return giorno.slice(0, 7)
}

/** Mese precedente o successivo a `YYYY-MM`. */
export function sommaMesi(mese: string, n: number): string {
  const [a, m] = mese.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7)
}

/** Il giorno di oggi a Roma. Si rilegge a ogni uso: una pagina rimasta aperta la notte non resta a ieri. */
export function oggiRoma(): string {
  return dataCivile()
}

/** `2026-02-30` non è una data: torna `null`, e chi chiama ripiega su oggi. */
export function giornoValido(s: string | null | undefined): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const [a, m, g] = s.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 1, g))
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === g ? s : null
}

/** «3 dicembre 2026»: le date si leggono nella lingua della pagina, mai come `2026-12-03`. */
export function dataLunga(giorno: string, locale: string): string {
  return formattaIstante(`${giorno}T12:00:00Z`, locale, { day: 'numeric', month: 'long', year: 'numeric' }) || giorno
}

/** «gio 3 dic» per gli elenchi. */
export function dataCorta(giorno: string, locale: string): string {
  return formattaIstante(`${giorno}T12:00:00Z`, locale, { weekday: 'short', day: 'numeric', month: 'short' }) || giorno
}

/** Il giorno civile (Roma) di un istante. */
export function giornoDi(istante: string): string {
  return dataCivile(new Date(istante))
}
