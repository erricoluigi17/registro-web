import { z } from 'zod'

/** Pezzi di schema `zod` comuni alle route delle timbrature: date vere, ore 'HH:MM' a minuti interi, uuid. */

export const dataZ = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const [a, m, g] = v.split('-').map(Number)
    const d = new Date(Date.UTC(a, m - 1, g))
    return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === g
  }, 'Data non valida')

/** 'HH:MM', minuti interi, meno di 24:00. */
export const oraZ = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export const uuidZ = z.string().uuid()
export const sedeZ = z.string().nullish()
export const meseZ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const MOTIVI_MANUALE = [
  'dimenticata',
  'telefono_non_disponibile',
  'senza_rete',
  'schermo_spento',
  'errore_di_timbratura',
] as const

export function sommaGiorni(giorno: string, n: number): string {
  const [a, m, g] = giorno.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, g + n)).toISOString().slice(0, 10)
}
