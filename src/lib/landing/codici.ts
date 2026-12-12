/**
 * PAGINA DELLE VISITE · i codici dell'annuncio che il server salva con la richiesta.
 *
 * Si leggono SOLO quando la famiglia ha risposto «Accetto» alla domanda sui cookie del modulo: lo decide la porta
 * (`/api/public/visita`), non questa funzione. Servono alla visita fissata (piano del 10/12/2026): `fbp`/`fbc` per
 * agganciarla all'annuncio di Meta, l'id anonimo di Analytics e la sessione per Google, i clic di Google (`gclid`,
 * `gbraid`, `wbraid`) per la seconda strada, il caricamento in Google Ads.
 *
 * Ogni valore deve avere la forma nota, altrimenti si scarta: finisce nel CRM e poi a Meta e a Google, e da un
 * cookie del browser può arrivare qualsiasi cosa.
 */
import { cookieDi } from './meta'

export interface CodiciAnnuncio {
  fbp?: string
  fbc?: string
  /** L'id anonimo di Analytics: le ultime due parti di `_ga` (`1234567890.1700000000`). */
  ga?: string
  /** L'inizio della sessione di Analytics, in secondi, dal cookie `_ga_<id>` della proprietà. */
  ga_sessione?: string
  gclid?: string
  gbraid?: string
  wbraid?: string
}

const FBP = /^fb\.\d\.\d{10,13}\.\d{1,20}$/
const FBC = /^fb\.\d\.\d{10,13}\.[\w-]{1,500}$/
const GA = /^GA\d\.\d\.(\d{1,12}\.\d{1,12})$/
const SESSIONE_VECCHIA = /^GS1\.\d\.(\d{10})\./
const SESSIONE_NUOVA = /^GS2\.\d\.s(\d{10})(?:\$|$)/
const CLIC = /^[\w-]{10,200}$/
const FBCLID = /^[\w-]{1,500}$/

const se = (v: string | null | undefined, forma: RegExp): string | undefined => (v && forma.test(v) ? v : undefined)

/** Il cookie letto senza lanciare: un `%` rotto in un cookie non deve far cadere la richiesta. */
function cookie(request: Request, nome: string): string | null {
  try {
    return cookieDi(request, nome)
  } catch {
    return null
  }
}

export function codiciAnnuncio(
  request: Request,
  d: { fbclid?: string; gclid?: string; gbraid?: string; wbraid?: string },
  ora: Date,
  googleId: string,
): CodiciAnnuncio {
  const fbclid = se(d.fbclid, FBCLID)
  const ga = GA.exec(cookie(request, '_ga') ?? '')?.[1]
  const grezzaSessione = cookie(request, `_ga_${googleId.replace(/^G-/, '')}`) ?? ''
  const sessione = (SESSIONE_NUOVA.exec(grezzaSessione) ?? SESSIONE_VECCHIA.exec(grezzaSessione))?.[1]
  const codici: CodiciAnnuncio = {
    fbp: se(cookie(request, '_fbp'), FBP),
    fbc: se(cookie(request, '_fbc'), FBC) ?? (fbclid ? `fb.1.${ora.getTime()}.${fbclid}` : undefined),
    ga,
    ga_sessione: sessione,
    gclid: se(d.gclid, CLIC),
    gbraid: se(d.gbraid, CLIC),
    wbraid: se(d.wbraid, CLIC),
  }
  return Object.fromEntries(Object.entries(codici).filter(([, v]) => v !== undefined)) as CodiciAnnuncio
}
