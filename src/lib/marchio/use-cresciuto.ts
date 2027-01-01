import { useState } from 'react'

/**
 * Quante volte `n` è cresciuto rispetto a un valore GIÀ LETTO. `null` è «non lo so»: non conta e non
 * cancella l'ultimo valore noto, quindi la prima lettura (o una lettura fallita e poi riuscita con lo
 * stesso numero) non è una novità.
 */
export function useCresciuto(n: number | null): number {
  const [stato, setStato] = useState({ letto: n, volte: 0 })
  if (n !== null && n !== stato.letto) {
    const cresciuto = stato.letto !== null && n > stato.letto
    setStato({ letto: n, volte: stato.volte + (cresciuto ? 1 : 0) })
  }
  return stato.volte
}

/**
 * La stessa cosa per chi anima: `nuovo` resta vero finché l'animazione non è finita (`visto()`, su
 * `onAnimationEnd`), così un disegno che sparisce e ricompare con lo stesso numero non si rimuove da
 * solo. `volte` come `key` fa ripartire il gesto se il numero cresce di nuovo a metà.
 */
export function useNovita(n: number | null): { volte: number; nuovo: boolean; visto: () => void } {
  const volte = useCresciuto(n)
  const [viste, setViste] = useState(0)
  return { volte, nuovo: volte > viste, visto: () => setViste(volte) }
}
