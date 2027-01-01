import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEntrata } from '@/lib/marchio/use-entrata';

/** L'elenco entra all'apertura della pagina, una volta sola: mai quando si filtra o si aggiorna. */
describe('useEntrata', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const monta = (pronto: boolean) => renderHook(({ p }) => useEntrata(p), { initialProps: { p: pronto } });
  const passa = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('finché non è pronto non dà nessuna classe, per quanto aspetti', () => {
    const { result } = monta(false);
    passa(5000);
    expect(result.current).toBe('');
  });

  it('dà la classe già nel primo disegno pronto, e la toglie dopo 1 s', () => {
    const disegni: string[] = [];
    const { result, rerender } = renderHook(({ p }) => { const c = useEntrata(p); disegni.push(`${p}:${c !== ''}`); return c; }, { initialProps: { p: false } });
    passa(5000);
    rerender({ p: true });
    // Nessun disegno «pronto ma senza classe»: le righe lampeggerebbero prima di muoversi.
    expect(disegni).not.toContain('true:false');
    passa(999);
    expect(result.current).not.toBe('');
    passa(1);
    expect(result.current).toBe('');
  });

  it('non riparte: filtro, aggiornamento o riga nuova (pronto va e torna) restano senza classe', () => {
    const { result, rerender } = monta(true);
    passa(1000);
    rerender({ p: false });
    expect(result.current).toBe('');
    rerender({ p: true });
    expect(result.current).toBe('');
    passa(5000);
    expect(result.current).toBe('');
  });

  it('se pronto va e torna entro il secondo, il tempo non ricomincia', () => {
    const { result, rerender } = monta(true);
    passa(600);
    rerender({ p: false });
    rerender({ p: true });
    passa(400);
    expect(result.current).toBe('');
  });
});

describe('use-entrata.module.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/lib/marchio/use-entrata.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('muove solo le prime 8 righe', () => {
    const selettori = [...css.matchAll(/(\.entra[^{,]*)[{,]/g)].map((m) => m[1].trim());
    expect(selettori).toContain('.entra > *:nth-child(-n + 8)');
    for (const s of selettori) expect(s).toMatch(/^\.entra > \*:nth-child\((-n \+ 8|[2-8])\)$/);
  });

  it('dura 0,35 s, parte una riga ogni 0,04 s e finisce entro 0,65 s', () => {
    expect(css).toMatch(/animation:\s*\S+\s+0\.35s\s+linear\s+backwards/);
    const ritardi = [...css.matchAll(/nth-child\((\d)\)\s*\{\s*animation-delay:\s*([\d.]+)s/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(ritardi).toEqual([2, 3, 4, 5, 6, 7, 8].map((n) => [n, Number(((n - 1) * 0.04).toFixed(2))]));
  });

  it('tocca solo transform e opacity, e a fine corsa non lascia niente', () => {
    const blocchi = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi).toHaveLength(1);
    const proprieta = [...blocchi[0].matchAll(/\{([^{}]*)\}/g)].flatMap((m) => m[1].split(';').map((d) => d.split(':')[0].trim()).filter(Boolean));
    expect(proprieta.length).toBeGreaterThan(0);
    expect(proprieta.filter((p) => p !== 'transform' && p !== 'opacity')).toEqual([]);
    expect(blocchi[0]).toMatch(/100%\s*\{[^}]*transform:\s*none/);
    expect(css).toContain('translateY(12px)');
    expect(css).not.toMatch(/forwards|\bboth\b/);
  });

  it('con «riduci movimento» non si muove', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{[^@]*animation:\s*none/);
  });
});
