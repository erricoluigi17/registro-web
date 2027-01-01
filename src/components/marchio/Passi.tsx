'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import css from './Passi.module.css';

/** Oltre questo numero i cerchi non ci stanno: resta la barra. */
const MASSIMO_CERCHI = 6;
/** Distanza fra i centri di due cerchi: cerchio (24) più trattino (24). */
const PASSO_PX = 48;

/**
 * A che punto si è di un modulo a passi. `corrente` parte da 0; `corrente === totale` vuol dire finito.
 *
 * Fino a sei passi: cerchi con la spunta sui fatti e il puntino giallo che salta al prossimo. Di più:
 * la barra (`barra`, quella del modulo che la usa, oppure quella di base), col puntino in punta.
 *
 * È solo un disegno, muto per chi ascolta: il passo lo cambia il modulo, mai un'animazione.
 */
export function Passi({ totale, corrente, barra }: { totale: number; corrente: number; barra?: ReactNode }) {
  // Da dove arriva il puntino: si ricorda l'ultimo passo disegnato.
  const [visto, setVisto] = useState<{ corrente: number; da: number | null }>({ corrente, da: null });
  if (visto.corrente !== corrente) setVisto({ corrente, da: visto.corrente });

  if (totale <= 0) return null;

  if (totale > MASSIMO_CERCHI) {
    return (
      <div aria-hidden="true" data-passi="barra">
        {barra ?? <Barra avanzamento={Math.min(100, ((corrente + 1) / totale) * 100)} />}
      </div>
    );
  }

  const salto: CSSProperties | undefined =
    visto.da === null ? undefined : ({ '--da': `${(visto.da - visto.corrente) * PASSO_PX}px` } as CSSProperties);

  return (
    <div aria-hidden="true" data-passi="cerchi" className="flex items-center justify-center py-3">
      {Array.from({ length: totale }, (_, i) => {
        const stato = i < corrente ? 'fatto' : i === corrente ? 'corrente' : 'dafare';
        return (
          <div key={i} className="flex items-center">
            {i > 0 && (
              <div className="relative h-1 w-6 overflow-hidden bg-kidville-cream-dark ring-1 ring-inset ring-kidville-green">
                {i <= corrente && <div className={`absolute inset-0 bg-kidville-green ${css.riempi}`} />}
              </div>
            )}
            {/* L'anello anche sui passi da fare: in alto contrasto il solo fondo crema sparisce. */}
            <div
              data-passo={stato}
              className={`relative h-6 w-6 rounded-pill ${
                stato === 'fatto'
                  ? 'bg-kidville-green text-kidville-yellow'
                  : stato === 'corrente'
                    ? 'z-10 bg-kidville-cream-dark ring-2 ring-kidville-green'
                    : 'bg-kidville-cream-dark ring-1 ring-kidville-green'
              }`}
            >
              {stato === 'fatto' && (
                <svg data-passo-spunta="" className={`absolute inset-1 h-4 w-4 ${css.segno}`} viewBox="0 0 24 24" fill="none">
                  <path d="M4.5 13 L9 19.5 L20 4.5" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {stato === 'corrente' && (
                <span
                  key={corrente}
                  data-puntino=""
                  className={`absolute inset-1.5 rounded-pill bg-kidville-yellow ring-1 ring-kidville-green ${salto ? css.salta : ''}`}
                  style={salto}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** La barra dei moduli lunghi, col puntino in punta. */
function Barra({ avanzamento }: { avanzamento: number }) {
  const moto = { type: 'spring', damping: 30, stiffness: 200 } as const;
  return (
    <div className="relative h-1 w-full bg-kidville-cream-dark">
      <motion.div
        className="relative h-full bg-kidville-green"
        initial={false}
        animate={{ width: `${avanzamento}%` }}
        transition={moto}
      >
        <span data-puntino="" className="absolute right-0 -top-[3px] h-2.5 w-2.5 rounded-pill bg-kidville-yellow ring-1 ring-kidville-green" />
      </motion.div>
    </div>
  );
}
