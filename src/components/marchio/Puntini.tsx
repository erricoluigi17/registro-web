import css from './marchio.module.css';

/**
 * Tre puntini che saltano, al posto di una rotellina. Prendono colore e grandezza dal testo
 * attorno (`currentColor`, `em`). Sono muti: l'attesa la dice il testo, o `aria-busy`.
 */
export function Puntini({ className }: { className?: string }) {
  return <span aria-hidden="true" data-attesa="" className={`${css.puntini} ${className ?? ''}`}><span /><span /><span /></span>;
}
