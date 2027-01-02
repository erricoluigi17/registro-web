import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import teacherServizi from '../../messages/it/teacherServizi.json';
import shared from '../../messages/it/shared.json';
import { PannelloSemaforo } from '@/components/features/teacher/PannelloSemaforo';

// La campanella dice l'esito che la rotta ha dato, e lo dice DOPO averlo ricevuto.

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/teacher/modulistica',
}));

const ROTTA = '/api/teacher/modulistica/sollecito';
const classe = [
  { student_id: 'a1', nome: 'Uno', cognome: 'Prova', status: 'red', submission: null },
  { student_id: 'a2', nome: 'Due', cognome: 'Prova', status: 'red', submission: null },
];
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

let rispondi: () => Promise<Response>;
const rete = vi.fn<typeof fetch>((url) =>
  String(url) === ROTTA ? rispondi() : Promise.resolve(json(classe)),
);
const inviate = () => rete.mock.calls.filter(([url]) => String(url) === ROTTA);
const letture = () => rete.mock.calls.length - inviate().length;

beforeEach(() => {
  rete.mockClear();
  rispondi = async () => json({ esito: 'inviato' });
  vi.stubGlobal('fetch', rete);
});
afterEach(() => vi.unstubAllGlobals());

async function monta() {
  const onToast = vi.fn();
  render(
    <NextIntlClientProvider locale="it" messages={{ teacherServizi, shared }}>
      <PannelloSemaforo teacherId="t1" sezioni={['TEST']} sezione="TEST" moduli={[{ id: 'm1', title: 'Gita' }]} onSezione={() => {}} onToast={onToast} />
    </NextIntlClientProvider>,
  );
  const uno = await screen.findByRole('button', { name: 'Invia sollecito ai genitori di Uno' });
  const due = screen.getByRole('button', { name: 'Invia sollecito ai genitori di Due' });
  return { onToast, uno, due };
}

describe('semaforo consensi · il sollecito', () => {
  it('chiede l’invio una volta sola e dice «inviato» solo a risposta arrivata', async () => {
    let arriva!: (r: Response) => void;
    rispondi = () => new Promise((ok) => { arriva = ok; });
    const { onToast, uno, due } = await monta();

    fireEvent.click(uno);
    fireEvent.click(uno);
    expect(inviate()).toHaveLength(1);
    expect(JSON.parse(String(inviate()[0][1]?.body))).toEqual({ form_id: 'm1', student_id: 'a1' });
    expect(onToast).not.toHaveBeenCalled();
    expect(uno).toBeDisabled();
    expect(uno.querySelector('[data-attesa]')).not.toBeNull();
    expect(due).toBeEnabled();

    await act(async () => arriva(json({ esito: 'inviato' })));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Sollecito inviato ai genitori di Uno', 'fatto'));
    expect(uno).toBeDisabled(); // oggi non serve più
    expect(due).toBeEnabled();
  });

  it.each([
    ['gia_inviato', 'Già sollecitati oggi i genitori di Uno', 'nota', true],
    ['senza_account', 'Nessun account per i genitori di Uno: avvisali a voce', 'errore', false],
    ['notifiche_spente', 'La scuola ha spento questi solleciti nelle impostazioni', 'errore', false],
    ['qualcosa_di_nuovo', 'Sollecito non inviato. Riprova', 'errore', false],
  ])('esito «%s»', async (esito, testo, tono, spento) => {
    rispondi = async () => json({ esito });
    const { onToast, uno } = await monta();
    fireEvent.click(uno);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith(testo, tono));
    await waitFor(() => (spento ? expect(uno).toBeDisabled() : expect(uno).toBeEnabled()));
    expect(onToast).toHaveBeenCalledTimes(1);
  });

  it('già firmato: lo dice e ricarica l’elenco', async () => {
    rispondi = async () => json({ esito: 'gia_firmato' });
    const { onToast, uno } = await monta();
    const prima = letture();
    fireEvent.click(uno);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Modulo già compilato per Uno', 'nota'));
    await waitFor(() => expect(letture()).toBe(prima + 1));
  });

  it('un rifiuto con una ragione la dice', async () => {
    rispondi = async () => json({ error: 'x', codice: 'SOLLECITO_MODULO_NON_ASSEGNATO' }, 404);
    const { onToast, uno } = await monta();
    fireEvent.click(uno);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith(shared.erroreSollecitoModuloNonAssegnato, 'errore'));
  });

  it.each([
    ['rifiuto del server', async () => json({ error: 'x' }, 500)],
    ['rete staccata', () => Promise.reject(new TypeError('offline'))],
    ['risposta illeggibile', async () => new Response('<html>', { status: 200 })],
  ])('%s: non dice mai «inviato»', async (_caso, risposta) => {
    rispondi = risposta;
    const { onToast, uno } = await monta();
    fireEvent.click(uno);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Sollecito non inviato. Riprova', 'errore'));
    expect(onToast).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(uno).toBeEnabled());
  });
});
