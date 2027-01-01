import { LETTERE, RIQUADRO } from '@/lib/marchio/logo'
import { GAMBO_I, PUNTINO_I } from '@/lib/marchio/scritta'
import css from './senza-rete.module.css'

/**
 * SENZA RETE: la scritta diventa grigia, resta giallo il puntino della seconda «i» e da lì partono
 * tre archi che cercano il segnale.
 *
 * Niente JavaScript, di proposito: `/offline` deve disegnarsi anche quando React non parte, quindi
 * il movimento è solo CSS (`senza-rete.module.css`). Per chi ascolta è muta: lo dice il testo accanto.
 * La stessa grafica è ricopiata a mano in `mobile/www/offline.html`; un test tiene uguali i tracciati.
 */
const [X, Y, LARGA, ALTA] = RIQUADRO

/** Gli archi stanno sopra il puntino, più in alto della scritta: il riquadro si allunga per tenerli. */
const CENTRO = [467, 251] as const
const RAGGI = [24, 42, 60] as const
const CIMA = CENTRO[1] - RAGGI[2] - 5

/** La prima «i» tiene il suo puntino grigio; quello della seconda è il puntino giallo. */
const PRIMA_I = 2
const SECONDA_I = 5
const [GAMBO_II, PUNTINO_II] = LETTERE[SECONDA_I].match(/M[^M]*/g) as [string, string]

const arco = (r: number) =>
  `M${CENTRO[0] - r * 0.77} ${CENTRO[1] - r * 0.64}A${r} ${r} 0 0 1 ${CENTRO[0] + r * 0.77} ${CENTRO[1] - r * 0.64}`

function Archi() {
  return RAGGI.map((r) => (
    <path
      key={r}
      data-arco=""
      className={`text-kidville-yellow ${css.arco}`}
      d={arco(r)}
      fill="none"
      stroke="currentColor"
      strokeWidth={9}
      strokeLinecap="round"
    />
  ))
}

const Puntino = () => <path data-puntino="giallo" className="text-kidville-yellow" d={PUNTINO_II} fill="currentColor" />

export function ScrittaSenzaRete({ className = 'w-56' }: { className?: string }) {
  return (
    <svg
      data-senza-rete="scritta"
      aria-hidden="true"
      focusable="false"
      viewBox={`${X} ${CIMA} ${LARGA} ${Y + ALTA - CIMA}`}
      className={`pointer-events-none max-w-full shrink-0 select-none ${css.grigia} ${className}`}
    >
      {LETTERE.map((d, i) => (
        <g key={i} data-lettera={i} fill="currentColor" fillRule="evenodd">
          {i === PRIMA_I ? (
            <>
              <path d={GAMBO_I} />
              <path d={PUNTINO_I} />
            </>
          ) : (
            <path d={i === SECONDA_I ? GAMBO_II : d} />
          )}
        </g>
      ))}
      <Puntino />
      <Archi />
    </svg>
  )
}

/** Solo il puntino con gli archi, sul suo tondo verde: è la misura che sta in un badge. */
export function PuntinoSenzaRete({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <span
      data-senza-rete="puntino"
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-kidville-green-ink ${className}`}
    >
      {/* Un quadrato centrato sul disegno: dagli archi (in alto) al puntino (in basso). */}
      <svg focusable="false" viewBox={`${CENTRO[0] - 53} ${CIMA - 10} 106 106`} className="h-[85%] w-[85%]">
        <Puntino />
        <Archi />
      </svg>
    </span>
  )
}
