'use client'

import { useRef, useState } from 'react'
import type { Esito } from './chiamate'

/**
 * Un invio alla volta: `inVolo` è un ref, così due tocchi nello stesso istante non passano entrambi.
 * Se il server rifiuta, il messaggio resta e `esegui` torna `false`: nessuno deve poter pensare che sia riuscito.
 * Se riesce, si chiede alla pagina di rileggere dal server (`dopo`) invece di indovinare come sarebbe cambiata.
 */
export function useAzione(dopo: () => void) {
  const ref = useRef(false)
  const [inVolo, setInVolo] = useState(false)
  const [errore, setErrore] = useState<string | null>(null)
  const [codice, setCodice] = useState<string | null>(null)

  const esegui = async (invio: () => Promise<Esito<unknown>>): Promise<boolean> => {
    if (ref.current) return false
    ref.current = true
    setInVolo(true)
    setErrore(null)
    setCodice(null)
    try {
      const r = await invio()
      if (!r.ok) {
        setErrore(r.testo)
        setCodice(r.codice ?? null)
        return false
      }
      dopo()
      return true
    } finally {
      ref.current = false
      setInVolo(false)
    }
  }
  return { esegui, inVolo, errore, codice, azzeraErrore: () => { setErrore(null); setCodice(null) } }
}
