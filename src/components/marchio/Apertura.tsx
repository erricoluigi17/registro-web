'use client'

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ascoltaApertura, chiudiApertura, leggiApertura, quandoSiAccorcia, segnaApertura, type TipoApertura } from '@/lib/marchio/apertura'
import { LETTERE, RIQUADRO } from '@/lib/marchio/logo'
import { anima, gobba } from '@/lib/marchio/movimento'
import { applicaStiloStatusBar } from '@/lib/mobile/status-bar'
import { isNativeApp } from '@/lib/push/native-register'
import { Sindaco } from './Sindaco'

/**
 * L'APERTURA DELL'APP: le lettere saltano una dopo l'altra, il Sindaco spunta da dietro la scritta
 * e saluta. Poi si dissolve sulla pagina, che intanto si è caricata sotto: non fa aspettare nessuno.
 *
 * Il primo fotogramma è uguale all'immagine fissa di avvio (`assets/splash.png`: scritta centrata,
 * larga il 28,26% del lato lungo), quindi fra le due non c'è stacco.
 * Un tocco la chiude. Con «riduci movimento» è ferma e se ne va dopo 0,6 s.
 */
const DURATA = { completa: 2600, veloce: 1200 } as const
const DURATA_FERMA = 600
const DISSOLVENZA = 200
/** Se nessuno annuncia che l'immagine fissa è via, si parte lo stesso. */
const TETTO_ATTESA = 800
/** Larghezza della scritta: la misura di `assets/splash.png`. */
const LARGA = '28.26vmax'
const SALTO = 17 // centesimi dell'altezza della scritta

/** La lettera `i` (da sinistra; il ® per ultimo) al secondo `t`. */
const salto = (tipo: 'completa' | 'veloce', i: number, t: number) =>
  tipo === 'completa' ? gobba(0.1 + i * 0.05, 0.42 + i * 0.05, t) : gobba(i * 0.025, 0.22 + i * 0.025, t)

export function Apertura() {
  const tipo = useSyncExternalStore<TipoApertura>(ascoltaApertura, leggiApertura, () => null)
  return tipo ? <Scena tipo={tipo} /> : null
}

function Scena({ tipo }: { tipo: 'completa' | 'veloce' }) {
  const radice = useRef<HTMLDivElement>(null)
  const chiudi = useRef(() => {})
  const [partita, setPartita] = useState(false)

  useLayoutEffect(() => {
    const el = radice.current!
    const html = document.documentElement
    html.dataset.apertura = tipo
    segnaApertura()
    void applicaStiloSeNativa()

    const ferma = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const film = anima(
      [...el.querySelectorAll<SVGElement>('[data-lettera]')].map((l, k) => [
        l,
        (t) => ({ transform: `translateY(${(-SALTO * salto(tipo, k ? k - 1 : LETTERE.length - 1, t)).toFixed(3)}%)` }),
      ]),
      DURATA[tipo] / 1000,
    )
    let inizio = 0
    let finita = false
    let sveglia: ReturnType<typeof setTimeout> | undefined
    const dissolvi = () => {
      if (finita) return
      finita = true
      el.style.opacity = '0'
      clearTimeout(sveglia)
      sveglia = setTimeout(chiudiApertura, DISSOLVENZA)
    }
    const finisciFra = (ms: number) => {
      if (finita) return
      clearTimeout(sveglia)
      sveglia = setTimeout(dissolvi, Math.max(0, ms - DISSOLVENZA))
    }
    const parti = () => {
      if (inizio || finita) return
      inizio = Date.now()
      setPartita(true)
      if (!ferma) film.parti()
      finisciFra(ferma ? DURATA_FERMA : DURATA[tipo])
    }
    chiudi.current = dissolvi
    const basta = quandoSiAccorcia(() => {
      if (!inizio) return dissolvi()
      if (!ferma) finisciFra(DURATA.veloce - (Date.now() - inizio))
    })
    window.addEventListener('kv:splash-via', parti)
    sveglia = setTimeout(parti, isNativeApp() ? TETTO_ATTESA : 0)
    return () => {
      clearTimeout(sveglia)
      basta()
      window.removeEventListener('kv:splash-via', parti)
      film.distruggi()
      delete html.dataset.apertura
      void applicaStiloSeNativa()
    }
  }, [tipo])

  return (
    <div
      ref={radice}
      data-apertura={tipo}
      aria-hidden="true"
      onClick={(e) => {
        e.stopPropagation()
        chiudi.current()
      }}
      className="fixed inset-0 z-[9997] overflow-hidden bg-kidville-cream"
      style={{ transition: `opacity ${DISSOLVENZA}ms ease-out`, ['--larga' as string]: LARGA }}
    >
      {/* Il riquadro finisce a metà scritta: da lì il Sindaco spunta. */}
      <div className="absolute inset-x-0 top-0 h-1/2 overflow-hidden">
        <div
          className="absolute left-1/2 top-full"
          style={{
            width: 'calc(var(--larga) * 1.3964)',
            marginLeft: 'calc(var(--larga) * -0.6976)',
            marginTop: 'calc(var(--larga) * -0.5095)',
          }}
        >
          <Sindaco gesto={tipo === 'completa' ? 'apertura' : 'apertura-veloce'} priority inAttesa={!partita} />
        </div>
      </div>
      <div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ width: 'var(--larga)', aspectRatio: `${RIQUADRO[2]} / ${RIQUADRO[3]}` }}
      >
        {/* L'alone crema stacca la scritta dal Sindaco. */}
        <svg viewBox={RIQUADRO.join(' ')} className="absolute inset-0 h-full w-full overflow-visible text-kidville-cream">
          {LETTERE.map((d) => (
            <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="20" strokeLinejoin="round" />
          ))}
          <path d="M180 262L238 231L246 262L236 320L180 320Z" fill="currentColor" />
        </svg>
        {/* Un livello per lettera: così si muovono sul processore grafico. */}
        {LETTERE.map((d) => (
          <svg key={d} data-lettera="" viewBox={RIQUADRO.join(' ')} className="absolute inset-0 h-full w-full overflow-visible text-kidville-green">
            <path d={d} fill="currentColor" fillRule="evenodd" />
          </svg>
        ))}
      </div>
    </div>
  )
}

/** La barra di stato esiste solo nell'app: nell'anteprima dal browser il plugin non c'è. */
async function applicaStiloSeNativa() {
  if (isNativeApp()) await applicaStiloStatusBar()
}
