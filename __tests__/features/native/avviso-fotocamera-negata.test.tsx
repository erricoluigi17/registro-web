import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

/**
 * Con CAMERA dichiarato nel manifest (app Android 1.3) lo scatto chiede il permesso a runtime e, se la persona
 * lo nega, il plugin rifiuta: senza un messaggio il bottone «Scatta foto» sembrerebbe rotto. Qui si prova che il
 * messaggio compare SOLO su Android e SOLO per il permesso negato, e che l'host riceve comunque il suo `onErrore`.
 */

vi.mock('@/lib/native/camera', () => ({
  fotocameraNativaDisponibile: vi.fn(() => true),
  scegliFotoNativa: vi.fn(),
}));
const piattaforma = vi.fn(() => 'android');
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => piattaforma() } }));

import { ScattaFotoButton } from '@/components/features/native/ScattaFotoButton';
import { scegliFotoNativa } from '@/lib/native/camera';

const mockScegli = vi.mocked(scegliFotoNativa);

function rifiuta(codice: 'permesso_negato' | 'errore') {
  mockScegli.mockImplementation(async opts => {
    opts?.onErrore?.(codice);
    return [];
  });
}

describe('avviso «fotocamera non consentita» (solo Android)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    piattaforma.mockReturnValue('android');
  });
  afterEach(() => cleanup());

  it('Android + permesso negato: compare la spiegazione, e l’host riceve il suo onErrore', async () => {
    rifiuta('permesso_negato');
    const onErrore = vi.fn();
    render(<ScattaFotoButton onFile={vi.fn()} onErrore={onErrore} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    const avviso = await screen.findByRole('alert');
    expect(avviso.textContent).toMatch(/impostazioni/i);
    expect(onErrore).toHaveBeenCalledWith('permesso_negato');
  });

  it('si può chiudere', async () => {
    rifiuta('permesso_negato');
    render(<ScattaFotoButton onFile={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Chiudi' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('iOS: nessun messaggio (la storia di quel permesso è un’altra)', async () => {
    piattaforma.mockReturnValue('ios');
    rifiuta('permesso_negato');
    render(<ScattaFotoButton onFile={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    await waitFor(() => expect(mockScegli).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Android ma errore diverso dal permesso: nessun messaggio sul permesso', async () => {
    rifiuta('errore');
    render(<ScattaFotoButton onFile={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    await waitFor(() => expect(mockScegli).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('un nuovo tentativo riuscito toglie il messaggio', async () => {
    rifiuta('permesso_negato');
    render(<ScattaFotoButton onFile={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    await screen.findByRole('alert');
    mockScegli.mockResolvedValue([]);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('posizione dell’avviso', () => {
  it('sta sopra la barra in basso: bottom calcolato sull’altezza della bottom nav', async () => {
    piattaforma.mockReturnValue('android');
    rifiuta('permesso_negato');
    render(<ScattaFotoButton onFile={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Scatta foto'));
    const avviso = await screen.findByRole('alert');
    expect(avviso.getAttribute('style')).toContain('--kv-bottomnav-h');
    cleanup();
  });
});
