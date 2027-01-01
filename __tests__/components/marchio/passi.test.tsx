import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Passi } from '@/components/marchio/Passi';

const disegno = (c: HTMLElement) => c.querySelector('[data-passi]') as HTMLElement | null;
const stati = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-passo]')].map((e) => e.dataset.passo);
const spunte = (c: HTMLElement) => c.querySelectorAll('[data-passo-spunta]').length;
const puntino = (c: HTMLElement) => c.querySelector('[data-puntino]') as HTMLElement | null;

describe('Passi', () => {
  it('quattro passi: quattro cerchi, il primo è quello corrente e nessuno è spuntato', () => {
    const { container } = render(<Passi totale={4} corrente={0} />);
    expect(disegno(container)!.dataset.passi).toBe('cerchi');
    expect(stati(container)).toEqual(['corrente', 'dafare', 'dafare', 'dafare']);
    expect(spunte(container)).toBe(0);
    expect(puntino(container)!.closest('[data-passo]')!.getAttribute('data-passo')).toBe('corrente');
  });

  it('il disegno è muto per chi ascolta', () => {
    const { container } = render(<Passi totale={4} corrente={1} />);
    expect(disegno(container)!.getAttribute('aria-hidden')).toBe('true');
  });

  it('i passi precedenti hanno la spunta, e tornando indietro la spunta sparisce', () => {
    const { container, rerender } = render(<Passi totale={4} corrente={2} />);
    expect(stati(container)).toEqual(['fatto', 'fatto', 'corrente', 'dafare']);
    expect(spunte(container)).toBe(2);
    rerender(<Passi totale={4} corrente={1} />);
    expect(stati(container)).toEqual(['fatto', 'corrente', 'dafare', 'dafare']);
    expect(spunte(container)).toBe(1);
  });

  it('a modulo finito (corrente = totale) sono tutti spuntati e il puntino non c’è', () => {
    const { container } = render(<Passi totale={3} corrente={3} />);
    expect(stati(container)).toEqual(['fatto', 'fatto', 'fatto']);
    expect(puntino(container)).toBeNull();
  });

  it('il puntino salta solo quando si cambia passo, partendo da dove stava', () => {
    const { container, rerender } = render(<Passi totale={4} corrente={0} />);
    expect(puntino(container)!.style.getPropertyValue('--da')).toBe('');
    rerender(<Passi totale={4} corrente={1} />);
    expect(puntino(container)!.style.getPropertyValue('--da')).toBe('-48px');
    rerender(<Passi totale={4} corrente={1} />); // un ridisegno qualunque non lo rifà partire né lo ferma
    expect(puntino(container)!.style.getPropertyValue('--da')).toBe('-48px');
    rerender(<Passi totale={4} corrente={0} />);
    expect(puntino(container)!.style.getPropertyValue('--da')).toBe('48px');
  });

  it('sette passi: la barra, col puntino in punta', () => {
    const { container, rerender } = render(<Passi totale={7} corrente={0} />);
    expect(disegno(container)!.dataset.passi).toBe('barra');
    expect(disegno(container)!.getAttribute('aria-hidden')).toBe('true');
    expect(stati(container)).toEqual([]);
    expect(puntino(container)).not.toBeNull();
    rerender(<Passi totale={7} corrente={6} />);
    expect(puntino(container)).not.toBeNull();
  });

  it('sette passi con una barra propria: si usa quella; fino a sei si ignora', () => {
    const barra = <div data-barra-propria="" />;
    const lunga = render(<Passi totale={7} corrente={0} barra={barra} />);
    expect(lunga.container.querySelector('[data-barra-propria]')).not.toBeNull();
    const corta = render(<Passi totale={6} corrente={0} barra={barra} />);
    expect(corta.container.querySelector('[data-barra-propria]')).toBeNull();
    expect(stati(corta.container)).toHaveLength(6);
  });

  it('zero passi: non disegna niente e non divide per zero', () => {
    const { container } = render(<Passi totale={0} corrente={0} />);
    expect(container.innerHTML).toBe('');
  });

  it('il foglio di stile muove solo transform e opacity, e non lascia niente a fine corsa', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/components/marchio/Passi.module.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const fotogrammi = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)];
    expect(fotogrammi.length).toBeGreaterThanOrEqual(3);
    for (const [, corpo] of fotogrammi) {
      for (const [, prop] of corpo.matchAll(/(?:\{|;)\s*([a-z-]+)\s*:/g)) {
        expect(['transform', 'opacity']).toContain(prop);
      }
      expect(corpo).toMatch(/100%\s*\{\s*transform: none;/);
    }
    expect(css).not.toMatch(/\b(forwards|both)\b/);
    expect(css).toContain('prefers-reduced-motion');
  });
});
