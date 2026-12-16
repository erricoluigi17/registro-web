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
vi.mock('@/lib/logging/client', () => ({
  logClient: h.log,
  nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'sconosciuto'),
}))

import { SchermoTimbrature } from '@/app/schermo/SchermoTimbrature'

const MATTINA = new Date('2026-11-10T09:00:00Z') // 10:00 a Roma
const NOTTE = new Date('2026-11-10T21:30:00Z') // 22:30 a Roma

const risposta = (qr: string, cifre: string, status = 200) =>
  new Response(
    JSON.stringify(
      status === 200
        ? { sede: 'Kidville di Prova', qr, cifre, qrScadeTraMs: 7000, cifreScadeTraMs: 15000, oraServer: new Date(Date.now()).toISOString() }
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
      .mockResolvedValue(risposta('KVT1:cccccccccccccccc', '333333'))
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

  it.each([401, 409, 500])('con una risposta %i nasconde il codice', async (status) => {
    fetchFinto.mockResolvedValue(risposta('', '', status))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.queryByTestId('schermo-cifre')).toBeNull()
    expect(screen.getByTestId('schermo-non-disponibile')).toBeTruthy()
    expect(h.log).toHaveBeenCalledTimes(1)
  })

  it('di notte (22:30 a Roma) non chiede il codice, dice «Fuori orario» e chiede ogni 5 minuti', async () => {
    vi.setSystemTime(NOTTE)
    fetchFinto.mockResolvedValue(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-fuori-orario').textContent).toBe('Fuori orario')
    expect(fetchFinto).not.toHaveBeenCalled()
    await avanza(5 * 60_000 + 100)
    expect(fetchFinto).not.toHaveBeenCalled() // è ancora notte: ricontrolla l'ora, non il server
    expect(screen.getByTestId('schermo-fuori-orario')).toBeTruthy()
  })

  it('all’alba (06:00 a Roma) torna a chiedere il codice', async () => {
    vi.setSystemTime(new Date('2026-11-10T04:58:00Z')) // 05:58 a Roma
    fetchFinto.mockResolvedValue(risposta('KVT1:aaaaaaaaaaaaaaaa', '111111'))
    render(<SchermoTimbrature />)
    await avanza(0)
    expect(screen.getByTestId('schermo-fuori-orario')).toBeTruthy()
    await avanza(5 * 60_000)
    expect(fetchFinto).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('schermo-cifre').textContent).toBe('111111')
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
