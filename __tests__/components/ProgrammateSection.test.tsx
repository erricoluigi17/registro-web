import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { axe, toHaveNoViolations } from 'jest-axe'

import itShared from '../../messages/it/shared.json'
import enShared from '../../messages/en/shared.json'
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser'
import { ProgrammateSection } from '@/components/features/gallery/ProgrammateSection'

/**
 * LA SEZIONE «PROGRAMMATE» DELL'INSEGNANTE (compito 11 di «Galleria — pubblicazione programmata»).
 *
 * Il server è finto ma parla come quello vero: `GET /api/gallery?…&stato=programmate` a pagine, `PATCH
 * /api/gallery/programmate` con un esito per id, `DELETE /api/gallery?id=`. Quello che si prova è ciò che parte (URL,
 * intestazioni, corpo) e ciò che l'insegnante legge, non come è fatto il componente dentro.
 *
 * «Adesso» è fisso: mercoledì 16/12/2026, 10:00 a Roma (09:00 UTC, ora solare). Venerdì 18/12 alle 16:00 Roma sono le 15:00Z.
 */

expect.extend(toHaveNoViolations)

const h = vi.hoisted(() => ({ logClient: vi.fn() }))
vi.mock('@/lib/logging/client', () => ({
  logClient: h.logClient,
  nomeErrore: (e: unknown) => (e instanceof Error ? e.constructor.name : 'Sconosciuto'),
}))
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: 'doc-1', role: 'educator', ready: true }),
}))

const ADESSO = new Date('2026-12-16T09:00:00.000Z')
const OGGI_16 = '2026-12-16T15:00:00+00:00'
const DOMANI_16 = '2026-12-17T15:00:00+00:00'
const VEN_16 = '2026-12-18T15:00:00+00:00'
const LUN_12_30 = '2026-12-14T11:30:00+00:00'

interface Riga {
  id: string
  file_type: string
  file_url: string | null
  programmata_per: string | null
  trattenuta_il: string | null
  trattenuta_motivo: string | null
  created_at: string
}

let contatore = 0
function riga(programmataPer: string | null, extra: Partial<Riga> = {}): Riga {
  contatore += 1
  return {
    id: `00000000-0000-4000-8000-${String(contatore).padStart(12, '0')}`,
    file_type: 'photo',
    file_url: `https://esempio.test/firmato/${contatore}.jpg`,
    programmata_per: programmataPer,
    trattenuta_il: null,
    trattenuta_motivo: null,
    created_at: '2026-12-15T08:00:00+00:00',
    ...extra,
  }
}
const ferma = (motivo: 'liberatoria' | 'ripristino', per: string | null = LUN_12_30) =>
  riga(per, { trattenuta_il: '2026-12-15T09:00:00+00:00', trattenuta_motivo: motivo })

function risposta(stato: number, corpo: unknown): Response {
  return { ok: stato >= 200 && stato < 300, status: stato, json: async () => corpo } as unknown as Response
}

interface Server {
  righe: Riga[]
  /** Totale dichiarato dalla GET, se diverso dalle righe. */
  total?: number
  patch: (corpo: { ids: string[]; azione: string; programmata_per?: string }) => Response
  elimina: (id: string) => Response
}
let server: Server
let chiamate: Array<{ url: string; init?: RequestInit }>

function nuovoServer(righe: Riga[]): Server {
  return {
    righe,
    patch: ({ ids }) => risposta(200, { esiti: ids.map((id) => ({ id, esito: 'riprogrammata' })) }),
    elimina: () => risposta(200, { success: true }),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  h.logClient.mockClear()
  chiamate = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      chiamate.push({ url, init })
      if (init?.method === 'PATCH') {
        return server.patch(JSON.parse(String(init.body)))
      }
      if (init?.method === 'DELETE') {
        return server.elimina(new URL(url, 'http://x').searchParams.get('id') as string)
      }
      const q = new URL(url, 'http://x').searchParams
      const limit = Number(q.get('limit'))
      const offset = Number(q.get('offset'))
      return risposta(200, {
        media: server.righe.slice(offset, offset + limit),
        total: server.total ?? server.righe.length,
        limit,
        offset,
      })
    }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const gets = () => chiamate.filter((c) => !c.init?.method || c.init.method === 'GET')
const patches = () => chiamate.filter((c) => c.init?.method === 'PATCH')
const deletes = () => chiamate.filter((c) => c.init?.method === 'DELETE')
const corpoDi = (c: { init?: RequestInit }) => JSON.parse(String(c.init?.body))

async function monta(righe: Riga[], props: { onCambiate?: () => void; ricarica?: number } = {}) {
  server = nuovoServer(righe)
  const vista = render(<ProgrammateSection query="classe=2A" ricarica={props.ricarica ?? 0} onCambiate={props.onCambiate} />)
  if (righe.length > 0) await screen.findByRole('heading', { level: 2 })
  return vista
}

/** 12 contenuti per venerdì 16:00 (11 foto + 1 video), 2 per domani, 2 foto ferme: sono i 14+ del bozzetto. */
const bozzetto = () => [
  ...Array.from({ length: 11 }, () => riga(VEN_16)),
  riga(VEN_16, { file_type: 'video', file_url: null }),
  riga(DOMANI_16),
  riga(DOMANI_16, { file_type: 'video', file_url: null }),
  ferma('liberatoria'),
  ferma('liberatoria'),
]

describe('lettura', () => {
  it('chiama la GET con la classe, lo stato e la pagina, con l’identità della pagina', async () => {
    await monta([riga(VEN_16)])
    expect(gets()[0].url).toBe('/api/gallery?classe=2A&stato=programmate&limit=100&offset=0')
    expect(gets()[0].init?.headers).toEqual({ 'x-user-id': 'doc-1' })
  })

  it('legge le pagine finché `total` lo chiede', async () => {
    server = nuovoServer(Array.from({ length: 150 }, () => riga(VEN_16)))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Programmate (150)' })).toBeInTheDocument()
    expect(gets().map((c) => c.url)).toEqual([
      '/api/gallery?classe=2A&stato=programmate&limit=100&offset=0',
      '/api/gallery?classe=2A&stato=programmate&limit=100&offset=100',
    ])
  })

  it('si ferma a 500 righe anche se `total` ne dichiara di più', async () => {
    server = nuovoServer(Array.from({ length: 900 }, () => riga(VEN_16)))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Programmate (500)' })).toBeInTheDocument()
    expect(gets()).toHaveLength(5)
  })

  it('quando l’elenco è tagliato al tetto lo dice: «Sono mostrati i primi 500 contenuti programmati…»', async () => {
    server = nuovoServer(Array.from({ length: 900 }, () => riga(VEN_16)))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await screen.findByRole('heading', { level: 2, name: 'Programmate (500)' })
    expect(screen.getByText('Sono mostrati i primi 500 contenuti programmati. Gli altri compaiono man mano che questi escono.')).toBeInTheDocument()
  })

  it('sotto il tetto, o esattamente al tetto senza altro da leggere, la riga non c’è', async () => {
    const { unmount } = await monta(Array.from({ length: 150 }, () => riga(VEN_16)))
    expect(screen.queryByText(/Sono mostrati i primi/)).toBeNull()
    unmount()
    server = nuovoServer(Array.from({ length: 500 }, () => riga(VEN_16)))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await screen.findByRole('heading', { level: 2, name: 'Programmate (500)' })
    expect(screen.queryByText(/Sono mostrati i primi/)).toBeNull()
  })

  it('zero programmate: non disegna niente, né titolo né riquadro', async () => {
    const { container } = await monta([])
    await waitFor(() => expect(gets()).toHaveLength(1))
    expect(container.textContent).toBe('')
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('zero programmate con `mostraVuoto`: dice «Nessun contenuto programmato.» solo a lettura finita', async () => {
    server = nuovoServer([])
    const { container } = render(<ProgrammateSection query="scope=sede&scuolaId=sede-finta" ricarica={0} mostraVuoto />)
    // Prima che la lettura finisca non si può dire «nessuno»: sarebbe un'affermazione senza dati.
    expect(container.textContent).toBe('')
    expect(await screen.findByText(itShared.galleriaProgrammateVuoto)).toBeInTheDocument()
    expect(itShared.galleriaProgrammateVuoto).toBe('Nessun contenuto programmato.')
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('con `mostraVuoto` e una lettura FALLITA non dice «nessun contenuto»: dice l’errore', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(500, { error: 'guasto' })))
    render(<ProgrammateSection query="scope=sede&scuolaId=sede-finta" ricarica={0} mostraVuoto />)
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreLettura)
    expect(screen.queryByText(itShared.galleriaProgrammateVuoto)).toBeNull()
  })

  it('con `mostraVuoto` e dei contenuti: nessuna scritta di vuoto', async () => {
    server = nuovoServer([riga(VEN_16)])
    render(<ProgrammateSection query="scope=sede&scuolaId=sede-finta" ricarica={0} mostraVuoto />)
    await screen.findByRole('heading', { level: 2 })
    expect(screen.queryByText(itShared.galleriaProgrammateVuoto)).toBeNull()
  })

  it('quando `ricarica` cambia, rilegge', async () => {
    const { rerender } = await monta([riga(VEN_16)])
    expect(gets()).toHaveLength(1)
    rerender(<ProgrammateSection query="classe=2A" ricarica={1} />)
    await waitFor(() => expect(gets()).toHaveLength(2))
  })

  it('una risposta non ok dice l’errore dentro la sezione, e i gruppi già mostrati restano', async () => {
    const { rerender } = await monta([riga(VEN_16)])
    server.righe = []
    const originale = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async () => risposta(500, {})))
    rerender(<ProgrammateSection query="classe=2A" ricarica={1} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreLettura)
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument()
    vi.stubGlobal('fetch', originale)
    expect(h.logClient).toHaveBeenCalledWith(expect.objectContaining({ messaggio: 'gallery-programmate-lettura-fallita', stato: 500 }))
  })

  it('un errore di rete dice lo stesso errore', async () => {
    server = nuovoServer([])
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreLettura)
  })
})

describe('senza rete', () => {
  let online = true
  beforeEach(() => {
    online = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online)
  })
  afterEach(() => { vi.restoreAllMocks() })
  const cambiaRete = (valore: boolean) => act(() => {
    online = valore
    window.dispatchEvent(new Event(valore ? 'online' : 'offline'))
  })

  it('senza rete mostra una nota tranquilla, niente allarme rosso e niente richieste a vuoto', async () => {
    online = false
    server = nuovoServer([riga(VEN_16)])
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByText('Sei senza rete: i contenuti programmati si vedono quando torni in linea.')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(gets()).toHaveLength(0)
    expect(h.logClient).not.toHaveBeenCalled()
  })

  it('la nota sta nella regione viva degli esiti, che c’è già prima', async () => {
    online = false
    server = nuovoServer([])
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByRole('status')).toHaveTextContent('Sei senza rete')
  })

  it('quando la rete torna rilegge da sola, e la nota sparisce', async () => {
    online = false
    server = nuovoServer([riga(VEN_16)])
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await screen.findByText(/Sei senza rete/)
    cambiaRete(true)
    expect(await screen.findByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument()
    expect(screen.queryByText(/Sei senza rete/)).toBeNull()
    expect(gets()).toHaveLength(1)
  })

  it('con la rete presente e il server che risponde male l’errore rosso resta com’è', async () => {
    server = nuovoServer([])
    vi.stubGlobal('fetch', vi.fn(async () => risposta(500, {})))
    render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreLettura)
    expect(screen.queryByText(/Sei senza rete/)).toBeNull()
  })

  it('se la rete cade a elenco già letto, l’elenco resta e compare la nota', async () => {
    await monta([riga(VEN_16)])
    cambiaRete(false)
    expect(await screen.findByText(/Sei senza rete/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('cambio di perimetro', () => {
  it('cambiata la classe i gruppi e l’errore di prima spariscono SUBITO, prima che la lettura nuova risponda', async () => {
    const { rerender } = await monta([riga(VEN_16)])
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined))) // la classe nuova non risponde
    rerender(<ProgrammateSection query="classe=3B" ricarica={0} />)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('la risposta lenta della classe lasciata non sovrascrive quella nuova', async () => {
    server = nuovoServer([riga(VEN_16)])
    let rispondiA: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url).includes('classe=2A')) return new Promise<Response>((r) => { rispondiA = r })
      return Promise.resolve(risposta(200, { media: [riga(DOMANI_16), riga(DOMANI_16)], total: 2, limit: 100, offset: 0 }))
    }))
    const { rerender } = render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    rerender(<ProgrammateSection query="classe=3B" ricarica={0} />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Programmate (2)' })).toBeInTheDocument()
    await act(async () => { rispondiA(risposta(200, { media: [riga(VEN_16)], total: 1, limit: 100, offset: 0 })) })
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (2)' })).toBeInTheDocument()
  })
})

describe('una rilettura in volo mentre cambia la classe', () => {
  it('la risposta della classe lasciata che arriva DOPO il disegno della classe nuova e PRIMA dei suoi effetti non scrive righe vecchie', async () => {
    // Fuori da `act`: i commit passano dal pianificatore vero, e fra il commit e gli effetti passivi c'è un confine di compito in
    // cui le risposte di rete già pronte possono entrare. È la finestra stretta di cui parla il contatore letto in `useLayoutEffect`.
    const ambiente = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const eraAct = ambiente.IS_REACT_ACT_ENVIRONMENT
    ambiente.IS_REACT_ACT_ENVIRONMENT = false
    let rispondiA: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url).includes('classe=2A')) return new Promise<Response>((r) => { rispondiA = r })
      return new Promise<Response>(() => undefined) // la classe nuova non risponde mai: se qualcosa compare, viene da A
    }))
    // Una sonda DOPO la sezione: il suo effetto di layout gira nello stesso commit della classe nuova, prima degli effetti passivi.
    let commitB: () => void = () => {}
    function Sonda({ quando }: { quando: string }) {
      useLayoutEffect(() => { if (quando === '3B') commitB() }, [quando])
      return null
    }
    const contenitore = document.createElement('div')
    document.body.appendChild(contenitore)
    const radice = createRoot(contenitore)
    try {
      radice.render(<><ProgrammateSection query="classe=2A" ricarica={0} /><Sonda quando="2A" /></>)
      await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
      commitB = () => rispondiA(risposta(200, { media: [riga(VEN_16), riga(VEN_16)], total: 2, limit: 100, offset: 0 }))
      radice.render(<><ProgrammateSection query="classe=3B" ricarica={0} /><Sonda quando="3B" /></>)
      await new Promise((r) => setTimeout(r, 80))
      expect(contenitore.querySelector('h2')).toBeNull()
      expect(contenitore.textContent).toBe('')
    } finally {
      radice.unmount()
      contenitore.remove()
      ambiente.IS_REACT_ACT_ENVIRONMENT = eraAct
    }
  })
})

describe('un\u2019azione in volo mentre cambia la classe', () => {
  const riga2A = () => [riga(VEN_16), riga(VEN_16)]
  const righeB = () => [riga(DOMANI_16), riga(DOMANI_16), riga(DOMANI_16)]
  type Sospesa = { url: string; init?: RequestInit; rispondi: (r: Response) => void }

  /** GET per classe; PATCH e DELETE restano in sospeso finché il test non risponde. */
  function serverPerClasse(perClasse: Record<string, Riga[]>) {
    const sospese: Sospesa[] = []
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      chiamate.push({ url, init })
      if (init?.method === 'PATCH' || init?.method === 'DELETE') {
        return new Promise<Response>((rispondi) => sospese.push({ url, init, rispondi }))
      }
      const q = new URL(url, 'http://x').searchParams
      return Promise.resolve(risposta(200, { media: perClasse[q.get('classe') as string] ?? [], total: (perClasse[q.get('classe') as string] ?? []).length, limit: 100, offset: 0 }))
    }))
    return sospese
  }
  const pronte = async (nome: string) => screen.findByRole('heading', { level: 2, name: nome })

  it('la PATCH di A risponde dopo che B è a schermo: restano solo i gruppi di B, nessun avviso di A, nessuna lettura in più', async () => {
    const sospese = serverPerClasse({ '2A': riga2A(), '3B': righeB() })
    const { rerender } = render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await pronte('Programmate (2)')
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(sospese).toHaveLength(1))

    rerender(<ProgrammateSection query="classe=3B" ricarica={0} />)
    await pronte('Programmate (3)')
    const lettureA = () => gets().filter((c) => c.url.includes('classe=2A')).length
    const prima = lettureA()
    await act(async () => { sospese[0].rispondi(risposta(200, { esiti: [{ id: 'x', esito: 'pubblicata' }] })) })
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (3)' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lettureA()).toBe(prima)
    expect(screen.getByRole('button', { name: /Cambia orario di domani/ })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('«Elimina» di tre id in A, la classe passa a B dopo il primo DELETE: il secondo e il terzo non partono', async () => {
    const sospese = serverPerClasse({ '2A': [riga(VEN_16), riga(VEN_16), riga(VEN_16)], '3B': righeB() })
    const { rerender } = render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await pronte('Programmate (3)')
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(sospese).toHaveLength(1))

    rerender(<ProgrammateSection query="classe=3B" ricarica={0} />)
    await pronte('Programmate (3)')
    await act(async () => { sospese[0].rispondi(risposta(200, { success: true })) })
    await new Promise((r) => setTimeout(r, 30))
    expect(deletes()).toHaveLength(1)
    expect(sospese).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (3)' })).toBeInTheDocument()
  })

  it('un\u2019azione avviata in B non viene sbloccata dalla fine di quella di A', async () => {
    const sospese = serverPerClasse({ '2A': riga2A(), '3B': righeB() })
    const { rerender } = render(<ProgrammateSection query="classe=2A" ricarica={0} />)
    await pronte('Programmate (2)')
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(sospese).toHaveLength(1))

    rerender(<ProgrammateSection query="classe=3B" ricarica={0} />)
    await pronte('Programmate (3)')
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(sospese).toHaveLength(2))

    await act(async () => { sospese[0].rispondi(risposta(200, { esiti: [] })) })
    await new Promise((r) => setTimeout(r, 30))
    // L'azione di B è ancora in volo: il suo comando resta occupato.
    // (il dialogo di B è ancora aperto: la sezione sta sotto, inerte, e si cerca anche fra i nascosti.)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Pubblica subito i contenuti/, hidden: true })).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('gruppi', () => {
  it('titolo col totale; un gruppo per minuto in ordine di orario; foto e video con i plurali', async () => {
    await monta(bozzetto())
    expect(screen.getByRole('heading', { level: 2, name: 'Programmate (16)' })).toBeInTheDocument()
    const titoli = screen.getAllByRole('heading', { level: 3 }).map((e) => e.textContent)
    expect(titoli).toEqual(['Domani alle 16:00', 'ven 18/12 alle 16:00', expect.stringContaining('Ferme: 2 foto')])
    expect(screen.getByText('11 foto, 1 video')).toBeInTheDocument()
    expect(screen.getByText('1 foto, 1 video')).toBeInTheDocument()
  })

  it('«Oggi alle …» per un orario di oggi; «1 foto» e «1 video» al singolare', async () => {
    await monta([riga(OGGI_16), riga(DOMANI_16, { file_type: 'video', file_url: null })])
    expect(screen.getByRole('heading', { level: 3, name: 'Oggi alle 16:00' })).toBeInTheDocument()
    expect(screen.getByText('1 foto')).toBeInTheDocument()
    expect(screen.getByText('1 video')).toBeInTheDocument()
  })

  it('le righe di uno stesso minuto con secondi diversi stanno nello stesso gruppo', async () => {
    await monta([riga('2026-12-18T15:00:05+00:00'), riga('2026-12-18T15:00:40+00:00')])
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1)
    expect(screen.getByText('2 foto')).toBeInTheDocument()
  })

  it('le righe ferme stanno in un gruppo «Ferme» a parte, con il motivo e l’orario che avevano', async () => {
    await monta([riga(VEN_16), ferma('liberatoria'), ferma('ripristino')])
    expect(screen.getByRole('heading', { level: 3, name: /Ferme: 2 foto/ })).toBeInTheDocument()
    expect(screen.getByText('erano per lun 14/12 alle 12:30')).toBeInTheDocument()
    expect(screen.getByText('manca una liberatoria')).toBeInTheDocument()
    expect(screen.getByText('ripristinate dal cestino')).toBeInTheDocument()
    // Le ferme non contano nei gruppi dell'orario: resta il solo gruppo di venerdì.
    expect(screen.getByText('1 foto')).toBeInTheDocument()
  })

  it('i comandi hanno un nome che dice il gruppo', async () => {
    await monta([riga(VEN_16), ferma('liberatoria')])
    expect(screen.getByRole('button', { name: 'Cambia orario di ven 18/12 alle 16:00' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pubblica subito i contenuti di ven 18/12 alle 16:00' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Elimina i contenuti di ven 18/12 alle 16:00' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Elimina i contenuti fermi' })).toBeInTheDocument()
  })
})

describe('comandi alti 44 px', () => {
  it('ogni comando dei gruppi e delle «Ferme» ha l’altezza minima di 44 px e sta in una fila che va a capo', async () => {
    await monta([riga(VEN_16), ferma('liberatoria')])
    const nomi = [
      'Cambia orario di ven 18/12 alle 16:00',
      'Pubblica subito i contenuti di ven 18/12 alle 16:00',
      'Elimina i contenuti di ven 18/12 alle 16:00',
      'Apri e correggi i contenuti fermi',
      'Elimina i contenuti fermi',
    ]
    for (const nome of nomi) {
      const comando = screen.getByRole('button', { name: nome })
      expect(comando.className, nome).toContain('min-h-[44px]')
      // Su 375 px non stanno tutti su una riga: il contenitore deve poterli mandare a capo.
      expect(comando.parentElement?.className, nome).toContain('flex-wrap')
    }
  })

  it('anche i comandi di ogni contenuto fermo, nel dialogo «Apri e correggi», sono alti 44 px', async () => {
    await monta([ferma('liberatoria')])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    for (const nome of ['Riprova a pubblicare: foto 1 di 1', 'Cambia orario di foto 1 di 1', 'Elimina foto 1 di 1']) {
      const comando = within(dialogo).getByRole('button', { name: nome })
      expect(comando.className, nome).toContain('min-h-[44px]')
      expect(comando.parentElement?.className, nome).toContain('flex-wrap')
    }
  })
})

describe('comandi dei dialoghi di conferma alti 44 px', () => {
  it('«Annulla» e «Conferma» di «Pubblica subito», «Elimina» e «Cambia orario» hanno il minimo di 44 px', async () => {
    await monta([riga(VEN_16)])
    const controlla = async (apri: string, conferma: string) => {
      fireEvent.click(screen.getByRole('button', { name: apri }))
      const dialogo = await screen.findByRole('dialog')
      for (const nome of ['Annulla', conferma]) {
        expect(within(dialogo).getByRole('button', { name: nome }).className, `${apri} · ${nome}`).toContain('min-h-[44px]')
      }
      fireEvent.click(within(dialogo).getByRole('button', { name: 'Annulla' }))
    }
    await controlla('Pubblica subito i contenuti di ven 18/12 alle 16:00', 'Pubblica subito')
    await controlla('Elimina i contenuti di ven 18/12 alle 16:00', 'Elimina')
    await controlla('Cambia orario di ven 18/12 alle 16:00', 'Cambia orario')
  })
})

describe('Cambia orario', () => {
  it('apre giorno e ora precompilati; conferma spenta con un orario passato; alla conferma manda TUTTI gli id in cifre di Roma', async () => {
    const onCambiate = vi.fn()
    const righe = [riga(OGGI_16), riga(OGGI_16), riga(OGGI_16)]
    await monta(righe, { onCambiate })
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    expect(within(dialogo).getByLabelText(itShared.galleriaQuandoOra)).toHaveValue('16:00')
    expect(within(dialogo).getByText('Vale per 3 contenuti.')).toBeInTheDocument()

    const conferma = within(dialogo).getByRole('button', { name: 'Cambia orario' })
    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '09:00' } })
    expect(within(dialogo).getByText('Scegli un orario futuro.')).toBeInTheDocument()
    expect(conferma).toBeDisabled()

    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '17:30' } })
    expect(conferma).toBeEnabled()
    server.patch = ({ ids }) => {
      server.righe = server.righe.map((r) => ({ ...r, programmata_per: '2026-12-16T16:30:00+00:00' }))
      return risposta(200, { esiti: ids.map((id) => ({ id, esito: 'riprogrammata' })) })
    }
    fireEvent.click(conferma)

    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(corpoDi(patches()[0])).toEqual({ ids: righe.map((r) => r.id), azione: 'cambia_orario', programmata_per: '2026-12-16T17:30' })
    expect(patches()[0].init?.headers).toMatchObject({ 'x-user-id': 'doc-1' })
    // Rilegge e avvisa chi sta intorno.
    expect(await screen.findByRole('heading', { level: 3, name: 'Oggi alle 17:30' })).toBeInTheDocument()
    expect(onCambiate).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status')).toHaveTextContent('3 contenuti riprogrammati.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('un orario fuori dai 60 giorni dice il suo messaggio e non si conferma', async () => {
    await monta([riga(OGGI_16)])
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoGiorno), { target: { value: '30/03/2027' } })
    expect(within(dialogo).getByText('Puoi programmare al massimo 60 giorni avanti.')).toBeInTheDocument()
    expect(within(dialogo).getByRole('button', { name: 'Cambia orario' })).toBeDisabled()
  })

  it('«Annulla» chiude senza chiamare niente', async () => {
    await monta([riga(OGGI_16)])
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annulla' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(patches()).toHaveLength(0)
  })

  it('un gruppo di più di 100 contenuti si spezza in richieste da 100', async () => {
    const righe = Array.from({ length: 150 }, () => riga(OGGI_16))
    await monta(righe)
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '17:30' } })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cambia orario' }))
    await waitFor(() => expect(patches()).toHaveLength(2))
    expect(corpoDi(patches()[0]).ids).toHaveLength(100)
    expect(corpoDi(patches()[1]).ids).toHaveLength(50)
    expect(new Set([...corpoDi(patches()[0]).ids, ...corpoDi(patches()[1]).ids]).size).toBe(150)
  })

  it('su più di 100 contenuti, se il SECONDO blocco da 100 fallisce dice che cosa è riuscito e che cosa no, e rilegge', async () => {
    const onCambiate = vi.fn()
    const righe = Array.from({ length: 250 }, () => riga(OGGI_16))
    await monta(righe, { onCambiate })
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '17:30' } })
    let blocco = 0
    server.patch = ({ ids }) => {
      blocco += 1
      if (blocco === 2) return risposta(500, { error: 'Errore', codice: 'SCRITTURA_FALLITA' })
      // Il primo blocco è già scritto: la rilettura lo troverà all'orario nuovo.
      server.righe = server.righe.map((r) => (ids.includes(r.id) ? { ...r, programmata_per: '2026-12-16T16:30:00+00:00' } : r))
      return risposta(200, { esiti: ids.map((id) => ({ id, esito: 'riprogrammata' })) })
    }
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cambia orario' }))
    // Che cosa è riuscito (i 100 del primo blocco) e che cosa no (l'errore), insieme.
    // (il testo è quello del catalogo per il codice di scrittura fallita)
    expect(await screen.findByRole('alert')).toHaveTextContent('Il salvataggio non è riuscito.')
    expect(screen.getByRole('status')).toHaveTextContent('100 contenuti riprogrammati.')
    // Si ferma al primo blocco fallito: il terzo non parte.
    expect(patches()).toHaveLength(2)
    // E rilegge: i gruppi sono due, quello nuovo da 100 e quello vecchio da 150.
    // (250 righe = 3 pagine da 100 a ogni lettura: la prima e la rilettura fanno 6 GET)
    await waitFor(() => expect(gets()).toHaveLength(6))
    expect(await screen.findByRole('heading', { level: 3, name: 'Oggi alle 17:30' })).toBeInTheDocument()
    expect(screen.getByText('100 foto')).toBeInTheDocument()
    expect(screen.getByText('150 foto')).toBeInTheDocument()
    expect(onCambiate).toHaveBeenCalledTimes(1)
  })

  it('un orario rifiutato dal server (400) dice il messaggio del catalogo e rilegge', async () => {
    await monta([riga(OGGI_16)])
    fireEvent.click(screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    fireEvent.change(within(dialogo).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '17:30' } })
    server.patch = () => risposta(400, { error: 'Orario di pubblicazione non valido', codice: 'PROGRAMMAZIONE_ORARIO_NON_VALIDO' })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cambia orario' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.erroreProgrammazioneOrarioNonValido)
    await waitFor(() => expect(gets()).toHaveLength(2))
  })
})

describe('Pubblica subito', () => {
  it('chiede conferma, poi manda la PATCH con tutti gli id; rilegge e chiama onCambiate', async () => {
    const onCambiate = vi.fn()
    const righe = Array.from({ length: 12 }, () => riga(VEN_16))
    await monta(righe, { onCambiate })
    fireEvent.click(screen.getByRole('button', { name: 'Pubblica subito i contenuti di ven 18/12 alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    expect(within(dialogo).getByText('Pubblicare adesso 12 contenuti? Le famiglie li vedranno e riceveranno un avviso.')).toBeInTheDocument()
    expect(patches()).toHaveLength(0)

    server.patch = ({ ids }) => {
      server.righe = []
      return risposta(200, { esiti: ids.map((id) => ({ id, esito: 'pubblicata' })) })
    }
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(corpoDi(patches()[0])).toEqual({ ids: righe.map((r) => r.id), azione: 'pubblica_subito' })
    await waitFor(() => expect(onCambiate).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('status')).toHaveTextContent('12 contenuti pubblicati.')
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  it('il doppio click non manda due richieste', async () => {
    await monta([riga(VEN_16)])
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    const dialogo = await screen.findByRole('dialog')
    let sblocca: () => void = () => {}
    server.patch = ({ ids }) => {
      void ids
      return risposta(200, { esiti: [] })
    }
    const pronto = new Promise<void>((r) => { sblocca = r })
    const fetchOriginale = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') { chiamate.push({ url, init }); await pronto; return risposta(200, { esiti: [] }) }
      return fetchOriginale(url, init)
    }))
    const conferma = within(dialogo).getByRole('button', { name: 'Pubblica subito' })
    fireEvent.click(conferma)
    fireEvent.click(conferma)
    await waitFor(() => expect(conferma).toHaveAttribute('aria-disabled', 'true'))
    expect(patches()).toHaveLength(1)
    sblocca()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(patches()).toHaveLength(1)
  })

  it('«ferma-liberatoria» e «non-autorizzata» hanno il loro testo; gli altri esiti no', async () => {
    const righe = [riga(VEN_16), riga(VEN_16), riga(VEN_16), riga(VEN_16)]
    await monta(righe)
    server.patch = ({ ids }) => risposta(200, {
      esiti: [
        { id: ids[0], esito: 'ferma-liberatoria' },
        { id: ids[1], esito: 'non-autorizzata' },
        { id: ids[2], esito: 'non-programmata' },
        { id: ids[3], esito: 'non-trovata' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    const stato = await screen.findByRole('status')
    await waitFor(() => expect(stato).toHaveTextContent('Manca ancora una liberatoria: restano ferme.'))
    expect(stato).toHaveTextContent('Alcuni contenuti non sono tuoi: non sono stati toccati.')
    expect(stato).not.toHaveTextContent('pubblicat')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('un esito MISTO (riusciti, «non più programmati», «non trovati» e fermi) dice solo ciò che ha un testo e rilegge', async () => {
    const righe = Array.from({ length: 7 }, () => riga(VEN_16))
    const onCambiate = vi.fn()
    await monta(righe, { onCambiate })
    server.patch = ({ ids }) => {
      server.righe = server.righe.filter((r) => r.id !== ids[0] && r.id !== ids[1])
      return risposta(200, {
        esiti: [
          { id: ids[0], esito: 'pubblicata' },
          { id: ids[1], esito: 'pubblicata' },
          { id: ids[2], esito: 'non-programmata' },
          { id: ids[3], esito: 'non-programmata' },
          { id: ids[4], esito: 'non-trovata' },
          { id: ids[5], esito: 'ferma-liberatoria' },
          { id: ids[6], esito: 'non-autorizzata' },
        ],
      })
    }
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    const stato = await screen.findByRole('status')
    await waitFor(() => expect(stato).toHaveTextContent('2 contenuti pubblicati.'))
    expect(stato).toHaveTextContent('Manca ancora una liberatoria: restano ferme.')
    expect(stato).toHaveTextContent('Alcuni contenuti non sono tuoi: non sono stati toccati.')
    // Né «non più programmati» né «non trovati» hanno un testo: sono ciò che la rilettura mostra (ne restano 5 in elenco).
    expect(stato.querySelectorAll('p')).toHaveLength(3)
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Programmate (5)' })).toBeInTheDocument())
    expect(gets()).toHaveLength(2)
    expect(onCambiate).toHaveBeenCalledTimes(1)
  })

  it('«anno-chiuso» ha il suo testo e NON dice «non sono tuoi»', async () => {
    await monta([riga(VEN_16), riga(VEN_16)])
    server.patch = ({ ids }) => risposta(200, {
      esiti: [
        { id: ids[0], esito: 'anno-chiuso' },
        { id: ids[1], esito: 'anno-chiuso' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    const stato = await screen.findByRole('status')
    await waitFor(() => expect(stato).toHaveTextContent('L’anno scolastico di questi contenuti è chiuso: da qui non si possono più cambiare. Quelli in attesa escono da soli all’orario scelto; per quelli fermi chiedi alla segreteria.'))
    expect(stato).not.toHaveTextContent('non sono tuoi')
    expect(stato).not.toHaveTextContent('pubblicat')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('un 500 a metà elenco mostra l’errore E rilegge l’elenco (alcuni id possono essere già cambiati)', async () => {
    const onCambiate = vi.fn()
    await monta([riga(VEN_16), riga(VEN_16)], { onCambiate })
    server.patch = () => {
      server.righe = server.righe.slice(1)
      return risposta(500, { error: 'Errore', codice: 'SCRITTURA_FALLITA' })
    }
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument())
    expect(gets()).toHaveLength(2)
    expect(onCambiate).toHaveBeenCalled()
  })

  it('un 503 dice che la programmazione non è disponibile', async () => {
    await monta([riga(VEN_16)])
    server.patch = () => risposta(503, { error: 'x', codice: 'CARICAMENTO_NON_DISPONIBILE' })
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('La programmazione non è disponibile in questo momento. Riprova fra poco.')
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
  })

  it('una rete caduta dice l’errore generico e il gruppo resta', async () => {
    await monta([riga(VEN_16)])
    server.patch = () => { throw new TypeError('Failed to fetch') }
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pubblica subito' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreAzione)
    expect(screen.getByRole('heading', { level: 3, name: 'ven 18/12 alle 16:00' })).toBeInTheDocument()
  })
})

describe('Elimina', () => {
  it('chiede conferma, poi chiama DELETE per ogni id, uno alla volta', async () => {
    const onCambiate = vi.fn()
    const righe = Array.from({ length: 3 }, () => riga(VEN_16))
    await monta(righe, { onCambiate })
    fireEvent.click(screen.getByRole('button', { name: 'Elimina i contenuti di ven 18/12 alle 16:00' }))
    const dialogo = await screen.findByRole('dialog')
    expect(within(dialogo).getByText('Eliminare 3 contenuti programmati? Finiscono nel cestino.')).toBeInTheDocument()
    expect(deletes()).toHaveLength(0)
    server.elimina = () => { server.righe = []; return risposta(200, { success: true }) }
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(deletes()).toHaveLength(3))
    expect(deletes().map((c) => c.url)).toEqual(righe.map((r) => `/api/gallery?id=${r.id}`))
    await waitFor(() => expect(onCambiate).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('status')).toHaveTextContent('3 contenuti eliminati.')
  })

  it('al primo rifiuto si ferma, dice quanti ne ha eliminati e rilegge', async () => {
    const righe = [riga(VEN_16), riga(VEN_16), riga(VEN_16)]
    await monta(righe)
    let n = 0
    server.elimina = (id) => {
      n += 1
      if (n === 2) return risposta(500, { error: 'Errore' })
      server.righe = server.righe.filter((r) => r.id !== id)
      return risposta(200, { success: true })
    }
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    const errore = await screen.findByRole('alert')
    expect(errore).toHaveTextContent('Eliminato 1 contenuto su 3: l’eliminazione si è fermata.')
    expect(deletes()).toHaveLength(2)
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Programmate (2)' })).toBeInTheDocument())
  })

  it('un 503 su DELETE dice che il cestino non c’è su questo impianto (non «la programmazione non è disponibile»), PATCH resta com’era', async () => {
    await monta([riga(VEN_16)])
    server.elimina = () => risposta(503, { error: 'x', codice: 'GALLERIA_CESTINO_NON_DISPONIBILE' })
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    const errore = await screen.findByRole('alert')
    expect(errore).toHaveTextContent(itShared.erroreGalleriaCestinoNonDisponibile)
    expect(errore).not.toHaveTextContent(itShared.galleriaProgrammateNonDisponibile)
  })

  it('un 404 vale come eliminato (il contenuto non c’è già più)', async () => {
    await monta([riga(VEN_16), riga(VEN_16)])
    server.elimina = () => risposta(404, { error: 'x' })
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(deletes()).toHaveLength(2))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('`onCambiate` NON scatta se «Elimina» non ha eliminato niente (rifiuto al primo id), ma la sezione rilegge', async () => {
    const onCambiate = vi.fn()
    await monta([riga(VEN_16), riga(VEN_16)], { onCambiate })
    server.elimina = () => risposta(500, { error: 'Errore' })
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nessun contenuto eliminato su 2')
    await waitFor(() => expect(gets()).toHaveLength(2))
    expect(deletes()).toHaveLength(1)
    // Comportamento di oggi, fissato: la griglia intorno non ha niente di nuovo da leggere, non si fa rileggere.
    expect(onCambiate).not.toHaveBeenCalled()
  })

  it('`onCambiate` scatta se almeno un contenuto è stato eliminato, anche se poi l’eliminazione si ferma', async () => {
    const onCambiate = vi.fn()
    await monta([riga(VEN_16), riga(VEN_16), riga(VEN_16)], { onCambiate })
    let n = 0
    server.elimina = () => { n += 1; return n === 1 ? risposta(200, { success: true }) : risposta(500, { error: 'Errore' }) }
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Eliminato 1 contenuto su 3')
    await waitFor(() => expect(onCambiate).toHaveBeenCalledTimes(1))
  })

  it('un 403 mostra il testo del catalogo nel messaggio', async () => {
    await monta([riga(VEN_16)])
    server.elimina = () => risposta(403, { error: 'x', codice: 'SEDE_NON_ACCESSIBILE' })
    fireEvent.click(screen.getByRole('button', { name: /Elimina i contenuti di/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    const errore = await screen.findByRole('alert')
    expect(errore).toHaveTextContent('Nessun contenuto eliminato su 1: l’eliminazione si è fermata.')
    expect(errore.textContent?.length).toBeGreaterThan(70)
  })

  it('«Elimina» sul gruppo Ferme elimina solo le ferme', async () => {
    const f1 = ferma('liberatoria')
    const f2 = ferma('ripristino')
    await monta([riga(VEN_16), f1, f2])
    fireEvent.click(screen.getByRole('button', { name: 'Elimina i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog')
    expect(within(dialogo).getByText('Eliminare 2 contenuti programmati? Finiscono nel cestino.')).toBeInTheDocument()
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(deletes()).toHaveLength(2))
    expect(deletes().map((c) => c.url).sort()).toEqual([`/api/gallery?id=${f1.id}`, `/api/gallery?id=${f2.id}`].sort())
  })
})

describe('Apri e correggi', () => {
  it('mostra i contenuti fermi uno per uno col testo del motivo e i tre comandi', async () => {
    const lib = ferma('liberatoria')
    const rip = ferma('ripristino')
    await monta([riga(VEN_16), lib, rip])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    expect(within(dialogo).getByText(itShared.galleriaProgrammateFermeSpiegaLiberatoria)).toBeInTheDocument()
    expect(within(dialogo).getByText('Questo contenuto è stato ripristinato dal cestino. Scegli quando farlo uscire.')).toBeInTheDocument()
    expect(within(dialogo).getByRole('heading', { level: 3, name: 'Foto 1 di 2' })).toBeInTheDocument()
    expect(within(dialogo).getByRole('button', { name: 'Riprova a pubblicare: foto 1 di 2' })).toBeInTheDocument()
    expect(within(dialogo).getByRole('button', { name: 'Cambia orario di foto 2 di 2' })).toBeInTheDocument()
    expect(within(dialogo).getByRole('button', { name: 'Elimina foto 1 di 2' })).toBeInTheDocument()
    // Miniatura: la foto ha il suo indirizzo firmato, decorativa.
    expect(dialogo.querySelector('img')).toHaveAttribute('src', lib.file_url as string)
  })

  it('«Riprova a pubblicare» chiede conferma e manda la PATCH su quell’id solo', async () => {
    const lib = ferma('liberatoria')
    const altra = ferma('liberatoria')
    await monta([lib, altra])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Riprova a pubblicare: foto 1 di 2' }))
    const conferma = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement
    expect(within(conferma).getByText('Pubblicare adesso 1 contenuto? Le famiglie lo vedranno e riceveranno un avviso.')).toBeInTheDocument()
    server.patch = ({ ids }) => {
      server.righe = server.righe.filter((r) => r.id !== ids[0])
      return risposta(200, { esiti: [{ id: ids[0], esito: 'pubblicata' }] })
    }
    fireEvent.click(within(conferma).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(corpoDi(patches()[0])).toEqual({ ids: [lib.id], azione: 'pubblica_subito' })
    // Resta una ferma: il dialogo «Apri e correggi» è ancora lì, con un solo contenuto.
    await waitFor(() => expect(screen.getByRole('heading', { level: 3, name: 'Foto 1 di 1' })).toBeInTheDocument())
  })

  it('«Cambia orario» su un contenuto fermo manda la PATCH su quell’id', async () => {
    const lib = ferma('ripristino')
    await monta([lib])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cambia orario di foto 1 di 1' }))
    const orario = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement
    fireEvent.change(within(orario).getByLabelText(itShared.galleriaQuandoGiorno), { target: { value: '18/12/2026' } })
    fireEvent.change(within(orario).getByLabelText(itShared.galleriaQuandoOra), { target: { value: '16:00' } })
    fireEvent.click(within(orario).getByRole('button', { name: 'Cambia orario' }))
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(corpoDi(patches()[0])).toEqual({ ids: [lib.id], azione: 'cambia_orario', programmata_per: '2026-12-18T16:00' })
  })

  it('quando non resta niente di fermo il dialogo si chiude da solo e il fuoco torna in sezione', async () => {
    const lib = ferma('liberatoria')
    await monta([riga(VEN_16), lib])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Elimina foto 1 di 1' }))
    const conferma = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement
    server.elimina = () => { server.righe = server.righe.filter((r) => r.id !== lib.id); return risposta(200, {}) }
    fireEvent.click(within(conferma).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 })))
  })
})

describe('fuoco e annunci', () => {
  it('chiuso il dialogo, se il gruppo sparisce il fuoco va al titolo della sezione, non sul body', async () => {
    await monta([riga(OGGI_16), riga(VEN_16)])
    const pulsante = screen.getByRole('button', { name: 'Pubblica subito i contenuti di oggi alle 16:00' })
    pulsante.focus()
    fireEvent.click(pulsante)
    const dialogo = await screen.findByRole('dialog')
    server.patch = ({ ids }) => {
      server.righe = server.righe.filter((r) => !ids.includes(r.id))
      return risposta(200, { esiti: ids.map((id) => ({ id, esito: 'pubblicata' })) })
    }
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 })))
  })

  it('se il gruppo resta, il fuoco torna al comando che aveva aperto il dialogo', async () => {
    await monta([riga(OGGI_16)])
    const pulsante = screen.getByRole('button', { name: 'Cambia orario di oggi alle 16:00' })
    pulsante.focus()
    fireEvent.click(pulsante)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annulla' }))
    expect(document.activeElement).toBe(pulsante)
  })

  it('un\u2019azione lanciata dal dialogo «Apri e correggi»: se la riga sparisce il fuoco resta DENTRO il dialogo, non sul titolo dietro', async () => {
    const f1 = ferma('liberatoria')
    const f2 = ferma('liberatoria')
    await monta([riga(VEN_16), f1, f2])
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    const elimina = within(dialogo).getByRole('button', { name: 'Elimina foto 1 di 2' })
    elimina.focus()
    fireEvent.click(elimina)
    const conferma = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement
    server.elimina = () => { server.righe = server.righe.filter((r) => r.id !== f1.id); return risposta(200, {}) }
    fireEvent.click(within(conferma).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(within(dialogo).getByRole('heading', { level: 3, name: 'Foto 1 di 1' })).toBeInTheDocument())
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))
    await waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true))
    expect(document.activeElement).not.toBe(screen.getByRole('heading', { level: 2, name: /Programmate/, hidden: true }))
  })

  it('chiuso il dialogo «Apri e correggi» il fuoco torna al comando che l\u2019aveva aperto', async () => {
    await monta([riga(VEN_16), ferma('liberatoria')])
    const apri = screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' })
    apri.focus()
    fireEvent.click(apri)
    const dialogo = await screen.findByRole('dialog', { name: 'Apri e correggi' })
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Chiudi' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(apri)
  })

  it('se la rilettura dopo un\u2019azione FALLISCE il segnale del fuoco si spegne: una lettura più tardi non sposta il fuoco a sorpresa', async () => {
    const { rerender } = await monta([riga(OGGI_16), riga(VEN_16)])
    const pulsante = screen.getByRole('button', { name: 'Pubblica subito i contenuti di oggi alle 16:00' })
    pulsante.focus()
    fireEvent.click(pulsante)
    const dialogo = await screen.findByRole('dialog')
    // La PATCH riesce, ma la rilettura che segue cade.
    const fetchOriginale = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return risposta(200, { esiti: [{ id: 'x', esito: 'pubblicata' }] })
      return risposta(500, {})
    }))
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Pubblica subito' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(itShared.galleriaProgrammateErroreLettura))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Il fuoco è altrove (qualunque cosa, qui il corpo della pagina): una lettura riuscita dopo non deve riportarlo sul titolo.
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    vi.stubGlobal('fetch', fetchOriginale)
    server.righe = [riga(VEN_16)]
    rerender(<ProgrammateSection query="classe=2A" ricarica={1} />)
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 30))
    expect(document.activeElement).toBe(document.body)
  })

  it('gli esiti stanno in una regione viva che c’è già prima dell’azione', async () => {
    const { container } = await monta([riga(OGGI_16)])
    const regione = container.querySelector('[role="status"]')
    expect(regione).not.toBeNull()
    expect(regione).toHaveAttribute('aria-live', 'polite')
  })
})

describe('accessibilità e lingua', () => {
  it('nessuna violazione axe: sezione, dialogo Cambia orario, conferma, Apri e correggi', async () => {
    const { container } = await monta(bozzetto())
    expect(await axe(container)).toHaveNoViolations()

    fireEvent.click(screen.getByRole('button', { name: /Cambia orario di ven/ }))
    await screen.findByRole('dialog')
    expect(await axe(container)).toHaveNoViolations()
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }))

    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti di ven/ }))
    await screen.findByRole('dialog')
    expect(await axe(container)).toHaveNoViolations()
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }))

    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    await screen.findByRole('dialog', { name: 'Apri e correggi' })
    expect(await axe(container)).toHaveNoViolations()
  })

  it('ogni dialogo ha UN SOLO titolo: il nome del dialogo è il suo titolo visibile, non un’etichetta in più', async () => {
    await monta(bozzetto())
    const controlla = (dialogo: HTMLElement) => {
      expect(dialogo).not.toHaveAttribute('aria-label')
      const titolo = within(dialogo).getAllByRole('heading', { level: 2 })[0]
      expect(dialogo.getAttribute('aria-labelledby')).toBe(titolo.id)
    }
    fireEvent.click(screen.getByRole('button', { name: /Pubblica subito i contenuti di ven/ }))
    controlla(await screen.findByRole('dialog'))
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apri e correggi i contenuti fermi' }))
    controlla(await screen.findByRole('dialog', { name: 'Apri e correggi' }))
  })

  it('le chiavi nuove hanno la loro traduzione inglese con gli stessi segnaposto', () => {
    const it = itShared as Record<string, string>
    const en = enShared as Record<string, string>
    const chiavi = Object.keys(it).filter((k) => k.startsWith('galleriaProgrammate'))
    expect(chiavi.length).toBeGreaterThan(30)
    // Gli ARGOMENTI ICU, letti dal parser vero (le etichette dei rami, come `{Foto}`, non lo sono).
    const segnaposto = (m: string): string => {
      const nomi = new Set<string>()
      const visita = (els: MessageFormatElement[]): void => {
        for (const e of els) {
          if (e.type === TYPE.pound || e.type === TYPE.literal) continue
          nomi.add(e.value)
          if (e.type === TYPE.plural || e.type === TYPE.select) for (const o of Object.values(e.options)) visita(o.value)
        }
      }
      visita(parse(m))
      return [...nomi].sort().join(',')
    }
    for (const k of chiavi) {
      expect(en[k], k).toBeTruthy()
      expect(segnaposto(en[k]), k).toBe(segnaposto(it[k]))
    }
  })
})
