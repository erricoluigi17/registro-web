import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCresciuto } from '@/lib/marchio/use-cresciuto';
import css from '@/components/marchio/novita.module.css';
import { NotificationsPanel } from '@/components/features/shell/NotificationsPanel';
import { useBadgeChatNonLetti } from '@/components/features/chat/BadgeChatNonLetti';
import { azzeraChatNonLetti, impostaChatNonLettiDalServer, sequenzaChatNonLetti } from '@/components/features/chat/contatore-non-letti';
import shared from '../../../messages/it/shared.json';

// «Qualcosa di nuovo»: la campanella dondola e il numero cade SOLO quando il numero cresce. Che la
// pagina si sia appena caricata non è una novità.

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const finisce = (el: Element) => {
  fireEvent.animationEnd(el);
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true }));
};

afterEach(() => {
  cleanup();
  act(() => azzeraChatNonLetti());
  vi.unstubAllGlobals();
});

describe('useCresciuto', () => {
  const conta = (valori: (number | null)[]) => {
    const { result, rerender } = renderHook(({ n }) => useCresciuto(n), { initialProps: { n: valori[0] } });
    for (const n of valori.slice(1)) rerender({ n });
    return result.current;
  };

  it.each([
    ['la prima lettura', [null, 3], 0],
    ['un numero che sale', [3, 4], 1],
    ['uno che scende', [4, 2], 0],
    ['uno fermo', [4, 4], 0],
    ['una lettura fallita e poi riuscita con lo stesso numero', [3, null, 3], 0],
    ['una lettura fallita e poi riuscita con un numero più alto', [3, null, 5], 1],
    ['due salite', [0, 1, 2], 2],
  ])('%s', (_, valori, atteso) => {
    expect(conta(valori as (number | null)[])).toBe(atteso);
  });
});

describe('la campanella', () => {
  function monta(numeri: number[]) {
    let i = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, opzioni?: RequestInit) => {
      const n = opzioni?.method === 'PATCH' ? 0 : numeri[Math.min(i++, numeri.length - 1)];
      return { ok: true, status: 200, json: async () => ({ success: true, data: [], non_lette: n }) };
    }));
    return render(
      <NextIntlClientProvider locale="it" messages={{ shared }}>
        <NotificationsPanel area="parent" userId={null} />
      </NextIntlClientProvider>,
    );
  }
  const campanella = () => screen.getByRole('button', { name: /notific/i, expanded: undefined });
  const dondola = (c: Element) => c.querySelector(`.${css.dondola}`);
  const cade = (c: Element) => c.querySelector(`.${css.cade}`);
  // «Segna tutte lette» rifà la lettura: è il modo più diretto per farne una seconda.
  const rileggi = async () => {
    fireEvent.click(screen.getAllByRole('button')[0]);
    fireEvent.click(await screen.findByRole('button', { name: shared.segnaTutteLette }));
  };

  it('al caricamento, con tre non lette, non si muove niente', async () => {
    const { container } = monta([3]);
    await screen.findByText('3');
    expect(css.dondola && css.cade).toBeTruthy();
    expect(dondola(container)).toBeNull();
    expect(cade(container)).toBeNull();
  });

  it('se il numero cresce dondola e il numero cade, una volta; l’etichetta resta quella', async () => {
    const { container } = monta([3, 4]);
    await screen.findByText('3');
    await rileggi();
    await screen.findByText('4');
    expect(dondola(container)).not.toBeNull();
    expect(cade(container)).toHaveTextContent('4');
    expect(campanella()).toHaveAccessibleName(/4/);
    // Durano uguale: la fine del numero chiude il gesto di tutti e due.
    finisce(cade(container)!);
    expect(dondola(container)).toBeNull();
    expect(cade(container)).toBeNull();
  });

  it('se il numero scende non si muove', async () => {
    const { container } = monta([4, 2]);
    await screen.findByText('4');
    await rileggi();
    await screen.findByText('2');
    await waitFor(() => expect(dondola(container)).toBeNull());
    expect(cade(container)).toBeNull();
  });
});

describe('il numero dei messaggi sulla barra', () => {
  function Voce() {
    return <div>{useBadgeChatNonLetti((n) => `${n} non letti`).badge}</div>;
  }
  const arriva = (n: number) => act(() => impostaChatNonLettiDalServer(n, sequenzaChatNonLetti()));
  const badge = () => screen.getByTestId('badge-chat-non-letti');

  it('compare fermo alla prima lettura, cade quando cresce e poi si ferma', () => {
    render(<Voce />);
    arriva(2);
    expect(badge()).not.toHaveClass(css.cade);
    arriva(3);
    expect(badge()).toHaveClass(css.cade);
    expect(badge()).toHaveAttribute('aria-hidden', 'true');
    finisce(badge());
    expect(badge()).not.toHaveClass(css.cade);
  });

  it('sparito per una lettura mancata e tornato uguale, non ricade', () => {
    render(<Voce />);
    arriva(2);
    arriva(3);
    finisce(badge());
    act(() => azzeraChatNonLetti());
    arriva(3);
    expect(badge()).not.toHaveClass(css.cade);
  });
});

describe('il foglio di stile delle novità', () => {
  it('muove solo transform e opacity, finisce senza transform e rispetta «riduci movimento»', () => {
    const foglio = readFileSync('src/components/marchio/novita.module.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocchi = [...foglio.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi.length).toBe(2);
    for (const b of blocchi) {
      for (const [, prop] of b.matchAll(/[{;]\s*([\w-]+)\s*:/g)) expect(['transform', 'opacity']).toContain(prop);
      expect(b).toMatch(/100%[^{]*\{\s*transform:\s*none;|100%\s*\{\s*transform:\s*none;/);
    }
    expect(foglio).not.toMatch(/\b(forwards|both)\b/);
    expect(foglio).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/);
  });
});
