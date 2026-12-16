/**
 * Le voci del testo dell'informativa sulle timbrature, nell'ordine in cui si leggono (chiavi di `timbrature.json`).
 * Stanno qui, e non in `informativa.ts`, perché le usa anche il client. Il test `timbrature-informativa-impronta`
 * lega questo testo a `VERSIONE_INFORMATIVA`: cambiare una parola senza alzare la versione fa rosso.
 */
export const VOCI_INFORMATIVA = [
  'Cosa',
  'Perche',
  'Chi',
  'Quanto',
  'NonRegistra',
  'Facoltativo',
  'Correggere',
  'Avviso',
  'Traccia',
] as const
