'use client'

import { useEffect, useRef, useState } from 'react'
import { logClient } from '@/lib/logging/client'
import { anima } from '@/lib/marchio/movimento'
import { FOGLIO, GESTI, PERNI, PEZZI, TELA, trasformazioni, type Gesto, type Pezzo } from '@/lib/marchio/sindaco'

/**
 * IL SINDACO CHE SI MUOVE. Chi lo usa sceglie solo il gesto: tempi e curve stanno in
 * `src/lib/marchio/`. Riempie la larghezza che gli si dà; per farlo «spuntare» da un bordo basta
 * un contenitore con `overflow-hidden`.
 *
 *  · parte quando è sullo schermo e tutti i pezzi sono pronti: mai un Sindaco senza testa;
 *  · fuori schermo o con l'app in secondo piano è in pausa;
 *  · con «riduci movimento» è fermo nella posa finale;
 *  · se un pezzo non arriva torna la foto ferma, e il guasto finisce nei log.
 *
 * ⚠️ Mai su errori, assenze, rette in ritardo o senza rete (decisione del titolare).
 */
const p = (valore: number, tela: number) => `${((valore / tela) * 100).toFixed(3)}%`
const perno = ([x, y]: readonly [number, number]) => `${p(x, TELA[0])} ${p(y, TELA[1])}`
const LIVELLO = 'absolute inset-0'

export function Sindaco({
  gesto,
  className = '',
  style,
  priority = false,
  inAttesa = false,
}: {
  gesto: Gesto
  className?: string
  style?: React.CSSProperties
  /** Per la figura che si vede all'apertura della pagina (home, accesso). */
  priority?: boolean
  /** true → resta alla prima posa finché non torna false: è il regista a dare il via. */
  inAttesa?: boolean
}) {
  const [rotto, setRotto] = useState(false)
  const radice = useRef<HTMLDivElement>(null)
  const avvisato = useRef(false)
  const scena = GESTI[gesto]
  // Chi entra in scena parte nascosto già nell'HTML del server: altrimenti si vedrebbe il Sindaco,
  // poi sparire, poi risalire.
  const inizio = trasformazioni(scena.posa(scena.ciclo ? scena.ferma : 0))

  const guasto = () => {
    if (avvisato.current) return
    avvisato.current = true
    setRotto(true)
    logClient({
      livello: 'warn',
      evento: 'marchio',
      messaggio: 'sindaco: l’immagine non si è caricata, resta la foto ferma',
    })
  }

  useEffect(() => {
    const el = radice.current
    if (!el || rotto) return
    const livello = (nome: string) => el.querySelector<HTMLElement>(`[data-${nome}]`)!
    const scena = GESTI[gesto]
    const mossa = (chiave: keyof ReturnType<typeof trasformazioni>) => (t: number) => ({
      transform: trasformazioni(scena.posa(t))[chiave],
    })
    const film = anima(
      (['figura', 'corpo', 'braccio', 'mano', 'testa'] as const).map((n) => [livello(n), mossa(n)]),
      scena.durata,
      { ciclo: scena.ciclo },
    )
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      film.vaiA(scena.ferma)
      return
    }

    if (inAttesa) return

    let vivo = true
    let pronto = false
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

    const immagini = [...el.querySelectorAll('img')]
    // Un errore arrivato PRIMA dell'idratazione non passa da `onError`: lo dice la larghezza a zero.
    const perso = immagini.find((i) => i.complete && i.naturalWidth === 0)
    // `decode()` può rifiutare anche un'immagine buona (Safari): il guasto vero lo dice `onError`.
    void Promise.allSettled(immagini.map((i) => i.decode?.())).then(() => {
      if (!vivo) return
      if (perso) {
        guasto()
        return
      }
      pronto = true
      aggiorna()
    })
    return () => {
      vivo = false
      occhio?.disconnect()
      document.removeEventListener('visibilitychange', aggiorna)
      film.distruggi()
    }
  }, [gesto, rotto, inAttesa])

  const immagine = (nome: Pezzo) => {
    const [x, y, w, h] = PEZZI[nome]
    const [fx, fy, fw, fh] = FOGLIO.pezzi[nome]
    const [larghezza, altezza] = FOGLIO.misura
    return (
      <div
        data-pezzo={nome}
        className="absolute overflow-hidden"
        style={{ left: p(x, TELA[0]), top: p(y, TELA[1]), width: p(w, TELA[0]), height: p(h, TELA[1]) }}
      >
        {/* WebP già alla misura giusta: `next/image` lo ricomprimerebbe, con le giunte visibili. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/marchio/sindaco.webp"
          alt=""
          draggable={false}
          decoding="async"
          fetchPriority={priority ? 'high' : undefined}
          onError={guasto}
          className="absolute block max-w-none"
          style={{ left: p(-fx, fw), top: p(-fy, fh), width: p(larghezza, fw), height: p(altezza, fh) }}
        />
      </div>
    )
  }

  return (
    <div
      ref={radice}
      data-sindaco={gesto}
      aria-hidden="true"
      className={`pointer-events-none relative select-none ${className}`}
      style={{ aspectRatio: `${TELA[0]} / ${TELA[1]}`, ...style }}
    >
      {rotto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/mascot-hero.png" alt="" draggable={false} className="h-full w-full object-contain" />
      ) : (
        <div data-figura="" className={LIVELLO} style={{ transform: inizio.figura, transformOrigin: perno(PERNI.piede) }}>
          <div data-corpo="" className={LIVELLO} style={{ transform: inizio.corpo, transformOrigin: perno(PERNI.piede) }}>
            <div data-braccio="" className={LIVELLO} style={{ transform: inizio.braccio, transformOrigin: perno(PERNI.braccio) }}>
              <div data-mano="" className={LIVELLO} style={{ transform: inizio.mano, transformOrigin: perno(PERNI.mano) }}>
                {immagine('mano')}
              </div>
              {immagine('braccio')}
            </div>
            <div className={LIVELLO}>{immagine('corpo')}</div>
            <div data-testa="" className={LIVELLO} style={{ transform: inizio.testa, transformOrigin: perno(PERNI.testa) }}>
              {immagine('testa')}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
