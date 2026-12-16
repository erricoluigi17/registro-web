'use client';

import { useTranslations } from 'next-intl';
import { formatEuro } from '@/lib/format/valuta';
import { importoDellaVoce, proponiImporto, quantitaConveniente, type VoceListino } from '@/lib/pagamenti/listino-ticket';

/**
 * Il listino dei ticket mensa davanti a chi vende: le voci da toccare (`VociListino`) e, sotto i
 * campi, da dove viene l'importo (`NotaListino`). Li usano «Nuovo acquisto» e «Ticket mensa».
 *
 * Nessuno dei due scrive l'importo: lo propongono, e chi vende può correggerlo (decisione del
 * titolare, 15/12/2026). Per questo una cifra diversa dal listino si DICE e non si blocca.
 */

interface VociProps {
    listino: VoceListino[];
    /** `importo` è da scrivere solo se la voce toccata non è quella che il listino propone. */
    onScegli: (pezzi: number, importo: string | null) => void;
}

/** I pulsanti del listino: il ticket singolo e i pacchetti, col prezzo dell'intera voce. */
export function VociListino({ listino, onScegli }: VociProps) {
    const t = useTranslations('adminContabilita');
    if (listino.length === 0) return null;
    return (
        <div className="flex flex-wrap gap-2">
            {listino.map((v, i) => (
                <button key={`${v.pezzi}-${i}`} type="button" onClick={() => onScegli(v.pezzi, importoDellaVoce(listino, v))}
                    className="min-h-[44px] rounded-pill border-[1.5px] border-kidville-line bg-kidville-white px-3 py-1 font-maven text-xs text-kidville-green transition-colors hover:border-kidville-green">
                    {v.pezzi === 1
                        ? `${t('listinoSingolo')} · ${formatEuro(v.costo)}`
                        : `${v.label ? `${v.label} · ` : ''}${v.pezzi}${t('ticket_pz')} · ${formatEuro(v.costo)}`}
                </button>
            ))}
        </div>
    );
}

interface NotaProps {
    listino: VoceListino[];
    quantita: number;
    /** Ciò che è scritto nel campo, o `null` se chi vende sta seguendo il listino. `''` = svuotato. */
    importoScritto: string | null;
    onUsaListino: () => void;
}

/** Da dove viene l'importo, e l'avviso quando più ticket costano uguale o meno. */
export function NotaListino({ listino, quantita, importoScritto, onUsaListino }: NotaProps) {
    const t = useTranslations('adminContabilita');
    const proposta = proponiImporto(listino, quantita);
    // Svuotato vale come «non sto seguendo il listino»: il campo resta vuoto, e il pulsante lo riempie.
    const corretto = !!proposta && importoScritto !== null
        && (importoScritto.trim() === '' || Number(importoScritto) !== proposta.totale);
    const conviene = quantitaConveniente(listino, quantita);
    const dettaglio = proposta && [
        ...proposta.pacchetti.map((p) => `${p.volte} × ${p.label || `${p.pezzi}${t('ticket_pz')}`}`),
        ...(proposta.singoli > 0 ? [t('listinoSingoli', { n: proposta.singoli })] : []),
    ].join(' + ');
    return (
        <div className="space-y-2">
            {/* Regione «cortese», e SEMPRE montata: l'importo cambia mentre si scrive la quantità,
                e una regione che nasce insieme al suo testo spesso non viene annunciata. */}
            <div aria-live="polite" className="flex flex-wrap items-center gap-2 font-maven text-xs text-kidville-sub">
                {proposta && (
                    <span>
                        {corretto
                            ? t('listinoCorretto', { importo: formatEuro(proposta.totale) })
                            : t('listinoDa', { importo: formatEuro(proposta.totale), dettaglio: dettaglio ?? '' })}
                    </span>
                )}
                {corretto && (
                    <button type="button" onClick={onUsaListino}
                        className="min-h-[44px] rounded-pill border-[1.5px] border-kidville-line bg-kidville-white px-3 py-1 font-bold text-kidville-green transition-colors hover:border-kidville-green">
                        {t('listinoUsa')}
                    </button>
                )}
            </div>
            {proposta && conviene && (
                <p className="rounded-card bg-kidville-warn-soft px-3 py-2 font-maven text-xs text-kidville-warn-strong">
                    {t(conviene.totale < proposta.totale ? 'listinoConviene' : 'listinoUguale', {
                        quantita: conviene.quantita, totale: formatEuro(conviene.totale), attuali: quantita,
                    })}
                </p>
            )}
        </div>
    );
}
