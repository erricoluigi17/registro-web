'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { chiama, type Esito } from './chiamate'

/**
 * Legge un indirizzo e restituisce l'esito SOLO se è la risposta a quell'indirizzo: cambiando data o sede mentre una
 * richiesta è in viaggio, la risposta vecchia arriva, non combacia con la chiave e non si vede (né si scrive).
 * Dopo `ricarica()` i dati già mostrati restano fino all'arrivo dei nuovi: la riga non lampeggia.
 */
export function useLettura<T>(indirizzo: string | null): { esito: Esito<T> | null; ricarica: () => void } {
  const t = useTranslations('timbrature')
  const [giro, setGiro] = useState(0)
  const [stato, setStato] = useState<{ chiave: string; esito: Esito<T> } | null>(null)
  const fallback = t('adminErroreLettura')
  const senzaRete = t('adminSenzaRete')

  useEffect(() => {
    if (!indirizzo) return
    let vivo = true
    void chiama<T>(indirizzo, { fallback, senzaRete }).then((esito) => {
      if (vivo) setStato({ chiave: indirizzo, esito })
    })
    return () => {
      vivo = false
    }
  }, [indirizzo, giro, fallback, senzaRete])

  const ricarica = useCallback(() => setGiro((n) => n + 1), [])
  return { esito: indirizzo && stato && stato.chiave === indirizzo ? stato.esito : null, ricarica }
}
