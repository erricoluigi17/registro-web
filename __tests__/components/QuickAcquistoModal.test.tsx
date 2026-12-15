import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QuickAcquistoModal } from '@/components/features/admin/pagamenti/QuickAcquistoModal';

vi.mock('@/components/features/admin/pagamenti/FatturaButton', () => ({
  FatturaButton: () => <span data-testid="fattura-button" />,
}));

const oggi = new Date().toISOString().slice(0, 10);
const alunno = { id: 'a1', nome: 'Mario', cognome: 'Rossi', classe_sezione: '1A' };
const categoria = { id: 'c1', nome: 'Gita', slug: 'gita' };

function mockFetch(posted: unknown[]) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    if (init?.method === 'POST' && u === '/api/pagamenti') {
      posted.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ success: true, data: { id: 'nuovo', fattura_stato: 'non_richiesta' } }) };
    }
    if (init?.method === 'POST' && u === '/api/pagamenti/incassi') {
      return { ok: true, json: async () => ({ success: true }) };
    }
    if (u.startsWith('/api/pagamenti?')) {
      // esiste già un pagamento identico per importo con scadenza vicina
      return { ok: true, json: async () => ({ success: true, data: [{ id: 'vecchio', importo: 25, scadenza: oggi, descrizione: 'Gita Zoo', stato: 'da_pagare' }] }) };
    }
    return { ok: true, json: async () => ({ success: true, data: [] }) };
  });
}

describe('QuickAcquistoModal — anti-duplicato', () => {
  const posted: unknown[] = [];
  beforeEach(() => {
    posted.length = 0;
    vi.stubGlobal('fetch', mockFetch(posted));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('al primo submit con possibile duplicato NON crea e chiede conferma esplicita', async () => {
    render(<QuickAcquistoModal alunno={alunno} categoria={categoria} userId="u1" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /Registra acquisto/ }));
    await waitFor(() => expect(screen.getByText(/possibile duplicato/i)).toBeInTheDocument());
    expect(posted).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Conferma comunque/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
  });

  it('warning contanti presente quando "già pagato" è attivo col metodo di default', () => {
    render(<QuickAcquistoModal alunno={alunno} categoria={categoria} userId="u1" onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByText(/non sarà detraibile/i)).toBeInTheDocument();
  });
});

describe('QuickAcquistoModal — la sede scelta (P2a, più sedi accorpate)', () => {
  const posted: unknown[] = [];
  beforeEach(() => {
    posted.length = 0;
    vi.stubGlobal('fetch', mockFetch(posted));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('con `sedeNome` il riepilogo dice la sede, e la POST porta la sede scelta', async () => {
    render(<QuickAcquistoModal alunno={alunno} categoria={categoria} userId="u1" scuolaId="sede-a" sedeNome="Kidville Aversa" onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByTestId('quick-sede')).toHaveTextContent('Sede: Kidville Aversa');
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: /Registra acquisto/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect((posted[0] as { scuola_id?: string }).scuola_id).toBe('sede-a');
  });

  it('senza `sedeNome` (una sede sola) il riepilogo resta com\'era', () => {
    render(<QuickAcquistoModal alunno={alunno} categoria={categoria} userId="u1" scuolaId="s1" onClose={() => {}} onDone={() => {}} />);
    // Presenza prima: il riepilogo c'è, con la classe e la categoria.
    expect(screen.getByText(/1A · /)).toBeInTheDocument();
    expect(screen.queryByTestId('quick-sede')).toBeNull();
  });
});

// ─── CATEGORIA MENSA: L'ACQUISTO È UNA RICARICA DI TICKET ─────────────────────
// Segnalazione del 14/12/2026: dal filtro «Mensa» di contabilità, «Nuovo acquisto»
// creava una voce e il suo incasso (`POST /api/pagamenti` + `/incassi`) ma NON
// accreditava pasti al bambino — a Giugliano 355 voci in tre mesi, quasi tutte da
// 4,00 € in contanti. In Mensa la finestra deve registrare una RICARICA: la route
// `/api/pagamenti/ticket` scrive pagamento, incasso e saldo nella stessa transazione.
describe('QuickAcquistoModal — in categoria Mensa registra una ricarica di ticket', () => {
  const mensa = { id: 'c-mensa', nome: 'Mensa', slug: 'mensa' };
  type Chiamata = { url: string; method: string; body: Record<string, unknown> | null };
  type Risposta = { status: number; body: unknown };
  let chiamate: Chiamata[] = [];

  /** Le risposte della ricarica si consumano in ordine: la prima alla prima POST, e così via. */
  function fetchMensa(risposteTicket: Risposta[]) {
    const coda = [...risposteTicket];
    return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      chiamate.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === 'POST' && u === '/api/pagamenti/ticket') {
        const r = coda.shift() ?? { status: 500, body: { error: 'risposta non prevista dal test' } };
        return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });
  }
  const ricaricaOk = (saldo: number): Risposta => ({
    status: 201,
    body: { success: true, data: { saldo_ticket: saldo, pagamento_id: 'pag-ricarica', incasso_registrato: true } },
  });
  const ricariche = () => chiamate.filter((c) => c.method === 'POST' && c.url === '/api/pagamenti/ticket');
  const oggiRoma = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' });

  beforeEach(() => { chiamate = []; });
  afterEach(() => vi.unstubAllGlobals());

  const apri = () =>
    render(<QuickAcquistoModal alunno={alunno} categoria={mensa} userId="u1" scuolaId="sede-a" onClose={() => {}} onDone={() => {}} />);

  it('un ticket: parte la ricarica con pezzi e costo, e NON nasce una voce su /api/pagamenti', async () => {
    vi.stubGlobal('fetch', fetchMensa([ricaricaOk(3)]));
    apri();
    // Il numero di ticket parte da 1: è il caso della segnalazione (il ticket singolo).
    expect(screen.getByLabelText('Numero di ticket')).toHaveValue(1);
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));

    await waitFor(() => expect(screen.getByText('Ricarica registrata: il saldo è di 3 pasti.')).toBeInTheDocument());
    expect(ricariche()).toHaveLength(1);
    expect(ricariche()[0].body).toEqual({
      alunno_id: 'a1', pezzi: 1, costo: 4, metodo: 'contanti', giorno_competenza: oggiRoma,
    });
    // Né la voce «a mano», né il suo incasso, né la ricerca dei gemelli: una chiamata sola.
    expect(chiamate.filter((c) => c.url === '/api/pagamenti' || c.url === '/api/pagamenti/incassi')).toEqual([]);
    expect(chiamate.filter((c) => c.url.startsWith('/api/pagamenti?'))).toEqual([]);
    // La fattura si chiede sulla voce creata dalla ricarica.
    expect(screen.getByTestId('fattura-button')).toBeInTheDocument();
  });

  it('più ticket: i pezzi sono quelli scritti e il costo è l’importo TOTALE', async () => {
    vi.stubGlobal('fetch', fetchMensa([ricaricaOk(20)]));
    apri();
    fireEvent.change(screen.getByLabelText('Numero di ticket'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Metodo di pagamento'), { target: { value: 'bonifico' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));

    await waitFor(() => expect(ricariche()).toHaveLength(1));
    expect(ricariche()[0].body).toMatchObject({ pezzi: 20, costo: 60, metodo: 'bonifico' });
    await waitFor(() => expect(screen.getByText('Ricarica registrata: il saldo è di 20 pasti.')).toBeInTheDocument());
  });

  it('un solo pasto sul saldo si dice al singolare', async () => {
    vi.stubGlobal('fetch', fetchMensa([ricaricaOk(1)]));
    apri();
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));
    await waitFor(() => expect(screen.getByText('Ricarica registrata: il saldo è di 1 pasto.')).toBeInTheDocument());
  });

  it('non offre «obbligatorio», «acconti», «già pagato» né la descrizione: un ticket si paga quando si compra', () => {
    vi.stubGlobal('fetch', fetchMensa([]));
    apri();
    // Presenza prima: la finestra è quella della ricarica.
    expect(screen.getByRole('heading', { name: /Ricarica ticket mensa/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Numero di ticket')).toBeInTheDocument();
    expect(screen.getByLabelText('Metodo di pagamento')).toBeInTheDocument();
    expect(screen.queryByText(/Pagamento obbligatorio/)).toBeNull();
    expect(screen.queryByText(/Dividi in acconti/)).toBeNull();
    expect(screen.queryByText(/Già pagato/)).toBeNull();
    expect(screen.queryByLabelText('Descrizione')).toBeNull();
  });

  it('ricarica già registrata nel giorno (409): chiede una seconda conferma e la rimanda al server', async () => {
    vi.stubGlobal('fetch', fetchMensa([
      {
        status: 409,
        body: {
          error: 'Oggi a questo bambino è già stata registrata una ricarica.',
          codice: 'TICKET_RICARICA_DUPLICATA',
          precedente: { creato_il: `${oggiRoma}T08:15:00.000Z`, pezzi: 1, importo: 4 },
        },
      },
      ricaricaOk(2),
    ]));
    apri();
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/già una ricarica/));
    expect(ricariche()).toHaveLength(1);
    expect(ricariche()[0].body).not.toHaveProperty('conferma_duplicato');
    // Nessun esito di successo finché l'operatrice non conferma.
    expect(screen.queryByText(/Ricarica registrata/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Conferma comunque' }));
    await waitFor(() => expect(ricariche()).toHaveLength(2));
    expect(ricariche()[1].body).toMatchObject({ pezzi: 1, costo: 4, conferma_duplicato: 'gia_ricaricato_oggi' });
    await waitFor(() => expect(screen.getByText('Ricarica registrata: il saldo è di 2 pasti.')).toBeInTheDocument());
  });

  it('numero di ticket non intero o minore di 1 → si ferma prima di chiamare il server', async () => {
    vi.stubGlobal('fetch', fetchMensa([ricaricaOk(1)]));
    apri();
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Numero di ticket'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Inserisci un numero intero di ticket, almeno 1'));
    fireEvent.change(screen.getByLabelText('Numero di ticket'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Inserisci un numero intero di ticket, almeno 1'));
    expect(ricariche()).toHaveLength(0);
  });

  it('il server rifiuta la ricarica → il messaggio si vede e NON compare l’esito di successo', async () => {
    vi.stubGlobal('fetch', fetchMensa([
      { status: 400, body: { error: 'Dati della ricarica non validi', codice: 'TICKET_RICARICA_NON_VALIDA' } },
    ]));
    apri();
    fireEvent.change(screen.getByLabelText('Importo totale (€)'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registra ricarica' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('I dati della ricarica non sono validi: controlla pezzi, costo e metodo.'),
    );
    expect(screen.queryByText(/Ricarica registrata/)).toBeNull();
    expect(screen.queryByTestId('fattura-button')).toBeNull();
  });
});

describe('QuickAcquistoModal — le altre categorie restano un acquisto', () => {
  const posted: unknown[] = [];
  beforeEach(() => {
    posted.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'POST') posted.push({ url: u, body: JSON.parse(String(init.body)) });
      if (init?.method === 'POST' && u === '/api/pagamenti') {
        return { ok: true, json: async () => ({ success: true, data: { id: 'nuovo', fattura_stato: 'non_richiesta' } }) };
      }
      return { ok: true, json: async () => ({ success: true, data: [] }) };
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('Gita: titolo «Nuovo acquisto», voce su /api/pagamenti e incasso — nessuna ricarica di ticket', async () => {
    render(<QuickAcquistoModal alunno={alunno} categoria={categoria} userId="u1" onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByRole('heading', { name: /Nuovo acquisto/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Numero di ticket')).toBeNull();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /Registra acquisto/ }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect((posted as { url: string }[]).map((p) => p.url)).toEqual(['/api/pagamenti', '/api/pagamenti/incassi']);
  });
});
