'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { chiama, type Esito } from './chiamate'

/**
 * Legge un indirizzo e restituisce l'esito SOLO se è la risposta a quell'indirizzo: cambiando data o sede mentre una
 * richiesta è in viaggio, la risposta vecchia arriva, non combacia con la chiave e non si vede (né si scrive).
 * Dopo `ricarica()` i dati già mostrati restano fino all'arrivo dei nuovi: la riga non lampeggia. `ricarica()` torna una
 * promessa che si compie quando la nuova lettura è arrivata (serve a chi deve tenere i pulsanti spenti fino ad allora).
 * `giroEsterno` permette a chi sta sopra (rilettura di sfondo, notifica) di chiedere una nuova lettura.
 */
export function useLettura<T>(indirizzo: string | null, giroEsterno = 0): { esito: Esito<T> | null; ricarica: () => Promise<void> } {
  const t = useTranslations('timbrature')
  const [giro, setGiro] = useState(0)
  const [stato, setStato] = useState<{ chiave: string; esito: Esito<T> } | null>(null)
  const attese = useRef<Array<() => void>>([])
  const fallback = t('adminErroreLettura')
  const senzaRete = t('adminSenzaRete')

  useEffect(() => {
    const compi = () => {
      const da = attese.current
      attese.current = []
      da.forEach((f) => f())
    }
    if (!indirizzo) {
      compi()
      return
    }
    let vivo = true
    void chiama<T>(indirizzo, { fallback, senzaRete }).then((esito) => {
      // Una lettura vecchia (l'indirizzo o il giro sono cambiati nel frattempo) non chiude la ricarica() nuova.
      if (!vivo) return
      setStato({ chiave: indirizzo, esito })
      compi()
    })
    return () => {
      vivo = false
    }
  }, [indirizzo, giro, giroEsterno, fallback, senzaRete])

  const ricarica = useCallback(
    () =>
      new Promise<void>((ok) => {
        attese.current.push(ok)
        setGiro((n) => n + 1)
      }),
    [],
  )
  return { esito: indirizzo && stato && stato.chiave === indirizzo ? stato.esito : null, ricarica }
}
