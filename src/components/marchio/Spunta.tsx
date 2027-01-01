import css from './marchio.module.css';

/**
 * Il puntino giallo arriva e diventa una spunta, del colore del testo. Va montata solo quando il
 * server ha confermato. È muta: il significato lo dice chi la usa.
 */
export function Spunta({ size = 20, stroke = 3.4, className }: { size?: number; stroke?: number; className?: string }) {
  return (
    <span aria-hidden="true" data-spunta="" className={`${css.spunta} ${className ?? ''}`} style={{ width: size, height: size }}>
      <svg className={css.segno} viewBox="0 0 24 24" fill="none">
        <path d="M4.5 13 L9 19.5 L20 4.5" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className={css.goccia} />
    </span>
  );
}
