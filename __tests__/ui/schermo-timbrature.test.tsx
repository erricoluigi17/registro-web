import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

/**
 * Lo schermo all'ingresso: con la rete mostra QR e cifre; senza rete o con un errore li NASCONDE (mai un codice
 * vecchio a schermo) e riprova da solo; di notte chiede ogni 5 minuti e dice «Fuori orario».
 */
const h = vi.hoisted(() => ({
  disegna: vi.fn(async (testo: string) => `data:image/png;base64,${Buffer.from(testo).toString('base64')}`),
  log: vi.fn(),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: h.disegna }, toDataURL: h.disegna }))
vi.mock('@/lib/versione/deploy', () => ({ VERSIONE_BUNDLE: 'a'.repeat(40) }))
vi.mock('@/lib/logging/client', () => ({
  logClient: h.log,
  nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'sconosciuto'),
}))

import { SchermoTimbrature } from '@/app/schermo/SchermoTimbrature'

const MATTINA = new Date('2026-11-10T09:00:00Z') // 10:00 a Roma
const NOTTE = new Date('2026-11-10T21:30:00Z') // 22:30 a Roma

const risposta = (qr: string, cifre: string, status = 200, oraServer: Date = new Date(Date.now())) =>
  new Response(
    JSON.stringify(
      status === 200
        ? { sede: 'Kidville di Prova', qr, cifre, qrScadeTraMs: 7000, cifreScadeTraMs: 15000, oraServer: oraServer.toISOString() }
        : { error: 'no', codice: 'X' },
    ),
    { status, headers: { 'content-type': 'application/json' } },
  )

async function avanza(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

let fetchFinto: ReturnType<typeof vi.fn>
const chiamateCodice = () => fetchFinto.mock.calls.filter((c) => c[0] === '/api/schermo/codice').length

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(MATTINA)
  h.log.mockClear()
  fetchFinto = vi.fn()
  vi.stubGlobal('fetch', fetchFinto)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('SchermoTimbrature', () => {
  it('con i codici mostra sede, ora di Roma, QR e cifre con il tempo rimasto', async () => {
    fetchFinto.mockResolvedValue(risposta('KVT1:abcdefghijklmnop', '123456'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByText('Kidville di Prova')).toBeTruthy()
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('123456')
    expect(screen.getByTestId('schermo-ora').textContent).toBe('10:00')
    expect(screen.getByTestId('schermo-scade-qr').textContent).toBe('Cambia tra 7 s')
    expect(screen.getByTestId('schermo-scade-cifre').textContent).toBe('Cambia tra 15 s')
    const img = screen.getByAltText('Codice QR per timbrare') as HTMLImageElement
    expect(img.src).toContain(Buffer.from('KVT1:abcdefghijklmnop').toString('base64'))
    expect(h.disegna).toHaveBeenCalledWith('KVT1:abcdefghijklmnop', expect.objectContaining({ width: 640 }))
    expect(fetchFinto).toHaveBeenCalledWith('/api/schermo/codice', expect.objectContaining({ cache: 'no-store' }))
  })

  it('richiede i valori quando scade il primo dei due', async () => {
    fetchFinto
      .mockResolvedValueOnce(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
      .mockResolvedValue(risposta('KVT1:bbbbbbbbbbbbbbbb', '222222'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(fetchFinto).toHaveBeenCalledTimes(1)
    await avanza(6900)
    expect(fetchFinto).toHaveBeenCalledTimes(1)
    await avanza(200)
    expect(fetchFinto).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('222222')
  })

  it('senza rete nasconde QR e cifre, avvisa la segreteria e riprova da solo', async () => {
    fetchFinto
      .mockResolvedValueOnce(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(async () => risposta('KVT1:cccccccccccccccc', '333333'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')

    await avanza(7000)
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(screen.queryByAltText('Codice QR per timbrare')).toBeNull()
    expect(screen.getByTestId('schermo-non-disponibile').textContent).toBe('Codice non disponibile, avvisa la segreteria')
    // Il vecchio codice non è rimasto da nessuna parte nella pagina.
    expect(document.body.textContent).not.toContain('111111')

    await avanza(10_000)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('333333')
    expect(screen.queryByTestId('schermo-non-disponibile')).toBeNull()
  })

  it.each([500])('con una risposta %i nasconde il codice', async (status) => {
    fetchFinto.mockResolvedValue(risposta('', '', status))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(screen.getByTestId('schermo-non-disponibile')).toBeTruthy()
    expect(h.log).toHaveBeenCalledTimes(1)
  })

  it('di notte (22:30 a Roma, ora del server) chiede comunque, dice «Fuori orario» e ritenta ogni 5 minuti', async () => {
    vi.setSystemTime(NOTTE)
    fetchFinto.mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-fuori-orario').textContent).toBe('Fuori orario')
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(chiamateCodice()).toBe(1)
    await avanza(5 * 60_000 + 100)
    expect(chiamateCodice()).toBe(2)
    expect(screen.getByTestId('schermo-fuori-orario')).toBeTruthy()
  })

  it('l’ora la decide il server: con il computer indietro di 2 ore, alle 7:45 vere il codice si vede', async () => {
    vi.setSystemTime(new Date('2026-11-10T04:45:00Z')) // il computer dice 05:45 a Roma (notte)
    fetchFinto.mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111', 200, new Date('2026-11-10T06:45:00Z'))) // 07:45 a Roma
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.queryByTestId('schermo-fuori-orario')).toBeNull()
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
  })

  it('all’alba (06:00 a Roma) richiede subito il codice, senza aspettare i 5 minuti', async () => {
    vi.setSystemTime(new Date('2026-11-10T04:58:00Z')) // 05:58 a Roma
    fetchFinto.mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-fuori-orario')).toBeTruthy()
    await avanza(2 * 60_000 + 2000)
    expect(chiamateCodice()).toBe(2)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
  })

  it('una richiesta che non risponde mai: dopo la scadenza il codice sparisce, e dopo 5 secondi cade', async () => {
    fetchFinto
      .mockResolvedValueOnce(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
      .mockImplementation(() => new Promise(() => undefined))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
    await avanza(7000 + 3000) // scade il QR (7 s) + 2 s di margine + un tic
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(document.body.textContent).not.toContain('111111')
    // Richiesta ancora in viaggio: stato neutro, non il rosso «avvisa la segreteria».
    expect(screen.queryByTestId('schermo-non-disponibile')).toBeNull()
    expect(screen.getByTestId('schermo-aggiorno').textContent).toBe('Aggiorno il codice…')
    expect(fetchFinto).toHaveBeenCalledTimes(2)
    await avanza(5000) // la richiesta appesa cade dopo 5 secondi: errore e log, non attesa infinita
    expect(h.log).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('schermo-non-disponibile')).toBeTruthy() // il rosso solo dopo il timeout
    await avanza(2100) // dopo un timeout il primo nuovo tentativo parte dopo 2 s, non 10
    expect(fetchFinto).toHaveBeenCalledTimes(3)
  })

  it('al risveglio del computer (orologio avanti di un’ora) il vecchio codice non si vede e parte una richiesta', async () => {
    fetchFinto
      .mockResolvedValueOnce(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
      .mockImplementation(() => new Promise(() => undefined))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
    vi.setSystemTime(new Date(Date.now() + 3_600_000))
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(fetchFinto).toHaveBeenCalledTimes(2)
  })

  it('quando torna la rete (evento online) richiede subito', async () => {
    fetchFinto.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-non-disponibile')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(fetchFinto).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
  })

  it('schermo non abbinato (401): testo suo e nuovo tentativo ogni 5 minuti, non ogni 10 secondi', async () => {
    fetchFinto.mockImplementation(async () => risposta('', '', 401))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-non-abbinato').textContent).toContain('riabbinalo')
    await avanza(60_000)
    expect(fetchFinto).toHaveBeenCalledTimes(1)
    await avanza(4 * 60_000 + 1000)
    expect(fetchFinto).toHaveBeenCalledTimes(2)
  })

  it('timbrature non attive (409): testo suo e nuovo tentativo ogni minuto', async () => {
    fetchFinto.mockImplementation(async () => risposta('', '', 409))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-spento').textContent).toBe('Timbrature non ancora attive in questa sede')
    await avanza(50_000)
    expect(fetchFinto).toHaveBeenCalledTimes(1)
    await avanza(11_000) // sede accesa alle 7:55: entro un minuto il codice c'è
    expect(fetchFinto).toHaveBeenCalledTimes(2)
  })

  it('misure legate all’altezza: QR e cifre stanno in 1366×650 senza scorrere', async () => {
    fetchFinto.mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    const cifre = screen.getByTestId('schermo-cifre') as HTMLElement
    expect(cifre.className).toMatch(/clamp\(3\.5rem,\d+vh,9rem\)/)
    const img = screen.getByAltText('Codice QR per timbrare') as HTMLImageElement
    expect(img.className).toMatch(/w-\[clamp\(240px,\d+vh,\d+px\)\]/)
    expect(document.body.innerHTML).not.toContain('9rem]')
  })

  it('il corpo che si blocca dopo le intestazioni cade comunque dopo 5 secondi', async () => {
    fetchFinto.mockImplementation(async () => ({ ok: true, status: 200, json: () => new Promise(() => undefined) }))
    render(<SchermoTimbrature />)
    await avanza(5100)
    expect(screen.getByTestId('schermo-non-disponibile')).toBeTruthy()
  })

  it('quando la pagina si nasconde il codice sparisce: al ritorno non si vede per un attimo quello vecchio', async () => {
    fetchFinto.mockImplementation(async () => risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-cifre')).toBeTruthy()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  })

  describe('rilascio nuovo, di notte', () => {
    let ricarica: ReturnType<typeof vi.fn>
    const servendo = (versione: string | null | 'errore') => async (url: string) => {
      if (url === '/api/versione') {
        if (versione === 'errore') throw new TypeError('Failed to fetch')
        return new Response(JSON.stringify({ versione }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return risposta('KVT1:aaaaaaaaaaaaaaaa', '111111')
    }
    beforeEach(() => {
      ricarica = vi.fn()
      vi.stubGlobal('location', { ...window.location, reload: ricarica })
      sessionStorage.clear()
    })
    const chiamateVersione = () => fetchFinto.mock.calls.filter((c) => c[0] === '/api/versione').length

    it('versione diversa: una sola ricarica per notte', async () => {
      vi.setSystemTime(NOTTE)
      fetchFinto.mockImplementation(servendo('b'.repeat(40)))
      render(<SchermoTimbrature />)
      await avanza(0)
      expect(ricarica).toHaveBeenCalledTimes(1)
      await avanza(12 * 60_000) // altri giri notturni: niente nuove richieste di versione
      expect(chiamateVersione()).toBe(1)
    })

    it('versione uguale: nessuna ricarica', async () => {
      vi.setSystemTime(NOTTE)
      fetchFinto.mockImplementation(servendo('a'.repeat(40)))
      render(<SchermoTimbrature />)
      await avanza(0)
      expect(chiamateVersione()).toBe(1)
      expect(ricarica).not.toHaveBeenCalled()
    })

    it('di giorno: nessun controllo e nessuna ricarica', async () => {
      fetchFinto.mockImplementation(servendo('b'.repeat(40)))
      render(<SchermoTimbrature />)
      await avanza(0)
      expect(chiamateVersione()).toBe(0)
      expect(ricarica).not.toHaveBeenCalled()
    })

    it('controllo fallito: nessuna ricarica e una riga di log', async () => {
      vi.setSystemTime(NOTTE)
      fetchFinto.mockImplementation(servendo('errore'))
      render(<SchermoTimbrature />)
      await avanza(0)
      expect(ricarica).not.toHaveBeenCalled()
      expect(h.log).toHaveBeenCalledTimes(1)
    })
  })

  it('non porta barra, menu o link del registro', async () => {
    fetchFinto.mockResolvedValue(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryAllByRole('navigation')).toHaveLength(0)
  })
})
