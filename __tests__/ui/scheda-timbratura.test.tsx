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
}))

vi.mock('@/lib/logging/client', () => ({
  logClient: vi.fn(),
  nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'ignoto'),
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
  oggi = { ...base }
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
    expect(screen.getByText('Oggi lavori dalle 08:00 alle 16:00')).toBeInTheDocument()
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

  it('senza rete: «non registrata», nessun falso «fatto», e niente in coda', async () => {
    risposta = () => { throw new TypeError('Failed to fetch') }
    await apriLettore()
    await act(async () => h.lettore!.onCodice(CODICE_QR))
    expect(await screen.findByText('Non sei in rete, la timbratura non è stata registrata.')).toBeInTheDocument()
    expect(screen.queryByText(/registrata alle/)).not.toBeInTheDocument()
    expect(chiamatePost).toHaveLength(1)
    expect(letture).toBe(1)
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
