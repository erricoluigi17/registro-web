import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { renderHook } from '@testing-library/react';
import { useTimerSmontaggio } from '@/lib/hooks/use-timer-smontaggio';

describe('useTimerSmontaggio — nessun timer sopravvive alla schermata', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a schermata aperta il timer scatta, una volta, al suo tempo', () => {
    const fatto = vi.fn();
    const { result } = renderHook(() => useTimerSmontaggio());
    result.current(fatto, 2000);
    vi.advanceTimersByTime(1999);
    expect(fatto).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fatto).toHaveBeenCalledTimes(1);
  });

  it('chiusa la schermata, i timer in corso sono annullati tutti', () => {
    const uno = vi.fn();
    const due = vi.fn();
    const { result, unmount } = renderHook(() => useTimerSmontaggio());
    result.current(uno, 1000);
    result.current(due, 3000);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(uno).not.toHaveBeenCalled();
    expect(due).not.toHaveBeenCalled();
  });

  it('chiamato DOPO la chiusura (una risposta arrivata tardi) non accende niente', () => {
    const tardi = vi.fn();
    const { result, unmount } = renderHook(() => useTimerSmontaggio());
    const dopo = result.current;
    unmount();
    dopo(tardi, 1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('la funzione resta la stessa fra un disegno e l’altro (può stare fra le dipendenze)', () => {
    const { result, rerender } = renderHook(() => useTimerSmontaggio());
    const prima = result.current;
    rerender();
    expect(result.current).toBe(prima);
  });

  it('funziona anche in StrictMode, dove React smonta e rimonta subito', () => {
    const fatto = vi.fn();
    const { result } = renderHook(() => useTimerSmontaggio(), { wrapper: StrictMode });
    result.current(fatto, 500);
    vi.advanceTimersByTime(500);
    expect(fatto).toHaveBeenCalledTimes(1);
  });
});
