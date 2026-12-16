import { APP_TIMEZONE } from '@/i18n/config'

/** Le 20 (incluse) e le 6 (escluse) di Roma: lo schermo non serve a nessuno e chiede il codice solo ogni 5 minuti. */
const INIZIO_NOTTE = 20
const FINE_NOTTE = 6

const formato = new Intl.DateTimeFormat('it-IT', {
  timeZone: APP_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Ora e minuti di Roma di un istante (mai `getHours`, che userebbe il fuso del computer). */
export function oraDiRoma(istante: Date): { ora: number; minuti: number; testo: string } {
  const parti = formato.formatToParts(istante)
  const ora = Number(parti.find((x) => x.type === 'hour')?.value ?? '0')
  const minuti = Number(parti.find((x) => x.type === 'minute')?.value ?? '0')
  return { ora, minuti, testo: `${String(ora).padStart(2, '0')}:${String(minuti).padStart(2, '0')}` }
}

export function fuoriOrario(istante: Date): boolean {
  const { ora } = oraDiRoma(istante)
  return ora >= INIZIO_NOTTE || ora < FINE_NOTTE
}
