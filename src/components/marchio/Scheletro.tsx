import css from './marchio.module.css';

/**
 * Un riquadro in attesa di dati, attraversato dalla fascia gialla. Altezza, larghezza e angoli si
 * danno con `className`; uno sfondo `bg-…` passato da fuori prende il posto di quello di base.
 */
export function Scheletro({ className = '' }: { className?: string }) {
  const sfondo = /(^|\s)bg-/.test(className) ? '' : 'bg-kidville-line';
  const posizione = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className) ? '' : 'relative';
  return (
    <span aria-hidden="true" data-attesa="" className={`block overflow-hidden ${posizione} ${sfondo} ${className}`}>
      <span className={css.fascia} />
    </span>
  );
}
