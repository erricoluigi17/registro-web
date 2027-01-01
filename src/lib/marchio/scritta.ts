/**
 * LE SCENE DELLA SCRITTA: per ogni lettera la posa al secondo `t`. Forme e tempi sono quelli del
 * catalogo approvato (scene `conferma`, `cerca`, `errore`, `persa`); qui ogni scena va UNA volta e si
 * ferma in una posa leggibile, perciò i tratti di ritorno del catalogo (che là girava in ciclo) non ci
 * sono.
 *
 * Gli spostamenti in percentuale sono del riquadro intero della scritta: ogni lettera è uno strato
 * grande quanto lei.
 */
import { LETTERE, RIQUADRO } from './logo'
import { gobba, liscio, type Posato } from './movimento'

export type Scena = 'fatto' | 'cerca' | 'inciampo' | 'persa'

export interface Copione {
  /** Secondi: l'istante in cui la scena si ferma. */
  durata: number
  /** `i` è l'indice in `LETTERE`: 0 è il ®, poi K i d v i l l e. */
  lettere: (i: number, t: number) => Posato
  /** La spunta di «Fatto» o il puntino che cerca. */
  extra?: (t: number) => Posato
  /** Il punto attorno a cui una lettera ruota o cresce, nelle coordinate del riquadro. */
  perni?: Partial<Record<number, readonly [number, number]>>
}

/** La prima «i» in due pezzi del suo stesso disegno: il puntino va in giro da solo. */
export const [GAMBO_I, PUNTINO_I] = LETTERE[2].match(/M[^M]*/g) as [string, string]

/** La spunta di Kidville, al posto della «v». */
export const SPUNTA_V = 'M334 306L352 336L402 262'

const FERMA: Posato = { transform: 'none', opacity: 1 }
const pc = (n: number) => `${n.toFixed(3)}%`
const gradi = (n: number) => `${n.toFixed(2)}deg`
const mosso = (transform: string, opacity = 1): Posato => ({ transform, opacity })
const mix = (a: number, b: number, x: number) => a + (b - a) * x
const entro01 = (x: number) => Math.min(1, Math.max(0, x))

// ── «Fatto»: la «v» diventa spunta, le altre lettere si scostano e si schiariscono
const aperta = (t: number) => liscio(0.3, 0.55, t)
const cambio = (t: number) => liscio(0.35, 0.47, t)

// ── «Cerca cerca»: il puntino salta di lettera in lettera e torna a casa
const TAPPE = [254, 300, 350, 410, 467, 505, 545, 600]
const SALTI = TAPPE.length - 1

function puntino(t: number): [number, number] {
  if (t >= 2.5) {
    const w = entro01((t - 2.5) / 0.7)
    return [mix(TAPPE[SALTI], TAPPE[0], w) - TAPPE[0], -14 * (1 - w) - 240 * w * (1 - w)]
  }
  const u = entro01((t - 0.5) / 1.75) * SALTI
  const k = Math.min(SALTI - 1, Math.floor(u))
  const r = u - k
  const salto = u >= SALTI ? 0 : -30 * 4 * r * (1 - r)
  return [mix(TAPPE[k], TAPPE[k + 1], r) - TAPPE[0], salto - 14 * liscio(0.4, 0.6, t)]
}

export const SCENE: Record<Scena, Copione> = {
  fatto: {
    durata: 1.3,
    perni: { 4: [360, 310] },
    lettere: (i, t) => {
      const k = aperta(t)
      if (i === 4) return mosso(`scale(${(1 + 0.25 * k).toFixed(4)})`, 1 - cambio(t))
      const verso = i > 0 && i < 4 ? -1 : 1
      return mosso(`translateX(${pc(verso * 6 * k)})`, 1 - 0.84 * k)
    },
    extra: (t) =>
      mosso(`scale(${(0.5 + 0.95 * aperta(t) + 0.3 * gobba(0.5, 0.8, t)).toFixed(4)})`, cambio(t)),
  },

  cerca: {
    durata: 3.2,
    lettere: (i, t) => {
      // Il ® e la «K» restano fermi; le altre si abbassano quando il puntino le passa.
      if (i < 2) return FERMA
      const quando = 0.5 + (1.75 * (i - 1)) / SALTI
      return mosso(`translateY(${pc(7 * gobba(quando - 0.1, quando + 0.25, t))})`)
    },
    extra: (t) => {
      const [x, y] = puntino(t)
      return mosso(`translate(${pc(x / (RIQUADRO[2] / 100))},${pc(y / (RIQUADRO[3] / 100))})`)
    },
  },

  inciampo: {
    durata: 1.4,
    perni: { 3: [345, 350] },
    lettere: (i, t) => {
      if (i === 3) {
        const assesto = t > 0.62 ? 0.18 * Math.sin((t - 0.62) * 16) * Math.exp(-4 * (t - 0.62)) : 0
        return mosso(`rotate(${gradi(24 * (liscio(0.4, 0.62, t) + assesto))})`)
      }
      if (i < 4) return FERMA
      const j = i - 4
      return mosso(`translateX(${pc((5 - j * 0.55) * liscio(0.5 + j * 0.03, 0.68 + j * 0.03, t))})`)
    },
  },

  persa: {
    durata: 1.6,
    perni: { 4: [360, 312] },
    lettere: (i, t) => {
      if (i === 4) {
        const via = liscio(0.3, 1, t) ** 1.5
        // 67 e non 94 come nel catalogo: la «v» si ferma accanto alla «e», e si vede anche sui telefoni stretti.
        return mosso(`translate(${pc(via * 67)},${pc(-105 * gobba(0.3, 1.15, t))}) rotate(${gradi(via * 400)})`)
      }
      // Le due vicine si sporgono sul buco.
      if (i === 3 || i === 5) return mosso(`rotate(${gradi((i === 3 ? -5 : 5) * gobba(1, 1.9, t))})`)
      return FERMA
    },
  },
}
