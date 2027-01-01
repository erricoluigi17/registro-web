import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PuntinoSenzaRete } from '@/components/marchio/SenzaRete';

/**
 * Indicatore non invasivo mostrato quando i dati in schermata provengono dalla
 * cache locale (offline) invece che dalla rete. Piccola pill grigia coerente col
 * design Kidville.
 *
 * Colore testo: `text-kidville-sub` (non `-muted`) per rispettare il contrasto AA
 * su `bg-kidville-neutral-soft` (5,76:1 vs ~2,2:1 di `-muted`), mantenendo l'aspetto
 * grigio/neutro richiesto.
 */
/** Quanto resta «Di nuovo in linea» prima di sparire. */
const SALUTO_MS = 2000;

/**
 * Va tenuto MONTATO anche con la rete (`offline={false}` non disegna niente): solo così vede il
 * passaggio e può dire che la rete è tornata. Non aspetta e non ritarda nulla: la pagina ha già
 * i dati nuovi quando compare il saluto.
 */
export function OfflineBadge({ offline, className = '' }: { offline: boolean; className?: string }) {
    const t = useTranslations('shared');
    const [prima, setPrima] = useState(offline);
    const [tornata, setTornata] = useState(false);
    // Si aggiorna durante il render, non in un effetto: così non c'è un fotogramma vuoto fra
    // l'avviso e il saluto. Se la rete ricade, il saluto si spegne subito.
    if (offline !== prima) {
        setPrima(offline);
        setTornata(!offline);
    }
    useEffect(() => {
        if (!tornata) return;
        const attesa = setTimeout(() => setTornata(false), SALUTO_MS);
        return () => clearTimeout(attesa);
    }, [tornata]);

    if (!offline && !tornata) return null;
    return (
        <div
            role="status"
            className={`inline-flex items-center gap-1.5 rounded-full bg-kidville-neutral-soft px-2.5 py-1 font-maven text-[11px] font-semibold text-kidville-sub ${className}`}
        >
            {offline && <PuntinoSenzaRete />}
            <span>{offline ? t('datiNonAggiornati') : t('dinuovoInLinea')}</span>
        </div>
    );
}
