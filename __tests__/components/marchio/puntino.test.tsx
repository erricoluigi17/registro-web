import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { Puntini } from '@/components/marchio/Puntini';
import { Scheletro } from '@/components/marchio/Scheletro';
import { Spunta } from '@/components/marchio/Spunta';
import { SaveCheck } from '@/components/ui/SaveConfirmation';
import shared from '../../../messages/it/shared.json';

describe('i pezzi del puntino', () => {
  it('Puntini: tre punti, muti, riconoscibili come attesa', () => {
    const { container } = render(<Puntini className="text-white" />);
    const radice = container.firstElementChild as HTMLElement;
    expect(radice.children).toHaveLength(3);
    expect(radice).toHaveAttribute('aria-hidden', 'true');
    expect(radice).toHaveAttribute('data-attesa');
    expect(radice).toHaveClass('text-white');
  });

  it('Scheletro: nessun testo, misure da chi lo usa, sfondo suo solo se non gliene danno uno', () => {
    const { container } = render(<><Scheletro className="h-10 w-full rounded-xl" /><Scheletro className="h-3 bg-kidville-yellow-soft" /></>);
    const [a, b] = Array.from(container.children) as HTMLElement[];
    expect(a).toHaveTextContent('');
    expect(a).toHaveAttribute('data-attesa');
    expect(a).toHaveAttribute('aria-hidden', 'true');
    expect(a).toHaveClass('h-10', 'rounded-xl', 'bg-kidville-line');
    expect(b).not.toHaveClass('bg-kidville-line');
  });

  it('Spunta: muta e grande quanto chiesto', () => {
    const { container } = render(<Spunta size={31} />);
    const radice = container.firstElementChild as HTMLElement;
    expect(radice).toHaveAttribute('aria-hidden', 'true');
    expect(radice.style.width).toBe('31px');
  });

  it('SaveCheck: stesso ruolo e stesso nome di prima, con la spunta di marchio', () => {
    const { container } = render(
      <NextIntlClientProvider locale="it" messages={{ shared }}><SaveCheck size={18} className="text-kidville-success" /></NextIntlClientProvider>,
    );
    expect(screen.getByRole('img', { name: shared.salvato })).toHaveClass('text-kidville-success');
    expect(container.querySelector('[data-spunta]')).not.toBeNull();
  });

  it('il foglio di stile muove solo transform e opacity, e con «riduci movimento» sta fermo', () => {
    const css = readFileSync('src/components/marchio/marchio.module.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocchi = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi.length).toBeGreaterThanOrEqual(3);
    for (const b of blocchi)
      for (const [, prop] of b.matchAll(/[{;]\s*([\w-]+)\s*:/g)) expect(['transform', 'opacity', 'animation-timing-function']).toContain(prop);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/);
  });
});
