'use client';

import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Spunta } from './Spunta';
import css from './Avviso.module.css';

/**
 * `fatto`: il server ha confermato. `errore`: l'operazione non è riuscita, o non è partita.
 * `nota`: tutto il resto (in corso, niente da fare, riuscita solo in parte o con un seguito).
 * Il tipo si decide dall'ESITO dell'operazione, mai dal testo: nel dubbio non è `fatto`.
 */
export type TipoAvviso = 'fatto' | 'errore' | 'nota';

const BOLLO = `${css.bollo} grid shrink-0 place-items-center rounded-full`;

function Segnale({ tipo }: { tipo: TipoAvviso }) {
  if (tipo === 'fatto') {
    return (
      <span aria-hidden="true" className={`${BOLLO} h-7 w-7 bg-kidville-yellow text-kidville-green`}>
        <Spunta size={16} />
      </span>
    );
  }
  if (tipo === 'errore') {
    return (
      <span aria-hidden="true" data-segnale="errore" className={`${BOLLO} h-7 w-7 bg-kidville-white text-kidville-error`}>
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
          <path d="M12 5v9M12 19v0.01" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
        </svg>
      </span>
    );
  }
  return <span aria-hidden="true" data-segnale="nota" className={`${BOLLO} h-3 w-3 bg-kidville-yellow`} />;
}

/** Il simbolo che molti testi hanno già in testa: l'icona dice la stessa cosa, e due insieme disturbano. */
const SIMBOLO_IN_TESTA = /^\s*(?:[✅✔✓❌✗⚠]\uFE0F?\s*)+/u;

const senzaIscrizione = () => () => {};

/**
 * Il messaggio a comparsa, uno per tutta l'app: in basso al centro, sopra la barra del menu e
 * sopra le finestre. Sta in un portale nel `body`, così nessun contenitore può spostarlo, e non
 * intercetta i tocchi. Quando compare e quando sparisce lo decide chi lo usa.
 */
export function Avviso({ messaggio, tipo }: { messaggio: string | null; tipo: TipoAvviso }) {
  // Falso sul server e durante l'idratazione: il portale nasce subito dopo, e l'HTML combacia.
  const nelBrowser = useSyncExternalStore(senzaIscrizione, () => true, () => false);
  if (!messaggio || !nelBrowser) return null;
  return createPortal(
    <div className={`${css.posto} pointer-events-none fixed inset-x-0 z-[130] flex justify-center px-4`}>
      <div
        key={tipo}
        role={tipo === 'errore' ? 'alert' : 'status'}
        className={`${css.pillola} ${tipo === 'errore' ? 'bg-kidville-error' : 'bg-kidville-green'} flex max-w-lg items-center gap-3 rounded-3xl px-4 py-3 font-maven text-sm font-semibold text-kidville-white shadow-2xl`}
      >
        <Segnale tipo={tipo} />
        <span className="min-w-0 break-words">{messaggio.replace(SIMBOLO_IN_TESTA, '')}</span>
      </div>
    </div>,
    document.body,
  );
}
