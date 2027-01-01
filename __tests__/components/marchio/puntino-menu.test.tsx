import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PuntinoMenu } from '@/components/marchio/PuntinoMenu';

// Il puntino giallo salta sulla voce toccata della barra in basso. È solo un disegno: non riceve
// tocchi, non cambia `aria-current` e, al montaggio, sta già al suo posto senza saltare.

const stub = vi.hoisted(() => ({ pathname: '/parent', params: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  usePathname: () => stub.pathname,
  useSearchParams: () => stub.params,
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}));
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: null, ruolo: 'segreteria', withUser: (h: string) => h }),
}));
vi.mock('@/components/features/admin/AdminMenuSheet', () => ({ AdminMenuSheet: () => null }));

import BottomNav from '@/components/features/parent/BottomNav';
import TeacherBottomNav from '@/components/features/teacher/TeacherBottomNav';
import { AdminBottomNav } from '@/components/features/admin/AdminBottomNav';

const anima = vi.fn((...argomenti: [Keyframe[], KeyframeAnimationOptions]) => {
  void argomenti;
  return { cancel: vi.fn(), pause: vi.fn(), play: vi.fn(), playState: 'running' } as unknown as Animation;
});
const puntino = () => document.querySelector<HTMLElement>('[data-puntino-menu]');
const riducoIlMovimento = (si: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: si && query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));

beforeEach(() => {
  anima.mockClear();
  HTMLElement.prototype.animate = anima as unknown as typeof HTMLElement.prototype.animate;
  stub.pathname = '/parent';
  riducoIlMovimento(false);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: {} }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

describe('PuntinoMenu', () => {
  it('al montaggio sta sulla sua voce, muto e fuori dai tocchi, senza saltare', () => {
    render(<PuntinoMenu indice={2} voci={5} />);
    expect(puntino()).toHaveAttribute('aria-hidden', 'true');
    expect(puntino()).toHaveClass('pointer-events-none');
    expect(puntino()).toHaveAttribute('data-voce', '2');
    expect(anima).not.toHaveBeenCalled();
  });

  it('da 0 a 2 un solo salto, ad arco, che finisce senza transform', () => {
    const { rerender } = render(<PuntinoMenu indice={0} voci={5} />);
    rerender(<PuntinoMenu indice={2} voci={5} />);
    rerender(<PuntinoMenu indice={2} voci={5} />);
    expect(anima).toHaveBeenCalledTimes(1);
    const [pose, opzioni] = anima.mock.calls[0];
    expect(opzioni.duration).toBe(370);
    expect(pose[0].transform).toBe('translate(-200.00%, 0.00px)');
    expect(pose[pose.length - 1]).toEqual({ transform: 'none' });
    // A metà strada è in alto.
    expect(String(pose[Math.round(pose.length / 2)].transform)).toMatch(/, -4\d\.\d\dpx\)$/);
    for (const posa of pose) expect(Object.keys(posa)).toEqual(['transform']);
  });

  it('con `null` non c’è, e quando torna non salta da un posto che non si vedeva', () => {
    const { rerender } = render(<PuntinoMenu indice={1} voci={5} />);
    rerender(<PuntinoMenu indice={null} voci={5} />);
    expect(puntino()).toBeNull();
    rerender(<PuntinoMenu indice={3} voci={5} />);
    expect(puntino()).toHaveAttribute('data-voce', '3');
    expect(anima).not.toHaveBeenCalled();
  });

  it('con «riduci movimento» cambia posto senza saltare', () => {
    riducoIlMovimento(true);
    const { rerender } = render(<PuntinoMenu indice={0} voci={5} />);
    rerender(<PuntinoMenu indice={4} voci={5} />);
    expect(puntino()).toHaveAttribute('data-voce', '4');
    expect(anima).not.toHaveBeenCalled();
  });
});

describe.each([
  ['genitore', BottomNav, '/parent', '/parent/avvisi', 2],
  ['insegnante', TeacherBottomNav, '/teacher', '/teacher/chat', 2],
  ['segreteria', AdminBottomNav, '/admin', '/admin/pagamenti', 2],
] as const)('la barra in basso — %s', (_, Barra, home, altra, voce) => {
  it('il puntino segue la voce accesa, con un solo salto, e `aria-current` resta com’è', () => {
    stub.pathname = home;
    const { rerender } = render(<Barra />);
    const nav = screen.getByRole('navigation');
    expect(puntino()).toHaveAttribute('data-voce', '0');
    // Accanto al <nav>, non dentro: i figli del <nav> restano le voci.
    expect(nav.contains(puntino())).toBe(false);
    expect(nav.children).toHaveLength(5);
    expect(anima).not.toHaveBeenCalled();

    stub.pathname = altra;
    rerender(<Barra />);
    expect(puntino()).toHaveAttribute('data-voce', String(voce));
    expect(anima).toHaveBeenCalledTimes(1);
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(nav.children[voce]).toHaveAttribute('aria-current', 'page');
  });

  it('il collegamento riceve il primo tocco anche mentre il puntino salta', () => {
    stub.pathname = home;
    const { rerender } = render(<Barra />);
    stub.pathname = altra;
    rerender(<Barra />);
    const collegamento = screen.getByRole('navigation').children[1] as HTMLElement;
    const toccato = vi.fn((e: Event) => e.preventDefault());
    collegamento.addEventListener('click', toccato);
    fireEvent.click(collegamento);
    expect(toccato).toHaveBeenCalledTimes(1);
    expect(puntino()).toHaveClass('pointer-events-none');
  });

  it('toccando «Menu» il puntino ci salta sopra', () => {
    stub.pathname = home;
    render(<Barra />);
    const nav = screen.getByRole('navigation');
    fireEvent.click(nav.children[4] as HTMLElement);
    expect(puntino()).toHaveAttribute('data-voce', '4');
    expect(anima).toHaveBeenCalled();
  });

  it('su una pagina che non è di nessuna voce il puntino non c’è', () => {
    stub.pathname = '/altrove';
    render(<Barra />);
    expect(puntino()).toBeNull();
  });
});
