'use client'

import { useEffect, type RefObject } from 'react'
import type { Animazione } from './movimento'

export interface Regia {
  film: Animazione
  /** Il secondo da mostrare, fermo, a chi riduce il movimento. */
  posaFerma: number
  /** Se c'è, si parte solo quando risponde `true` (immagini decodificate). */
  pronta?: () => Promise<boolean>
  /** `pronta` ha detto di no, e il componente è ancora lì. */
  scartata?: () => void
}

/**
 * LE REGOLE CHE VALGONO PER OGNI FIGURA CHE SI MUOVE, in un posto solo:
 *
 *  · con «riduci movimento» è ferma nella posa finale;
 *  · parte quando è sullo schermo;
 *  · fuori schermo o con l'app in secondo piano è in pausa;
 *  · smontata, non lascia animazioni vive.
 *
 * `monta` va tenuta stabile con `useCallback`: quando cambia, la scena ricomincia. `null` = niente da
 * animare. Con `inAttesa` la figura resta alla prima posa finché non torna `false`.
 */
export function useAnimazione(
  radice: RefObject<HTMLElement | null>,
  monta: (el: HTMLElement) => Regia | null,
  inAttesa = false,
) {
  useEffect(() => {
    const el = radice.current
    if (!el) return
    const regia = monta(el)
    if (!regia) return
    const { film, posaFerma, pronta, scartata } = regia
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      film.vaiA(posaFerma)
      return
    }

    if (inAttesa) return

    let vivo = true
    let pronto = !pronta
    let partito = false
    let inVista = typeof IntersectionObserver === 'undefined'
    const aggiorna = () => {
      if (!vivo || !pronto) return
      if (!inVista || document.hidden) film.pausa()
      else if (partito) film.riprendi()
      else {
        partito = true
        film.parti()
      }
    }
    const occhio = inVista ? null : new IntersectionObserver((voci) => {
      inVista = voci[voci.length - 1].isIntersecting
      aggiorna()
    })
    occhio?.observe(el)
    document.addEventListener('visibilitychange', aggiorna)

    if (pronta) {
      void pronta().then((si) => {
        if (!vivo) return
        if (!si) {
          scartata?.()
          return
        }
        pronto = true
        aggiorna()
      })
    } else aggiorna()

    return () => {
      vivo = false
      occhio?.disconnect()
      document.removeEventListener('visibilitychange', aggiorna)
      film.distruggi()
    }
  }, [radice, monta, inAttesa])
}
