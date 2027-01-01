import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from '@/components/ui/Modal';
import css from '@/components/ui/Modal.module.css';

// La finestra che si apre (consegna «il puntino»): il pannello sale e si raddrizza una volta sola,
// senza ritardare niente. La chiusura resta immediata.

const finestra = (open: boolean, testo = 'ciao', onClose = () => {}) => (
  <Modal open={open} onClose={onClose} title="Giustifica">
    <button>Primo</button>
    <span data-testid="testo">{testo}</span>
  </Modal>
);

// In jsdom React ascolta il nome col prefisso: si mandano tutti e due, il browser ne manda uno.
const finisce = (el: Element) => {
  fireEvent.animationEnd(el);
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true }));
};

describe('Modal: l’apertura', () => {
  it('all’apertura il pannello ha la classe d’entrata e il fuoco è già sul primo controllo', () => {
    render(finestra(true));
    expect(css.entra).toBeTruthy();
    expect(screen.getByRole('dialog')).toHaveClass('relative', css.entra);
    expect(screen.getByRole('button', { name: 'Primo' })).toHaveFocus();
  });

  it('finita l’animazione la classe non c’è più, e un aggiornamento non la fa ripartire', () => {
    const { rerender } = render(finestra(true));
    const pannello = screen.getByRole('dialog');
    finisce(pannello);
    expect(pannello).not.toHaveClass(css.entra);
    rerender(finestra(true, 'arrivati i dati'));
    expect(screen.getByRole('dialog')).toBe(pannello);
    expect(pannello).not.toHaveClass(css.entra);
  });

  it('un’animazione finita DENTRO la finestra non chiude l’entrata del pannello', () => {
    render(finestra(true));
    finisce(screen.getByTestId('testo'));
    expect(screen.getByRole('dialog')).toHaveClass(css.entra);
  });

  it('chiusa e riaperta, entra di nuovo', () => {
    const { rerender } = render(finestra(true));
    finisce(screen.getByRole('dialog'));
    rerender(finestra(false));
    rerender(finestra(true));
    expect(screen.getByRole('dialog')).toHaveClass(css.entra);
  });

  it('la chiusura toglie la finestra nello stesso giro, senza attese', () => {
    const onClose = vi.fn();
    const { rerender } = render(finestra(true, 'ciao', onClose));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(finestra(false, 'ciao', onClose));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('il foglio di stile muove solo transform e opacity, finisce senza transform e rispetta «riduci movimento»', () => {
    const foglio = readFileSync('src/components/ui/Modal.module.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocchi = [...foglio.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi.length).toBe(2);
    for (const b of blocchi)
      for (const [, prop] of b.matchAll(/[{;]\s*([\w-]+)\s*:/g)) expect(['transform', 'opacity']).toContain(prop);
    expect(foglio).toMatch(/100%\s*\{\s*transform:\s*none;/);
    // `forwards`/`both` lascerebbero un transform acceso: i menu `fixed` dentro la finestra si sposterebbero.
    expect(foglio).not.toMatch(/\b(forwards|both)\b/);
    expect(foglio).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/);
  });
});
