/**
 * @vitest-environment jsdom
 *
 * La scheda «Timbratura» della home dell'insegnante. Il lettore QR è un finto che espone le sue proprietà
 * (`attivo`, `onCodice`, `onNonDisponibile`): qui si prova la scheda, non la fotocamera (`lettore-qr.test.tsx`).
 *
 * Quello che si prova, e perché: sede spenta = niente scheda; i cinque stati della giornata dicono la cosa giusta;
 * l'informativa blocca la timbratura finché non si preme «Ho letto»; senza rete l'esito dice «non registrata» e non
 * c'è un falso «fatto»; il doppio tocco fa UNA richiesta; dopo un codice scaduto il campo si svuota e il lettore si
 * può riaccendere (spento e poi acceso) senza uscire dalla scheda; `onNonDisponibile` ripetuto non cancella le cifre.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  lettore: null as null | { attivo: boolean; onCodice: (c: string) => void; onNonDisponibile: (m: string) => void },
  visibilita: null as null | ((c: { primoPiano: boolean; ripresa: boolean; nascostaDaMs: number }) => void),
}))

// Il ritorno in primo piano lo si comanda a mano: qui si prova cosa fa la scheda, non come lo rileva il browser.
vi.mock('@/lib/hooks/visibilita-pagina', () => ({
  osservaVisibilita: (cb: (c: { primoPiano: boolean; ripresa: boolean; nascostaDaMs: number }) => void) => {
    h.visibilita = cb
    return () => {
      h.visibilita = null
    }
  },
}))

vi.mock('@/lib/logging/client', () => ({
  logClient: vi.fn(),
  nomeErrore: (e: unknown) => (e as { name?: string } | null)?.name ?? 'ignoto',
}))
vi.mock('@/components/features/teacher/LettoreQr', () => ({
  LettoreQr: (p: { attivo: boolean; onCodice: (c: string) => void; onNonDisponibile: (m: string) => void }) => {
    h.lettore = p
    return <div data-testid="lettore" data-attivo={String(p.attivo)} />
  },
}))

import { SchedaTimbratura } from '@/components/features/teacher/SchedaTimbratura'

const CODICE_QR = 'AbCdEfGh01234567'
const VISTA = { versione: '2026-12', vista: true }
const base = {
  attiva: true,
  inProva: false,
  informativa: VISTA,
  turno: { inizio: '08:00', fine: '16:00' },
  oraAttesa: '08:00',
  prossimo: 'entrata',
  entrataMancante: false,
  timbrature: [],
}

type Oggi = Record<string, unknown>
let oggi: Oggi
let letture: number
let risposta: (corpo: unknown, url: string) => Response | Promise<Response>
let chiamatePost: Array<{ url: string; corpo: Record<string, unknown> }>

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  // L'ora attesa è le 8:00: con l'orologio vero i test cambierebbero esito a seconda di quando girano (entrata molto tarda).
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T06:30:00Z') })
  oggi = { ...base }
  h.visibilita = null
  letture = 0
  chiamatePost = []
  h.lettore = null
  risposta = () => json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: false }, 201)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        chiamatePost.push({ url, corpo: JSON.parse(String(init.body)) })
        return risposta(JSON.parse(String(init.body)), url)
      }
      letture++
      return json(oggi)
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const monta = async () => {
  const r = render(<SchedaTimbratura />)
  await act(async () => {})
  return r
}
const apriLettore = async () => {
  await monta()
  fireEvent.click(await screen.findByRole('button', { name: /Timbra l’(entrata|uscita)/ }))
}

describe('SchedaTimbratura', () => {
  it('sede spenta: la scheda non compare', async () => {
    oggi = { attiva: false }
    const { container } = await monta()
    expect(container).toBeEmptyDOMElement()
  })

  it('entrata da timbrare: un pulsante grande, nessun’altra azione', async () => {
    await monta()
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Timbra l’uscita' })).not.toBeInTheDocument()
    expect(screen.getByText('Turno di oggi: 08:00–16:00')).toBeInTheDocument()
  })

  it('dopo l’entrata tocca all’uscita, e si vede cosa è già stato timbrato', async () => {
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' }] }
    await monta()
    expect(await screen.findByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
    expect(screen.getByText('Entrata 7:58 · Aversa')).toBeInTheDocument()
  })

  it('giornata completa: nessun pulsante di timbratura, un messaggio chiaro', async () => {
    oggi = {
      ...base,
      prossimo: null,
      timbrature: [
        { verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' },
        { verso: 'uscita', avvenutaIl: '2026-11-10T15:02:00Z', sedeNome: 'Aversa' },
      ],
    }
    await monta()
    expect(await screen.findByText('Per oggi hai finito: entrata e uscita sono registrate.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Timbra/ })).not.toBeInTheDocument()
  })

  it('entrata mancante: lo dice e propone l’uscita, mai un’entrata', async () => {
    oggi = { ...base, prossimo: 'uscita', entrataMancante: true }
    await monta()
    expect(await screen.findByText(/Non risulta la tua entrata di oggi/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Timbra l’entrata' })).not.toBeInTheDocument()
  })

  it('informativa non letta: si mostra, non si può timbrare, «Ho letto» la registra e ricarica la scheda', async () => {
    oggi = { ...base, informativa: { versione: '2026-12', vista: false } }
    risposta = () => {
      oggi = { ...base }
      return json({ vista: true, versione: '2026-12' })
    }
    await monta()
    expect(await screen.findByText(/Cosa NON si registra/)).toBeInTheDocument()
    expect(screen.getByText(/La fotocamera serve solo a leggere il QR/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Timbra/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ho letto' }))
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
    expect(chiamatePost).toEqual([{ url: '/api/teacher/timbrature/informativa', corpo: { versione: '2026-12' } }])
  })

  it('il tocco apre il lettore QR, con sotto «Scrivi il codice»', async () => {
    await apriLettore()
    expect(screen.getByTestId('lettore')).toHaveAttribute('data-attivo', 'true')
    expect(screen.getByRole('button', { name: 'Scrivi il codice' })).toBeInTheDocument()
  })

  it('QR letto: una richiesta con il codice di 16 caratteri e l’esito «Entrata registrata alle 7:58 · Aversa»', async () => {
    await apriLettore()
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:58 · Aversa')).toBeInTheDocument()
    expect(chiamatePost).toEqual([
      { url: '/api/teacher/timbrature', corpo: { verso: 'entrata', canale: 'qr', codice: CODICE_QR } },
    ])
    // Nessuna ora dal telefono nel corpo.
    expect(Object.keys(chiamatePost[0].corpo).sort()).toEqual(['canale', 'codice', 'verso'])
    expect(letture).toBe(2) // la scheda si ricarica dopo la timbratura
  })

  it('doppio tocco con rete lenta: UNA sola richiesta', async () => {
    let sblocca!: (r: Response) => void
    risposta = () => new Promise<Response>((ok) => { sblocca = ok })
    await apriLettore()
    await act(async () => {
      h.lettore!.onCodice(CODICE_QR)
      h.lettore!.onCodice(CODICE_QR)
    })
    expect(chiamatePost).toHaveLength(1)
    await act(async () => sblocca(json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: false }, 201)))
    expect(await screen.findByText(/Entrata registrata alle 7:58/)).toBeInTheDocument()
  })

  it('doppio tocco già registrato dal server: lo dice, non finge un’entrata nuova', async () => {
    risposta = () => json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: true }, 201)
    await apriLettore()
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText('L’entrata era già registrata alle 7:58 · Aversa')).toBeInTheDocument()
  })

  it('errore di rete durante l’invio: non si sa se è arrivata, quindi si rilegge; se non c’è, «Non so se è stata registrata», mai un falso «fatto»', async () => {
    risposta = () => { throw new TypeError('Failed to fetch') }
    await apriLettore()
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText('Non so se è stata registrata. Riprova: non si duplica.')).toBeInTheDocument()
    expect(screen.queryByText(/registrata alle/)).not.toBeInTheDocument()
    expect(chiamatePost).toHaveLength(1)
    expect(letture).toBeGreaterThan(1)
  })

  it('codice scaduto (422) dal QR: l’errore si legge e il lettore si riaccende (spento, poi acceso) senza uscire', async () => {
    risposta = () => json({ error: 'x', codice: 'CODICE_NON_VALIDO' }, 422)
    await apriLettore()
    expect(h.lettore!.attivo).toBe(true)
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText(/Il codice non è valido o è scaduto/)).toBeInTheDocument()
    expect(screen.getByTestId('lettore')).toHaveAttribute('data-attivo', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Riprova' }))
    expect(screen.getByTestId('lettore')).toHaveAttribute('data-attivo', 'true')
    // Seconda lettura: nuova richiesta, senza riaprire la scheda.
    risposta = () => json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: false }, 201)
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:58 · Aversa')).toBeInTheDocument()
    expect(chiamatePost).toHaveLength(2)
  })

  it('«Scrivi il codice»: un solo campo numerico grande, che invia da solo alla sesta cifra', async () => {
    await apriLettore()
    fireEvent.click(screen.getByRole('button', { name: 'Scrivi il codice' }))
    const campo = screen.getByLabelText('Codice di 6 cifre') as HTMLInputElement
    expect(campo).toHaveAttribute('inputmode', 'numeric')
    expect(campo).toHaveAttribute('autocomplete', 'one-time-code')
    expect(screen.getByTestId('lettore')).toHaveAttribute('data-attivo', 'false')
    fireEvent.change(campo, { target: { value: '12345' } })
    expect(chiamatePost).toHaveLength(0)
    await act(async () => { fireEvent.change(campo, { target: { value: '123456' } }) })
    expect(await screen.findByText(/Entrata registrata alle 7:58/)).toBeInTheDocument()
    expect(chiamatePost).toEqual([
      { url: '/api/teacher/timbrature', corpo: { verso: 'entrata', canale: 'cifre', codice: '123456' } },
    ])
  })

  it('le lettere non entrano nel campo, e le cifre di troppo si tagliano', async () => {
    await apriLettore()
    fireEvent.click(screen.getByRole('button', { name: 'Scrivi il codice' }))
    const campo = screen.getByLabelText('Codice di 6 cifre') as HTMLInputElement
    fireEvent.change(campo, { target: { value: '1a2b3' } })
    expect(campo.value).toBe('123')
  })

  it('codice a cifre scaduto: il campo si svuota e torna pronto per un nuovo codice', async () => {
    risposta = () => json({ error: 'x', codice: 'CODICE_NON_VALIDO' }, 422)
    await apriLettore()
    fireEvent.click(screen.getByRole('button', { name: 'Scrivi il codice' }))
    const campo = screen.getByLabelText('Codice di 6 cifre') as HTMLInputElement
    await act(async () => { fireEvent.change(campo, { target: { value: '654321' } }) })
    expect(await screen.findByText(/Il codice non è valido o è scaduto/)).toBeInTheDocument()
    await waitFor(() => expect(campo.value).toBe(''))
    expect(campo).not.toHaveAttribute('readonly')
    expect(document.activeElement).toBe(campo)
    risposta = () => json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: false }, 201)
    await act(async () => { fireEvent.change(campo, { target: { value: '111111' } }) })
    expect(await screen.findByText(/Entrata registrata alle 7:58/)).toBeInTheDocument()
  })

  it('lettore non disponibile: subito le 6 cifre; se arriva più volte non si perde quello che è stato scritto', async () => {
    await apriLettore()
    await act(async () => h.lettore!.onNonDisponibile('negato'))
    const campo = screen.getByLabelText('Codice di 6 cifre') as HTMLInputElement
    fireEvent.change(campo, { target: { value: '123' } })
    await act(async () => h.lettore!.onNonDisponibile('negato'))
    await act(async () => h.lettore!.onNonDisponibile('negato'))
    expect(screen.getByLabelText('Codice di 6 cifre')).toBe(campo)
    expect((screen.getByLabelText('Codice di 6 cifre') as HTMLInputElement).value).toBe('123')
    // Il perché lo scrive il lettore: la scheda non lo ripete, e il lettore resta montato per scriverlo.
    expect(screen.getByTestId('lettore')).toHaveAttribute('data-attivo', 'true')
    expect(screen.queryByText(/fotocamera non è consentita/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Inquadra il QR' })).not.toBeInTheDocument()
  })

  it('«Annulla» richiude tutto e spegne il lettore', async () => {
    await apriLettore()
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }))
    expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
  })

  it('periodo di prova: la scheda lo dice', async () => {
    oggi = { ...base, inProva: true }
    await monta()
    expect(await screen.findByText(/Periodo di prova/)).toBeInTheDocument()
  })
})

const ripresa = async () => {
  await act(async () => {
    h.visibilita?.({ primoPiano: true, ripresa: true, nascostaDaMs: 600_000 })
  })
}

describe('SchedaTimbratura — correzioni 1', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('montata alle 7:30 e ripresa alle 16:05: si rilegge, e propone l’uscita invece di restare ferma sull’entrata', async () => {
    await monta()
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
    const prima = letture
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' }] }
    await ripresa()
    expect(letture).toBe(prima + 1)
    expect(await screen.findByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
  })

  it('aperta dalla sera prima e ripresa alle 7:58: da «giornata completa» passa a proporre l’entrata', async () => {
    oggi = { ...base, prossimo: null, timbrature: [{ verso: 'uscita', avvenutaIl: '2026-11-09T15:00:00Z', sedeNome: 'Aversa' }] }
    await monta()
    expect(await screen.findByText(/Per oggi hai finito/)).toBeInTheDocument()
    oggi = { ...base }
    await ripresa()
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
  })

  it('il giorno cambia a scheda aperta: dopo un minuto di orologio si rilegge', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-11-09T22:00:00Z') })
    await monta()
    const prima = letture
    await act(async () => {
      vi.setSystemTime(new Date('2026-11-10T06:30:00Z'))
      vi.advanceTimersByTime(60_000)
    })
    expect(letture).toBeGreaterThan(prima)
  })

  it('al tocco, con l’ultima lettura vecchia di oltre 2 minuti si rilegge PRIMA e, se è cambiato, non si apre il lettore', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T06:00:00Z') })
    await monta()
    vi.setSystemTime(new Date('2026-11-10T06:03:30Z'))
    const prima = letture
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:01:00Z', sedeNome: 'Aversa' }] }
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    })
    expect(letture).toBe(prima + 1)
    expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
  })

  it('al tocco, con la lettura recente (meno di 2 minuti) non si rilegge e si apre subito il lettore', async () => {
    await monta()
    const prima = letture
    fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    expect(await screen.findByTestId('lettore')).toBeInTheDocument()
    expect(letture).toBe(prima)
  })

  it('VERSO_NON_ATTESO (409): la scheda si chiude, rilegge e dice cosa fare adesso', async () => {
    await apriLettore()
    risposta = () => json({ codice: 'VERSO_NON_ATTESO', error: 'x' }, 409)
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' }] }
    const prima = letture
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText(/La situazione di oggi è cambiata/)).toBeInTheDocument()
    expect(letture).toBeGreaterThan(prima)
    expect(await screen.findByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
  })

  it('lettura fallita alla prima apertura (500): «Non riesco a caricare» con «Riprova», che rilegge', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'x' }, 500)))
    await monta()
    expect(await screen.findByText(/Non riesco a caricare/)).toBeInTheDocument()
    vi.stubGlobal('fetch', vi.fn(async () => json(oggi)))
    fireEvent.click(screen.getByRole('button', { name: 'Riprova' }))
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
  })

  it('403 (non è un’insegnante): la scheda non compare e non parla di errori', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'x' }, 403)))
    const { container } = await monta()
    expect(container).toBeEmptyDOMElement()
  })

  it('rilettura fallita dopo un successo: restano l’esito «Entrata registrata alle 7:58 · Aversa» e i dati di prima', async () => {
    await apriLettore()
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:58 · Aversa')).toBeInTheDocument()
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'x' }, 500)))
    await ripresa()
    expect(screen.getByText('Entrata registrata alle 7:58 · Aversa')).toBeInTheDocument()
    expect(screen.getByText(/Non riesco a caricare/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
  })

  it('la richiesta di timbratura parte con un tetto di 15 secondi', async () => {
    risposta = () => json({ id: 'x', verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa', giaRegistrata: false }, 201)
    const f = vi.mocked(fetch)
    await apriLettore()
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    const segnale = (f.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')?.[1] as RequestInit).signal
    expect(segnale).toBeInstanceOf(AbortSignal)
  })

  it('risposta persa (timeout): «Non so se è stata registrata. Riprova: non si duplica.» e si rilegge la giornata', async () => {
    await apriLettore()
    const prima = letture
    risposta = () => Promise.reject(new DOMException('timeout', 'TimeoutError'))
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Non so se è stata registrata. Riprova: non si duplica.')).toBeInTheDocument()
    expect(letture).toBeGreaterThan(prima)
    expect(screen.getByRole('button', { name: /Timbra l’(entrata|uscita)/ })).toBeInTheDocument()
  })

  it('«Sto registrando…» si vede anche con il lettore aperto e con le cifre aperte', async () => {
    let sblocca: (r: Response) => void = () => {}
    risposta = () => new Promise<Response>((ok) => { sblocca = ok })
    await apriLettore()
    await act(async () => { h.lettore?.onCodice(CODICE_QR) })
    expect(screen.getByRole('status')).toHaveTextContent('Sto registrando')
    await act(async () => sblocca(json({ codice: 'CODICE_NON_VALIDO', error: 'x' }, 422)))
    fireEvent.click(await screen.findByRole('button', { name: 'Scrivi il codice' }))
    risposta = () => new Promise<Response>((ok) => { sblocca = ok })
    const campo = await screen.findByLabelText(/codice/i)
    await act(async () => { fireEvent.change(campo, { target: { value: '123456' } }) })
    expect(screen.getByRole('status')).toHaveTextContent('Sto registrando')
    await act(async () => sblocca(json({ codice: 'CODICE_NON_VALIDO', error: 'x' }, 422)))
  })

  it('lettore di schermo: il contenitore «status» c’è prima, durante e dopo; la scheda ha un nome; il campo cifre punta al suo aiuto', async () => {
    await apriLettore()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Timbratura' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Scrivi il codice' }))
    const campo = await screen.findByLabelText(/codice/i)
    const aiuto = campo.getAttribute('aria-describedby')
    expect(aiuto).toBeTruthy()
    expect(document.getElementById(aiuto as string)).toHaveTextContent(/\S/)
  })

  it('la finestra della fotocamera ha un’altezza massima (così «Scrivi il codice» resta visibile su 375×667)', async () => {
    await apriLettore()
    expect(screen.getByTestId('lettore').parentElement?.className).toContain('[&_video]:max-h-[34svh]')
    expect(screen.getByRole('button', { name: 'Scrivi il codice' })).toBeInTheDocument()
  })

  describe('entrata molto tarda (60 minuti o più dopo l’ora attesa)', () => {
    it('alle 11:10 con turno alle 8: prima la domanda, il lettore non si apre', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T10:10:00Z') })
      await monta()
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
      })
      expect(screen.getByText('Sono le 11:10. Stai entrando adesso?')).toBeInTheDocument()
      expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    })

    it('«Sì, entro adesso» apre il lettore', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T10:10:00Z') })
      await monta()
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
      })
      fireEvent.click(screen.getByRole('button', { name: 'Sì, entro adesso' }))
      expect(screen.getByTestId('lettore')).toBeInTheDocument()
    })

    it('«No, ho dimenticato di timbrare»: non si registra niente e dice di chiedere alla segreteria', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T10:10:00Z') })
      await monta()
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
      })
      fireEvent.click(screen.getByRole('button', { name: 'No, ho dimenticato di timbrare' }))
      expect(screen.getByText('Chiedi alla segreteria di inserire l’ora giusta.')).toBeInTheDocument()
      expect(chiamatePost).toHaveLength(0)
      expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    })

    it('alle 8:59 (59 minuti) niente domanda; e l’uscita non la chiede mai', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T07:59:00Z') })
      await monta()
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
      })
      expect(screen.queryByText(/Stai entrando adesso/)).not.toBeInTheDocument()
      expect(screen.getByTestId('lettore')).toBeInTheDocument()
    })

    it('uscita a tarda sera: nessuna domanda', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T17:00:00Z') })
      oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' }] }
      await monta()
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’uscita' }))
      })
      expect(screen.queryByText(/Stai entrando adesso/)).not.toBeInTheDocument()
    })
  })
})

describe('SchedaTimbratura — correzioni 2', () => {
  const TIMBRATA = { verso: 'entrata', avvenutaIl: '2026-11-10T06:59:00Z', sedeNome: 'Aversa' }

  it('timeout dell’invio ma la rilettura mostra la timbratura: l’esito diventa «Entrata registrata alle …», non «Non so se…»', async () => {
    await apriLettore()
    risposta = () => {
      oggi = { ...base, prossimo: 'uscita', timbrature: [TIMBRATA] }
      return Promise.reject(new DOMException('timeout', 'TimeoutError'))
    }
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:59 · Aversa')).toBeInTheDocument()
    expect(screen.queryByText(/Non so se/)).not.toBeInTheDocument()
  })

  it('errore di rete durante l’invio e rilettura che mostra la timbratura: stesso esito «registrata»', async () => {
    await apriLettore()
    risposta = () => {
      oggi = { ...base, prossimo: 'uscita', timbrature: [TIMBRATA] }
      throw new TypeError('Failed to fetch')
    }
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:59 · Aversa')).toBeInTheDocument()
  })

  it('la rilettura al tocco ha un tetto e un messaggio: «Sto controllando…», un tocco solo, e se non risponde si va avanti', async () => {
    vi.setSystemTime(new Date('2026-11-10T06:40:00Z'))
    let segnale: AbortSignal | undefined
    let sblocca: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json({}, 201)
      if (letture++ === 0) return json(oggi)
      segnale = init?.signal ?? undefined
      return new Promise<Response>((ok) => { sblocca = ok })
    }))
    await monta()
    vi.setSystemTime(new Date('2026-11-10T06:45:00Z'))
    const pulsante = await screen.findByRole('button', { name: 'Timbra l’entrata' })
    await act(async () => { fireEvent.click(pulsante) })
    expect(screen.getByRole('status')).toHaveTextContent('Sto controllando')
    expect(segnale).toBeInstanceOf(AbortSignal)
    // un secondo tocco mentre controlla non fa partire un'altra lettura
    const dopoPrimo = vi.mocked(fetch).mock.calls.length
    await act(async () => { fireEvent.click(pulsante) })
    expect(vi.mocked(fetch).mock.calls.length).toBe(dopoPrimo)
    // il tetto scatta: si prosegue con i dati che ci sono
    await act(async () => { sblocca(new Response('x', { status: 500 })) })
    expect(await screen.findByTestId('lettore')).toBeInTheDocument()
    expect(screen.queryByText(/Non riesco a caricare/)).not.toBeInTheDocument()
  })

  it('«Stai entrando adesso?» solo se oggi non c’è nessuna timbratura: non al rientro dopo pranzo', async () => {
    vi.setSystemTime(new Date('2026-11-10T12:30:00Z'))
    oggi = {
      ...base,
      prossimo: 'entrata',
      timbrature: [
        { verso: 'entrata', avvenutaIl: '2026-11-10T06:58:00Z', sedeNome: 'Aversa' },
        { verso: 'uscita', avvenutaIl: '2026-11-10T11:00:00Z', sedeNome: 'Aversa' },
      ],
    }
    await monta()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    })
    expect(screen.queryByText(/Stai entrando adesso/)).not.toBeInTheDocument()
    expect(screen.getByTestId('lettore')).toBeInTheDocument()
  })

  it('un solo contenitore «status»: è lo STESSO elemento prima, durante e dopo l’esito, e anche dopo «Ho letto»', async () => {
    await apriLettore()
    const contenitore = screen.getByRole('status')
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:58 · Aversa')).toBeInTheDocument()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toBe(contenitore)
    expect(contenitore.isConnected).toBe(true)
  })

  it('stesso contenitore anche passando dall’informativa alla scheda', async () => {
    oggi = { ...base, informativa: { versione: '2026-12', vista: false } }
    await monta()
    const contenitore = await screen.findByRole('status')
    oggi = { ...base }
    fireEvent.click(screen.getByRole('button', { name: 'Ho letto' }))
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toBe(contenitore)
  })

  it('telefono già senza rete: non si manda niente e si dice che non è registrata (non «non so se»)', async () => {
    await apriLettore()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    try {
      await act(async () => h.lettore?.onCodice(CODICE_QR))
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    }
    expect(await screen.findByText('Non sei in rete, la timbratura non è stata registrata.')).toBeInTheDocument()
    expect(screen.queryByText(/Non so se/)).not.toBeInTheDocument()
    expect(chiamatePost).toHaveLength(0)
  })

  it('timeout e la segreteria ha inserito nel frattempo un’uscita a mano: non la si annuncia come appena fatta', async () => {
    await apriLettore()
    risposta = () => {
      oggi = { ...base, prossimo: 'entrata', timbrature: [{ verso: 'uscita', avvenutaIl: '2026-11-10T06:31:00Z', sedeNome: 'Aversa' }] }
      return Promise.reject(new DOMException('timeout', 'TimeoutError'))
    }
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Non so se è stata registrata. Riprova: non si duplica.')).toBeInTheDocument()
    expect(screen.queryByText(/registrata alle/)).not.toBeInTheDocument()
  })

  it('telefono avanti di 5 minuti rispetto al server, timeout: la timbratura c’è e si dice «Entrata registrata alle …»', async () => {
    await apriLettore()
    vi.setSystemTime(new Date('2026-11-10T06:35:00Z'))
    risposta = () => {
      // L'ora è quella del server (6:30), il telefono segna 6:35.
      oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'entrata', avvenutaIl: '2026-11-10T06:30:05Z', sedeNome: 'Aversa' }] }
      return Promise.reject(new DOMException('timeout', 'TimeoutError'))
    }
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Entrata registrata alle 7:30 · Aversa')).toBeInTheDocument()
    expect(screen.queryByText(/Non so se/)).not.toBeInTheDocument()
  })

  it('timeout, rilettura riuscita ma il pulsante propone già l’altro verso: niente invito a riprovare, si guarda l’elenco', async () => {
    await apriLettore()
    risposta = () => {
      oggi = { ...base, prossimo: 'uscita', timbrature: [{ verso: 'uscita', avvenutaIl: '2026-11-10T06:31:00Z', sedeNome: 'Aversa' }] }
      return Promise.reject(new DOMException('timeout', 'TimeoutError'))
    }
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText('Non so com’è andata: guarda l’elenco qui sotto, poi decidi.')).toBeInTheDocument()
    expect(screen.queryByText(/Riprova: non si duplica/)).not.toBeInTheDocument()
  })
})

describe('SchedaTimbratura — il verso si fissa al tocco', () => {
  const ENTRATA_ARRIVATA = { verso: 'entrata', avvenutaIl: '2026-11-10T06:31:00Z', sedeNome: 'Aversa' }
  const giaEntrata = () => ({ ...base, prossimo: 'uscita', timbrature: [ENTRATA_ARRIVATA] })
  const perso = () => Promise.reject(new DOMException('timeout', 'TimeoutError'))
  const nessunaUscita = () => expect(chiamatePost.filter((c) => c.corpo.verso === 'uscita')).toHaveLength(0)

  /** Rete lenta: l'invio va in timeout e la rilettura arriva prima che il server abbia scritto; poi si ripreme. */
  const finoAlSecondoTocco = async () => {
    await apriLettore()
    risposta = perso
    await act(async () => h.lettore?.onCodice(CODICE_QR))
    expect(await screen.findByText(/Non so se è stata registrata/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    expect(await screen.findByTestId('lettore')).toBeInTheDocument()
  }

  it('QR: l’app va in secondo piano e al ritorno la giornata ha già l’entrata: si chiude, lo dice, e inquadrando non parte nessuna uscita', async () => {
    await finoAlSecondoTocco()
    const vecchio = h.lettore!.onCodice
    expect(screen.getByText('Stai timbrando l’entrata')).toBeInTheDocument()
    oggi = giaEntrata()
    await ripresa()
    expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    expect(await screen.findByText('L’entrata era già registrata alle 7:31 · Aversa')).toBeInTheDocument()
    await act(async () => vecchio(CODICE_QR))
    expect(chiamatePost).toHaveLength(1)
    nessunaUscita()
  })

  it('cifre: stessa sequenza, il campo sparisce e non si invia niente con «uscita»', async () => {
    await finoAlSecondoTocco()
    fireEvent.click(await screen.findByRole('button', { name: 'Scrivi il codice' }))
    expect(await screen.findByLabelText(/codice/i)).toBeInTheDocument()
    oggi = giaEntrata()
    await ripresa()
    expect(screen.queryByLabelText(/codice/i)).not.toBeInTheDocument()
    expect(await screen.findByText('L’entrata era già registrata alle 7:31 · Aversa')).toBeInTheDocument()
    expect(chiamatePost).toHaveLength(1)
    nessunaUscita()
  })

  it('domanda «Stai entrando adesso?»: se al ritorno l’entrata c’è già, la domanda sparisce e «Sì, entro adesso» non esiste più', async () => {
    vi.setSystemTime(new Date('2026-11-10T10:10:00Z'))
    await monta()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    })
    expect(screen.getByText('Sono le 11:10. Stai entrando adesso?')).toBeInTheDocument()
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ ...ENTRATA_ARRIVATA, avvenutaIl: '2026-11-10T10:09:00Z' }] }
    await ripresa()
    expect(screen.queryByRole('button', { name: 'Sì, entro adesso' })).not.toBeInTheDocument()
    expect(await screen.findByText('L’entrata era già registrata alle 11:09 · Aversa')).toBeInTheDocument()
    expect(screen.queryByTestId('lettore')).not.toBeInTheDocument()
    expect(chiamatePost).toHaveLength(0)
  })

  it('mentre il lettore è aperto dice quale verso si sta timbrando: anche l’uscita', async () => {
    oggi = giaEntrata()
    await monta()
    fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’uscita' }))
    expect(await screen.findByText('Stai timbrando l’uscita')).toBeInTheDocument()
  })

  it('«No, ho dimenticato di timbrare» scioglie il verso fissato: una rilettura dopo non fa uscire messaggi senza senso', async () => {
    vi.setSystemTime(new Date('2026-11-10T10:10:00Z'))
    await monta()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Timbra l’entrata' }))
    })
    fireEvent.click(screen.getByRole('button', { name: 'No, ho dimenticato di timbrare' }))
    oggi = { ...base, prossimo: 'uscita', timbrature: [{ ...ENTRATA_ARRIVATA, avvenutaIl: '2026-11-10T10:09:00Z' }] }
    await ripresa()
    expect(await screen.findByRole('button', { name: 'Timbra l’uscita' })).toBeInTheDocument()
    expect(screen.queryByText(/già registrata/)).not.toBeInTheDocument()
    expect(screen.getByText('Chiedi alla segreteria di inserire l’ora giusta.')).toBeInTheDocument()
  })

  it('lettore o cifre senza verso fissato (corsa rara) valgono come scheda chiusa: il pulsante c’è', async () => {
    await apriLettore()
    const vecchio = h.lettore!.onNonDisponibile
    fireEvent.click(await screen.findByRole('button', { name: 'Annulla' }))
    // Il lettore, già smontato, dichiara «non disponibile» in ritardo: la fase diventa «cifre» a verso sciolto.
    await act(async () => vecchio('x'))
    expect(await screen.findByRole('button', { name: 'Timbra l’entrata' })).toBeInTheDocument()
  })

  it('«L’entrata era già registrata alle …» è una notizia, non un errore: stile neutro, nel contenitore status', async () => {
    await finoAlSecondoTocco()
    oggi = giaEntrata()
    await ripresa()
    const msg = await screen.findByText('L’entrata era già registrata alle 7:31 · Aversa')
    expect(msg.className).not.toContain('error')
    expect(msg.closest('[role="status"]')).not.toBeNull()
  })
})
