'use client'

import { useRef, useState } from 'react'
import type { Esito } from './chiamate'

export type Fase = 'riposo' | 'invio' | 'rilettura'

/**
 * Un invio alla volta: `ref` è un ref, così due tocchi nello stesso istante non passano entrambi.
 *  · rifiutato: il messaggio resta e `esegui` torna `false`; se il rifiuto è un 409 (lo stato del server era cambiato) la
 *    riga si rilegge (`rileggi`), senza chiudere il pannello in cui si sta lavorando;
 *  · riuscito: `dopo` rilegge dal server, e finché non ha finito la fase è «rilettura»: chi disegna i pulsanti li toglie,
 *    così un secondo tocco non registra un'altra decisione.
 */
export function useAzione(dopo: () => void | Promise<void>, rileggi?: () => void | Promise<void>) {
  const ref = useRef(false)
  const [fase, setFase] = useState<Fase>('riposo')
  const [errore, setErrore] = useState<string | null>(null)
  const [codice, setCodice] = useState<string | null>(null)
  const [riuscita, setRiuscita] = useState(false)

  const esegui = async (invio: () => Promise<Esito<unknown>>): Promise<boolean> => {
    if (ref.current) return false
    ref.current = true
    setFase('invio')
    setErrore(null)
    setCodice(null)
    setRiuscita(false)
    try {
      const r = await invio()
      if (!r.ok) {
        setErrore(r.testo)
        setCodice(r.codice ?? null)
        // 409 = lo stato del server era cambiato; ASSENZA_ACCORCIATA_A_META (500) = la chiusura è rimasta a metà: si rilegge e si può riprovare.
        if ((r.stato === 409 || r.codice === 'ASSENZA_ACCORCIATA_A_META') && rileggi) {
          setFase('rilettura')
          await rileggi()
        }
        return false
      }
      setFase('rilettura')
      await dopo()
      setRiuscita(true)
      return true
    } finally {
      ref.current = false
      setFase('riposo')
    }
  }
  return {
    esegui,
    fase,
    inVolo: fase !== 'riposo',
    errore,
    codice,
    /** L'ultimo invio è riuscito (si azzera al successivo): serve al messaggio «Salvato». */
    riuscita,
    azzeraErrore: () => {
      setRiuscita(false)
      setErrore(null)
      setCodice(null)
    },
  }
}
