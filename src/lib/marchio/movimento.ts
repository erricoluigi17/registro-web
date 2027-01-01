/**
 * IL MOVIMENTO DI KIDVILLE: le curve e il motore, in un posto solo.
 *
 * Ogni animazione è una funzione del tempo. Qui la si campiona a 30 pose al secondo e la si
 * consegna al browser (Web Animations): fra una posa e l'altra interpola lui, sul processore
 * grafico, quindi il movimento non scatta mentre l'app carica i dati.
 * Si toccano solo `transform` e `opacity`: nessuna delle due fa ricalcolare la pagina.
 */

const entro01 = (x: number) => Math.min(1, Math.max(0, x))

/** Da 0 a 1 fra `a` e `b`, con partenza e arrivo morbidi. */
export const liscio = (a: number, b: number, t: number): number => {
  const x = entro01((t - a) / (b - a))
  return x * x * (3 - 2 * x)
}

/** Sale a 1 a metà strada e torna a 0. */
export const gobba = (a: number, b: number, t: number): number =>
  t <= a || t >= b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a))

/** Da 0 a 1 in `d` secondi a partire da `a`: supera di poco l'arrivo e ci si ferma. */
export const molla = (a: number, d: number, t: number): number => {
  const x = (t - a) / d
  if (x <= 0) return 0
  if (x >= 1) return 1
  return 1 - Math.exp(-6.2 * x) * Math.cos(9.5 * x) * (1 - x)
}

export type Posato = { transform?: string; opacity?: number }
export type Traccia = [HTMLElement | SVGElement, (t: number) => Posato]

export interface Animazione {
  /** Dall'inizio. Dove il browser non sa animare, mostra direttamente la posa finale. */
  parti(): void
  pausa(): void
  riprendi(): void
  /** Ferma tutto e mostra la posa al secondo `t`. */
  vaiA(t: number): void
  distruggi(): void
}

const POSE_AL_SECONDO = 30

export function anima(tracce: Traccia[], durata: number, { ciclo = false }: { ciclo?: boolean } = {}): Animazione {
  let vive: Animation[] = []
  const ferma = () => {
    vive.forEach((a) => a.cancel())
    vive = []
  }
  const vaiA = (t: number) => {
    ferma()
    for (const [el, posa] of tracce) {
      const { transform, opacity } = posa(t)
      if (transform !== undefined) el.style.transform = transform
      if (opacity !== undefined) el.style.opacity = String(opacity)
    }
  }
  return {
    parti() {
      if (tracce.some(([el]) => typeof el.animate !== 'function')) {
        vaiA(durata)
        return
      }
      ferma()
      const n = Math.round(durata * POSE_AL_SECONDO)
      vive = tracce.map(([el, posa]) =>
        el.animate(
          Array.from({ length: n + 1 }, (_, i) => posa((i / n) * durata)),
          { duration: durata * 1000, iterations: ciclo ? Infinity : 1, fill: 'both' },
        ),
      )
    },
    // Solo chi si sta muovendo: un'animazione FINITA messa in pausa diventa `paused`, e il `play()` dopo
    // la rifà da capo. Chi ha già salutato resta fermo.
    pausa: () => vive.forEach((a) => { if (a.playState === 'running') a.pause() }),
    riprendi: () => vive.forEach((a) => { if (a.playState === 'paused') a.play() }),
    vaiA,
    distruggi: ferma,
  }
}
