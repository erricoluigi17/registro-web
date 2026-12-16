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
