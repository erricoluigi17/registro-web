'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Sindaco } from '@/components/marchio/Sindaco';

interface HeroMascotProps {
  /** Larghezza visibile della mascotte in px. */
  width: number;
  /** Altezza del ritaglio in px: quando supera l'altezza della card il
   *  cappello sbuca dal bordo alto. Tenerla sotto width × 1,49 (rapporto
   *  della figura), altrimenti l'immagine non riempie il ritaglio in basso. */
  height: number;
  /** Margine visivo dal bordo destro della card, in px (padding interno:
   *  il ritaglio resta agganciato a right-0 così l'angolo coincide con
   *  quello della card). */
  insetRight?: number;
  /** Raggio dell'angolo BASSO-DESTRA della card ospite: il ritaglio lo
   *  replica, altrimenti la mascotte sborderebbe di qualche pixel sul
   *  fondo pagina dove la card curva (bug visivo). */
  radius?: number;
  /** Preload dell'immagine: true solo per l'hero della home (LCP); gli header
   *  di pagina lo lasciano false per non accumulare preload duplicati. */
  priority?: boolean;
  /** true → il Sindaco respira e saluta. SOLO nel riquadro delle home: nelle
   *  intestazioni delle pagine interne un saluto a ogni pagina stancherebbe
   *  (progetto «animazioni di marchio», 2027-01-01). */
  animata?: boolean;
}

// La tela di `<Sindaco>` ha margini attorno alla figura, la foto no. Con queste tre misure (in
// larghezze del ritaglio) la figura animata è grande quanto la foto e centrata allo stesso modo.
const TELA_SINDACO = { larghezza: 1.5, sinistra: -0.274, alto: -0.19 };

/**
 * Mascotte "a mezzo busto" del prototipo (tab gialla): ritaglio ancorato al
 * fondo della card con overflow-hidden; l'immagine intera è larga quanto il
 * ritaglio e ancorata in alto, così il busto è tagliato ESATTAMENTE al bordo
 * inferiore della card e il cappello sbuca dal bordo alto. Usa la mascotte
 * TRASPARENTE (mascot-hero.png, derivata da mascot.png ufficiale): quella
 * originale ha lo sfondo giallo opaco e creerebbe una cucitura fuori card.
 */
export function HeroMascot({ width, height, insetRight = 20, radius = 24, priority = false, animata = false }: HeroMascotProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 z-[1] flex select-none items-end justify-center text-[64px] opacity-30"
        style={{ width: width + insetRight, paddingRight: insetRight, height: Math.min(height, 96) }}
      >
        🎩
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 right-0 z-[1] overflow-hidden"
      style={{
        width: width + insetRight,
        height,
        paddingRight: insetRight,
        borderBottomRightRadius: radius,
      }}
    >
      {animata ? (
        <Sindaco
          gesto="saluto"
          priority={priority}
          style={{
            width: width * TELA_SINDACO.larghezza,
            marginLeft: width * TELA_SINDACO.sinistra,
            marginTop: width * TELA_SINDACO.alto,
          }}
        />
      ) : (
        <Image
          src="/mascot-hero.png"
          alt=""
          width={665}
          height={994}
          priority={priority}
          draggable={false}
          onError={() => setFailed(true)}
          className="h-auto w-full select-none"
          sizes={`${width}px`}
        />
      )}
    </div>
  );
}
