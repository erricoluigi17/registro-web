'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * Un `setTimeout` che non sopravvive alla schermata: ritorna una funzione
 * `(azione, ms)` e allo smontaggio annulla i timer ancora in corso.
 *
 * Serve per gli avvisi a scomparsa («Copiato», «Salvato»): se la persona chiude
 * prima, non c'è più niente da aggiornare. Chiamata DOPO la chiusura (una risposta
 * arrivata tardi) non accende niente.
 *
 * NON va usata per un'azione che deve succedere comunque (navigare, liberare
 * memoria, salvare). La funzione è stabile: può stare fra le dipendenze.
 */
export function useTimerSmontaggio(): (azione: () => void, ms: number) => void {
  const montata = useRef(false);
  const inCorso = useRef<Set<ReturnType<typeof setTimeout>> | null>(null);

  useEffect(() => {
    const timer = new Set<ReturnType<typeof setTimeout>>();
    inCorso.current = timer;
    montata.current = true;
    return () => {
      montata.current = false;
      timer.forEach((id) => clearTimeout(id));
      timer.clear();
    };
  }, []);

  return useCallback((azione: () => void, ms: number) => {
    const timer = inCorso.current;
    if (!montata.current || !timer) return;
    const id = setTimeout(() => {
      timer.delete(id);
      azione();
    }, ms);
    timer.add(id);
  }, []);
}
