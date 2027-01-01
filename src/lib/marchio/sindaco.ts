import { gobba, liscio, molla } from './movimento'

/**
 * IL SINDACO: i pixel di `sindaco_3d.png`, tagliati in quattro pezzi che si muovono sui loro perni.
 *
 * Decisioni del titolare (01/01/2027): non si ridisegna e non si rifà in 3D, e il cappello NON SI
 * ALZA MAI — per questo testa e cappello sono un pezzo solo. Lock:
 * `__tests__/lib/marchio/sindaco-fedele.test.ts` e `movimento.test.ts`.
 */

/** Larghezza e altezza della tela su cui sono misurati pezzi e perni. */
export const TELA = [1725, 2156] as const

export type Pezzo = 'mano' | 'braccio' | 'corpo' | 'testa'

/** x, y, larghezza, altezza sulla tela. */
export const PEZZI: Record<Pezzo, readonly [number, number, number, number]> = {
  mano: [1185, 543.17, 246.67, 358.22],
  braccio: [1043.33, 783.09, 345, 428.2],
  corpo: [355, 773.09, 1083.33, 1086.33],
  testa: [341.67, 219.93, 800, 918.05],
}

/**
 * Dove sta ciascun pezzo dentro `public/marchio/sindaco.webp`, in pixel del file: x, y, larghezza,
 * altezza. Un file solo e non quattro: arrivano tutti insieme, mai un corpo senza testa.
 */
export const FOGLIO: { misura: [number, number]; pezzi: Record<Pezzo, readonly [number, number, number, number]> } = {
  misura: [1353, 652],
  pezzi: {
    mano: [1146, 265, 148, 215],
    braccio: [1146, 0, 207, 257],
    corpo: [0, 0, 650, 652],
    testa: [658, 0, 480, 551],
  },
}

/** Il punto attorno a cui gira ciascun pezzo. `piede` è quello di tutta la figura. */
export const PERNI = {
  mano: [1300, 850],
  braccio: [1120, 1130],
  testa: [830, 1130],
  piede: [880, 1850],
} as const

export interface Posa {
  /** Braccio e mano: da -1 a 1. */
  saluto: number
  /** Inclinazione della testa, in gradi. */
  testa: number
  /** Da -1 a 1. */
  respiro: number
  /** 0 = tutto nascosto sotto il bordo, 1 = al suo posto. */
  sale: number
  /** Spostamento laterale, in larghezze della figura. */
  x: number
  /** Altezza da terra, in larghezze della figura. */
  salto: number
  /** Inclinazione di tutta la figura, in gradi. */
  piega: number
}

const FERMO: Posa = { saluto: 0, testa: 0, respiro: 0, sale: 1, x: 0, salto: 0, piega: 0 }

/** La mano che va e viene fra `a` e `b`, a `v` colpi al secondo, con inizio e fine morbidi. */
const mano = (a: number, b: number, t: number, v = 1.75) =>
  Math.sin((t - a) * Math.PI * 2 * v) * liscio(a, a + 0.2, t) * (1 - liscio(b - 0.25, b, t))

/** Nelle aperture la scritta lo copre già dalla vita: basta metà corsa per nasconderlo. */
const daDietroLaScritta = (su: number) => 1 - 0.546 * (1 - su)

const PASSO = (Math.PI * 2) / 0.62

export type Gesto = 'saluto' | 'accesso' | 'festa' | 'marcia' | 'affaccio' | 'apertura' | 'apertura-veloce'

interface Scena {
  durata: number
  ciclo: boolean
  /** Il secondo da mostrare fermo a chi ha chiesto meno movimento. */
  ferma: number
  posa: (t: number) => Posa
}

export const GESTI: Record<Gesto, Scena> = {
  /** Home: respira, saluta, si guarda attorno. È l'unico che ricomincia. */
  saluto: {
    durata: 6,
    ciclo: true,
    ferma: 0,
    posa: (t) => ({
      ...FERMO,
      saluto: mano(0.5, 1.9, t),
      testa: 2.2 * gobba(2.6, 4.4, t) - 1.6 * gobba(4.6, 5.8, t),
      respiro: Math.sin(t * Math.PI),
    }),
  },
  /**
   * Accesso: saluta due volte e resta lì. L'entrata da dietro la scheda la fa il foglio di stile
   * della pagina: qui aspetterebbe il programma, e con rete lenta il Sindaco arrivava 2 secondi dopo.
   */
  accesso: {
    durata: 6,
    ciclo: false,
    ferma: 6,
    posa: (t) => ({
      ...FERMO,
      saluto: mano(1, 2.3, t) + 0.6 * mano(4, 4.9, t),
      testa: -3 * gobba(2.6, 3.8, t),
      respiro: Math.sin(t * 2.6) * (1 - liscio(5, 6, t)),
    }),
  },
  /** Festa: dura quanto l'avviso di conferma (1,6 s). */
  festa: {
    durata: 1.6,
    ciclo: false,
    ferma: 1.6,
    posa: (t) => ({ ...FERMO, sale: molla(0.02, 0.5, t), saluto: mano(0.3, 1.55, t, 2.4), testa: -2 * gobba(0.3, 1.55, t) }),
  },
  /** Domanda inviata: arriva a passo di marcia da sinistra, si ferma e saluta. */
  marcia: {
    durata: 3.6,
    ciclo: false,
    ferma: 3.6,
    posa: (t) => {
      const cammina = 1 - liscio(1.5, 1.75, t)
      const mezzoPasso = Math.sin((t * PASSO) / 2) * cammina
      return {
        ...FERMO,
        x: -1.68 * (1 - liscio(-0.35, 1.7, t)),
        salto: 0.08 * Math.abs(mezzoPasso),
        piega: 2.4 * mezzoPasso,
        testa: 1.6 * Math.sin(t * PASSO) * cammina,
        saluto: mano(2, 3.5, t),
      }
    },
  },
  /** Elenco vuoto: si affaccia, guarda a destra e a sinistra, resta. */
  affaccio: {
    durata: 3.7,
    ciclo: false,
    ferma: 3.7,
    posa: (t) => ({
      ...FERMO,
      sale: molla(0.3, 0.9, t),
      testa: -4 * gobba(1.3, 2.5, t) + 3.5 * gobba(2.5, 3.7, t),
      respiro: Math.sin(t * 3) * (1 - liscio(2.9, 3.7, t)),
    }),
  },
  /** Le due aperture: sale da dietro la scritta e saluta. */
  apertura: {
    durata: 2.6,
    ciclo: false,
    ferma: 2.6,
    posa: (t) => ({ ...FERMO, sale: daDietroLaScritta(molla(0.5, 0.75, t)), saluto: mano(0.95, 2.2, t) }),
  },
  'apertura-veloce': {
    durata: 1.2,
    ciclo: false,
    ferma: 1.2,
    posa: (t) => ({ ...FERMO, sale: daDietroLaScritta(molla(0.05, 0.5, t)), saluto: mano(0.4, 1.05, t, 2) }),
  },
}

const gradi = (n: number) => `rotate(${n.toFixed(3)}deg)`
const pct = (n: number) => `${(n * 100).toFixed(3)}%`

/** Dalla posa alle trasformazioni CSS, una per livello. */
export function trasformazioni(p: Posa) {
  return {
    braccio: gradi(8 * p.saluto + 2 * p.saluto * p.saluto),
    mano: gradi(9 * p.saluto),
    testa: gradi(1.5 * p.saluto + p.testa),
    corpo: `scale(${(1 - 0.004 * p.respiro).toFixed(5)},${(1 + 0.008 * p.respiro).toFixed(5)})`,
    // Le percentuali di `translate` si misurano sul riquadro della figura: l'altezza è 1,25 volte la larghezza.
    figura: `translate(${pct(p.x)},${pct(1 - p.sale - (p.salto * TELA[0]) / TELA[1])}) ${gradi(p.piega)}`,
  }
}
