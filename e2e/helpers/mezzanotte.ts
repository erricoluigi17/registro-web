/**
 * Quanto aspettare, in millisecondi, perché un giro di prova non attraversi la mezzanotte di Roma.
 * Funzione PURA: riceve l'ora di Roma (minuti dalla mezzanotte e secondi) e non guarda l'orologio.
 *
 * Si aspetta solo se si è dentro la finestra [23:53, 00:02): da 7 minuti prima della mezzanotte (il giro dura al più
 * pochi minuti) fino a 2 minuti dopo (l'entrata alle 00:00 sarebbe «puntuale», e con la tolleranza di 1 minuto
 * serve almeno 00:02). Si arriva alle 00:02:00 più 10 secondi di margine. Fuori dalla finestra: 0.
 */
export const MARGINE_MEZZANOTTE_MS = 10_000

export function attesaMezzanotteMs(minuti: number, secondi: number): number {
  const adessoSec = minuti * 60 + secondi
  const FINESTRA_SERA = 23 * 3600 + 53 * 60 // 23:53:00
  const ALLE_DUE = 2 * 60 // 00:02:00
  if (adessoSec >= FINESTRA_SERA) return (24 * 3600 + ALLE_DUE - adessoSec) * 1000 + MARGINE_MEZZANOTTE_MS
  if (adessoSec < ALLE_DUE) return (ALLE_DUE - adessoSec) * 1000 + MARGINE_MEZZANOTTE_MS
  return 0
}
