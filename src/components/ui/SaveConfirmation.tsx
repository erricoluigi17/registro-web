'use client';

import { useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Sindaco } from '@/components/marchio/Sindaco';

// =============================================================================
// Conferme di salvataggio riutilizzabili, senza dipendenze nuove (solo
// framer-motion, già in uso). Due varianti:
//  · SaveCheck        — spunta verde con stroke-draw, sobria: per il cockpit
//                       (segreteria/direzione), inline accanto a un'etichetta.
//  · SaveCelebration  — il Sindaco che saluta fra puntini e spunte, festosa:
//                       pasto prenotato, ticket mensa, acquisti; overlay auto-dismiss.
// Entrambe rispettano prefers-reduced-motion: niente disegno progressivo né
// particelle, spunta e Sindaco compaiono fermi e subito.
// =============================================================================

/** Spunta animata (cerchio + check) che si disegna con lo stroke. Eredita il
 *  colore dal testo (`currentColor`): avvolgila in un `text-kidville-success`. */
export function SaveCheck({ size = 20, stroke = 2.4, className }: { size?: number; stroke?: number; className?: string }) {
  const t = useTranslations('shared');
  const reduce = useReducedMotion();
  const drawn = { pathLength: 1, opacity: 1 };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} role="img" aria-label={t('salvato')}>
      <motion.circle
        cx={12} cy={12} r={10} stroke="currentColor" strokeWidth={stroke} strokeOpacity={0.25}
        initial={reduce ? false : { pathLength: 0, opacity: 0 }}
        animate={drawn}
        transition={{ duration: reduce ? 0 : 0.4, ease: 'easeInOut' }}
      />
      <motion.path
        d="M6.5 12.5 L10.5 16.5 L17.5 8"
        stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
        initial={reduce ? false : { pathLength: 0, opacity: 0 }}
        animate={drawn}
        transition={{ duration: reduce ? 0 : 0.35, delay: reduce ? 0 : 0.25, ease: 'easeOut' }}
      />
    </svg>
  );
}

/** Solo i colori del marchio: giallo, verde, bianco. */
const CONFETTI = ['var(--color-kidville-yellow)', 'var(--color-kidville-green)', '#fff', 'var(--color-kidville-yellow)'];

// Coriandoli deterministici (nessun Math.random → nessun mismatch di idratazione): 20 fra puntini
// e spunte che schizzano verso l'alto da dietro il Sindaco e ricadono.
const CORIANDOLI = Array.from({ length: 20 }, (_, i) => {
  const caso = (j: number) => {
    const x = Math.sin(i * 91.7 + j * 37.3) * 43758.5;
    return x - Math.floor(x);
  };
  const angolo = -Math.PI * (0.06 + (0.88 * (i + 0.5)) / 20);
  const spinta = 150 + 90 * caso(1);
  const x = Math.round(Math.cos(angolo) * spinta);
  const su = Math.round(Math.sin(angolo) * spinta);
  return {
    x: [0, Math.round(x * 0.7), x],
    y: [0, su, su + 60],
    gira: Math.round(360 * (caso(3) - 0.5) * 2),
    lato: Math.round(9 + 6 * caso(2)),
    colore: CONFETTI[i % CONFETTI.length],
    spunta: i % 3 === 2,
  };
});

/** Celebrazione festosa (Sindaco + coriandoli) in overlay, auto-dismiss.
 *  `show` la attiva; chiama `onDone` allo scadere di `durationMs`. */
export function SaveCelebration({
  show,
  onDone,
  message,
  durationMs = 1600,
}: { show: boolean; onDone: () => void; message?: string; durationMs?: number }) {
  const t = useTranslations('shared');
  const reduce = useReducedMotion();
  // Messaggio di default localizzato («Fatto!»); i chiamanti possono passarne uno proprio.
  const testo = message ?? t('fatto');

  useEffect(() => {
    if (!show) return;
    const t = setTimeout(onDone, durationMs);
    return () => clearTimeout(t);
  }, [show, durationMs, onDone]);

  // z-[120]: sopra TUTTO, Modal compresa (z-[120]). A z-[80] — il valore che
  // aveva — la barra verde dell'admin (z-[105]) e il foglio «Menu» (z-[110]) se
  // la mangiavano: è lo stesso difetto che `Modal.tsx` documenta per sé.
  // `pointer-events-none`: non ruba mai un click a ciò che sta sotto.
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="pointer-events-none fixed inset-0 z-[120] flex items-center justify-center"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <div className="relative flex flex-col items-center">
            {!reduce && CORIANDOLI.map((c, i) => (
              <motion.svg
                key={i}
                data-particle
                aria-hidden="true"
                viewBox="0 0 10 10"
                width={c.lato}
                height={c.lato}
                className="absolute left-1/2 top-1/2"
                initial={{ x: 0, y: 0, opacity: 0, rotate: 0 }}
                animate={{ x: c.x, y: c.y, rotate: c.gira, opacity: [0, 1, 1, 0] }}
                transition={{ duration: 1.1, delay: 0.25, ease: 'easeOut' }}
              >
                {c.spunta
                  ? <path d="M1.5 5.5 4 8 8.5 2.5" fill="none" stroke={c.colore} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  : <circle cx="5" cy="5" r="4.6" fill={c.colore} />}
              </motion.svg>
            ))}
            {/* Il riquadro taglia il Sindaco al bordo alto della targa: sembra affacciarsi da dietro. */}
            <div className="h-[165px] w-[190px] overflow-hidden">
              <Sindaco gesto="festa" />
            </div>
            <motion.div
              role="status"
              aria-live="polite"
              className="relative -mt-2 flex max-w-[86vw] items-center gap-2 rounded-full bg-kidville-green px-6 py-3 text-kidville-white shadow-xl"
              initial={{ scale: reduce ? 1 : 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ type: reduce ? 'tween' : 'spring', stiffness: 320, damping: 18 }}
            >
              <span className="font-barlow text-base font-black uppercase tracking-wide">{testo}</span>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
