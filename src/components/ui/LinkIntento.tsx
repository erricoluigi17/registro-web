'use client'

import Link from 'next/link'
import { useState, type ComponentProps } from 'react'

// UN LINK CHE PRECARICA SOLO QUANDO SI MOSTRA DI VOLERLO APRIRE.
//
// `next/link` precarica ogni link appena entra nello schermo: un elenco di card fa una chiamata
// per card, anche se non se ne apre nessuna. `/parent/news/[id]` era la seconda rotta più chiamata,
// circa 11.600 volte al giorno.
//
// Si parte con `prefetch={false}`; al puntatore, al tocco o al fuoco si passa a `null`, il default
// (guida di Next 16.3, `01-app/02-guides/prefetching.md`, «Hover-triggered prefetch»). Cambia solo
// il ref interno di Next: l'ancora resta lo stesso nodo, quindi il click fra un tocco e il
// ridisegno non si perde. Un `prefetch` passato dal chiamante vince.
export function LinkIntento({
  prefetch,
  onPointerEnter,
  onTouchStart,
  onFocus,
  ...resto
}: ComponentProps<typeof Link>) {
  const [intento, setIntento] = useState(false)

  return (
    <Link
      {...resto}
      prefetch={prefetch !== undefined ? prefetch : intento ? null : false}
      onPointerEnter={(e) => {
        onPointerEnter?.(e)
        setIntento(true)
      }}
      onTouchStart={(e) => {
        onTouchStart?.(e)
        setIntento(true)
      }}
      onFocus={(e) => {
        onFocus?.(e)
        setIntento(true)
      }}
    />
  )
}
