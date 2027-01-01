'use client'

import { useEffect, useState } from 'react'
import css from './use-entrata.module.css'

/**
 * L'ELENCO CHE ENTRA: la classe da mettere sul contenitore delle righe.
 *
 * C'è dal primo disegno in cui i dati sono pronti e sparisce dopo 1 s. Poi non torna più: un filtro, un
 * aggiornamento automatico o una riga nuova non fanno ballare l'elenco. `pronto` deve voler dire «il primo
 * caricamento è finito», non «c'è almeno una riga».
 */
export function useEntrata(pronto: boolean): string {
  const [partita, setPartita] = useState(pronto)
  const [finita, setFinita] = useState(false)
  // Nel disegno e non in un effetto: in un effetto le righe si vedrebbero ferme prima di muoversi.
  if (pronto && !partita) setPartita(true)

  useEffect(() => {
    if (!partita) return
    const t = setTimeout(() => setFinita(true), 1000)
    return () => clearTimeout(t)
  }, [partita])

  return (partita || pronto) && !finita ? css.entra : ''
}
