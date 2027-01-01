'use client'

import { useCallback, useRef } from 'react'
import { LETTERE, RIQUADRO } from '@/lib/marchio/logo'
import { anima, type Traccia } from '@/lib/marchio/movimento'
import { GAMBO_I, PUNTINO_I, SCENE, SPUNTA_V, type Scena } from '@/lib/marchio/scritta'
import { useAnimazione } from '@/lib/marchio/use-animazione'

/**
 * LA SCRITTA KIDVILLE CHE RACCONTA COS'È SUCCESSO. Chi la usa sceglie solo la scena: tempi e curve
 * stanno in `src/lib/marchio/`. È muta per chi ascolta (il testo accanto resta quello di sempre), non
 * prende tocchi e non ritarda niente: va una volta e si ferma.
 *
 * La larghezza la dà `className` (`w-40` se non si dice altro), il colore è quello del testo.
 */
const [X, Y, LARGA, ALTA] = RIQUADRO
const pc = (v: number, su: number) => `${((v / su) * 100).toFixed(3)}%`
const origine = (perno?: readonly [number, number]) =>
  perno ? `${pc(perno[0] - X, LARGA)} ${pc(perno[1] - Y, ALTA)}` : undefined

const STRATO = 'absolute inset-0 block'
const TELA = { viewBox: RIQUADRO.join(' '), className: 'absolute inset-0 h-full w-full overflow-visible' }

export function Scritta({ scena, className = 'w-40' }: { scena: Scena; className?: string }) {
  const radice = useRef<HTMLDivElement>(null)
  const copione = SCENE[scena]

  const monta = useCallback(
    (el: HTMLElement) => {
      const { lettere, extra, durata } = SCENE[scena]
      const tracce: Traccia[] = [...el.querySelectorAll<HTMLElement>('[data-lettera]')].map((strato) => [
        strato,
        (t: number) => lettere(Number(strato.dataset.lettera), t),
      ])
      const inPiu = el.querySelector<HTMLElement>('[data-extra]')
      if (inPiu && extra) tracce.push([inPiu, extra])
      return { film: anima(tracce, durata), posaFerma: durata }
    },
    [scena],
  )
  useAnimazione(radice, monta)

  return (
    <div
      ref={radice}
      data-scritta={scena}
      aria-hidden="true"
      className={`pointer-events-none relative max-w-full shrink-0 select-none text-kidville-green ${className}`}
      style={{ aspectRatio: `${LARGA} / ${ALTA}` }}
    >
      {LETTERE.map((d, i) => (
        <span
          key={i}
          data-lettera={i}
          className={STRATO}
          style={{ transformOrigin: origine(copione.perni?.[i]), ...copione.lettere(i, 0) }}
        >
          <svg {...TELA}>
            <path d={scena === 'cerca' && i === 2 ? GAMBO_I : d} fill="currentColor" fillRule="evenodd" />
          </svg>
        </span>
      ))}
      {copione.extra && (
        <span data-extra="" className={STRATO} style={{ transformOrigin: origine(copione.perni?.[4]), ...copione.extra(0) }}>
          <svg {...TELA}>
            {scena === 'fatto' ? (
              <path d={SPUNTA_V} fill="none" stroke="currentColor" strokeWidth={27} strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <path d={PUNTINO_I} fill="currentColor" fillRule="evenodd" />
            )}
          </svg>
        </span>
      )}
    </div>
  )
}
