'use client'

import { useLayoutEffect, useRef } from 'react'
import { anima } from '@/lib/marchio/movimento'

const DURATA = 0.37
// Quanto sale l'arco: dal fondo della barra (60 px) fin quasi al bordo alto, come nel catalogo.
const ALTEZZA = 44

/**
 * Il puntino giallo sotto la voce accesa di una barra in basso: quando la voce cambia ci salta, ad
 * arco. Al montaggio è già al suo posto.
 *
 * Va ACCANTO al `<nav>`, in un contenitore `relative` largo quanto lui (non dentro: i figli del
 * `<nav>` sono le voci). È solo un disegno: muto e fuori dai tocchi. La voce accesa la dicono già
 * `aria-current` e il riquadro verde.
 */
export function PuntinoMenu({ indice, voci }: { indice: number | null; voci: number }) {
  const corsia = useRef<HTMLSpanElement>(null)
  const prima = useRef(indice)

  useLayoutEffect(() => {
    const da = prima.current
    prima.current = indice
    const el = corsia.current
    // Si salta solo da una voce a un'altra: comparire non è saltare.
    if (!el || da === null || indice === null || da === indice) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    // La corsia è larga una voce: le percentuali di `translate` sono «voci di distanza». L'arrivo è
    // `none`: il posto lo tiene `left`, e a salto finito non resta nessun `transform`.
    const salto = anima(
      [
        [
          el,
          (t) => {
            const p = t / DURATA
            if (p >= 1) return { transform: 'none' }
            return { transform: `translate(${((da - indice) * (1 - p) * 100).toFixed(2)}%, ${(-4 * ALTEZZA * p * (1 - p)).toFixed(2)}px)` }
          },
        ],
      ],
      DURATA,
    )
    salto.parti()
    return () => salto.distruggi()
  }, [indice])

  if (indice === null) return null
  return (
    <span
      ref={corsia}
      aria-hidden="true"
      data-puntino-menu=""
      data-voce={indice}
      className="pointer-events-none absolute bottom-0.5 flex h-[5px] justify-center"
      // Gli 8 px sono il `px-1` del <nav>: le voci si dividono quello che resta.
      style={{ left: `calc(4px + (100% - 8px) * ${indice} / ${voci})`, width: `calc((100% - 8px) / ${voci})` }}
    >
      <span className="h-[5px] w-[5px] rounded-full bg-kidville-yellow" />
    </span>
  )
}
