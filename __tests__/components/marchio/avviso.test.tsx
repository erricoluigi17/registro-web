import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avviso } from '@/components/marchio/Avviso';

const segni = () => ({
  spunta: document.querySelector('[data-spunta]'),
  errore: document.querySelector('[data-segnale="errore"]'),
  nota: document.querySelector('[data-segnale="nota"]'),
});

describe('Avviso, il messaggio a comparsa', () => {
  it('fatto: si annuncia con status e ha la spunta', () => {
    render(<Avviso messaggio="Salvato" tipo="fatto" />);
    const radice = screen.getByRole('status');
    expect(radice).toHaveTextContent('Salvato');
    expect(radice).toHaveClass('bg-kidville-green');
    expect(segni().spunta).not.toBeNull();
    expect(segni().errore).toBeNull();
  });

  it('errore: si annuncia con alert, è rosso, ha il «!» e MAI la spunta', () => {
    render(<Avviso messaggio="Non salvato" tipo="errore" />);
    const radice = screen.getByRole('alert');
    expect(radice).toHaveClass('bg-kidville-error');
    expect(radice).toHaveTextContent(/^Non salvato$/);
    expect(segni().errore).not.toBeNull();
    expect(segni().errore).toHaveAttribute('aria-hidden', 'true');
    expect(segni().spunta).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('nota: status, verde, col solo puntino', () => {
    render(<Avviso messaggio="Cerco i moduli…" tipo="nota" />);
    expect(screen.getByRole('status')).toHaveClass('bg-kidville-green');
    expect(segni().nota).toHaveAttribute('aria-hidden', 'true');
    expect(segni().spunta).toBeNull();
    expect(segni().errore).toBeNull();
  });

  it('senza messaggio non c’è niente', () => {
    const { container, rerender } = render(<Avviso messaggio={null} tipo="fatto" />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Avviso messaggio="" tipo="errore" />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it('quando il tipo cambia il nodo è nuovo: un errore dopo un «cerco…» viene annunciato', () => {
    const { rerender } = render(<Avviso messaggio="Cerco" tipo="nota" />);
    const prima = screen.getByRole('status');
    rerender(<Avviso messaggio="Non riuscito" tipo="errore" />);
    expect(screen.getByRole('alert')).not.toBe(prima);
  });

  it('sta nel body, sopra le finestre, e non intercetta i tocchi', () => {
    const { container } = render(<Avviso messaggio="Salvato" tipo="fatto" />);
    const posto = screen.getByRole('status').parentElement as HTMLElement;
    expect(container).toBeEmptyDOMElement();
    expect(posto.parentElement).toBe(document.body);
    expect(posto).toHaveClass('fixed', 'z-[130]', 'pointer-events-none');
  });

  it('il tipo è obbligatorio (lo controlla `tsc`)', () => {
    // @ts-expect-error — un messaggio senza tipo non deve compilare
    const senzaTipo = <Avviso messaggio="x" />;
    expect(senzaTipo).toBeTruthy();
  });

  it('il foglio di stile muove solo transform e opacity, e con «riduci movimento» sta fermo', () => {
    const css = readFileSync('src/components/marchio/Avviso.module.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocchi = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi.length).toBeGreaterThanOrEqual(2);
    for (const b of blocchi)
      for (const [, prop] of b.matchAll(/[{;]\s*([\w-]+)\s*:/g)) expect(['transform', 'opacity']).toContain(prop);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/);
    expect(css).not.toMatch(/animation[^;]*(forwards|both)/);
  });

  it('toglie il simbolo in testa al testo: lo dice già l\'icona', () => {
    for (const [dentro, fuori] of [['✅ Salvato', 'Salvato'], ['⚠️ Non salvato', 'Non salvato'], ['❌  Errore: 3 ✓', 'Errore: 3 ✓'], ['Salvato', 'Salvato']]) {
      const { unmount } = render(<Avviso messaggio={dentro} tipo="nota" />);
      expect(screen.getByRole('status').textContent).toBe(fuori);
      unmount();
    }
  });
});
