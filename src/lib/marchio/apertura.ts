import { oggiRoma } from '@/lib/mensa/cutoff'
import { isNativeApp } from '@/lib/push/native-register'

/**
 * QUANDO VA IN SCENA L'APERTURA: solo nell'app installata, una volta per avvio. Completa la prima
 * volta del giorno, veloce le altre.
 *
 * `sessionStorage` muore con il processo dell'app: se c'è, questa pagina è una ricarica e non un
 * avvio. `localStorage` tiene solo una data, niente di personale.
 */
export type TipoApertura = 'completa' | 'veloce' | null

const VISTA = 'kv:apertura-vista'
const GIORNO = 'kv:apertura-giorno'
const ACCORCIA = 'kv:apertura:accorcia'

export function decidiApertura({ nativa, giaVista, ultimoGiorno, oggi }: {
  nativa: boolean
  giaVista: boolean
  ultimoGiorno: string | null
  oggi: string
}): TipoApertura {
  if (!nativa || giaVista) return null
  return ultimoGiorno === oggi ? 'veloce' : 'completa'
}

/** `?apertura=completa|veloce` per provarla dal browser: solo sulle anteprime e in locale. */
function forzata(): TipoApertura {
  const { hostname, search } = window.location
  if (hostname !== 'localhost' && !hostname.endsWith('.vercel.app')) return null
  const voluta = new URLSearchParams(search).get('apertura')
  return voluta === 'completa' || voluta === 'veloce' ? voluta : null
}

function calcola(): TipoApertura {
  const voluta = forzata()
  if (voluta) return voluta
  if (!isNativeApp()) return null
  const oggi = oggiRoma()
  let giaVista: boolean
  try {
    giaVista = sessionStorage.getItem(VISTA) !== null
  } catch {
    // Memoria negata dal sistema: non si saprebbe di averla già mostrata e si ripeterebbe a ogni
    // pagina. È una scelta, non un guasto: niente log.
    return null
  }
  let ultimoGiorno: string | null
  try {
    ultimoGiorno = localStorage.getItem(GIORNO)
  } catch {
    // Nel dubbio la più corta.
    ultimoGiorno = oggi
  }
  return decidiApertura({ nativa: true, giaVista, ultimoGiorno, oggi })
}

// La decisione si prende una volta per pagina: React la rilegge a ogni disegno, e deve trovare
// sempre la stessa risposta anche dopo `segnaApertura`.
let decisa: TipoApertura | undefined
const ascoltatori = new Set<() => void>()

export function leggiApertura(): TipoApertura {
  if (decisa === undefined) decisa = calcola()
  return decisa
}

export function ascoltaApertura(avvisa: () => void): () => void {
  ascoltatori.add(avvisa)
  return () => { ascoltatori.delete(avvisa) }
}

/** È andata in scena: da qui in poi, per questo avvio, basta. */
export function segnaApertura(): void {
  try {
    sessionStorage.setItem(VISTA, '1')
    localStorage.setItem(GIORNO, oggiRoma())
  } catch {
    // Memoria negata: la prossima sarà di nuovo «veloce» (vedi `calcola`). Niente da riparare.
  }
}

export function chiudiApertura(): void {
  decisa = null
  ascoltatori.forEach((avvisa) => avvisa())
}

/** Chi ha toccato una notifica vuole arrivare: la completa diventa veloce. */
export function accorciaApertura(): void {
  window.dispatchEvent(new Event(ACCORCIA))
}

export function quandoSiAccorcia(fai: () => void): () => void {
  window.addEventListener(ACCORCIA, fai)
  return () => window.removeEventListener(ACCORCIA, fai)
}
