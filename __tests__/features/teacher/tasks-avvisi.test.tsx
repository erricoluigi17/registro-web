import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Il tipo del messaggio di un'attività lo decide l'esito della richiesta: un rifiuto non è mai `fatto`. */
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }));
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: 'ut-1', role: 'educator', ready: true }),
}));

import { useTasks } from '@/components/features/teacher/tasks/useTasks';

let esitoPost = 200;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return new Response(JSON.stringify(esitoPost === 200 ? {} : { error: 'No' }), { status: esitoPost });
    const url = String(input);
    const corpo = url.includes('/api/tasks/meta') ? { staff: [], students: [], classes: [] } : url.includes('/api/tasks?') ? [] : {};
    return new Response(JSON.stringify(corpo), { status: 200 });
  }));
});

describe('useTasks: il tipo del messaggio', () => {
  it.each([[500, 'errore'], [200, 'fatto']] as const)('creazione con risposta %s → %s', async (stato, tipo) => {
    esitoPost = stato;
    const { result } = renderHook(() => useTasks());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.handleCreateTask({ titolo: 'Prova' } as never);
    });
    expect(result.current.showToast).not.toBeNull();
    expect(result.current.toastType).toBe(tipo);
  });
});
