/**
 * @vitest-environment jsdom
 *
 * Il lettore QR della pagina di timbratura dell'insegnante.
 *
 * Quello che si prova, e perché: la fotocamera si chiede solo dopo il tocco (`attivo`), ogni
 * ragione per cui non si apre diventa UN motivo da elenco chiuso, il QR di un altro uso non
 * consegna niente, quello giusto consegna 16 caratteri UNA volta sola, e le tracce si fermano
 * sempre (smontaggio, `attivo` falso, app in secondo piano) — una fotocamera rimasta accesa è
 * la lucina verde che l'insegnante non perdona.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'

const jsQR = vi.fn()
vi.mock('jsqr', () => ({ default: (...a: unknown[]) => jsQR(...a) }))
vi.mock('@/lib/logging/client', () => ({
  logClient: vi.fn(),
  nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'ignoto'),
}))

import { LettoreQr } from '@/components/features/teacher/LettoreQr'

const CODICE = 'AbCdEfGh01234567' // 16 caratteri base64url

function nuovoStream() {
  const traccia = { stop: vi.fn() }
  return { traccia, stream: { getTracks: () => [traccia] } as unknown as MediaStream }
}

function errore(nome: string) {
  const e = new Error(nome)
  e.name = nome
  return e
}

let drawImage: ReturnType<typeof vi.fn>
let getImageData: ReturnType<typeof vi.fn>

beforeEach(() => {
  jsQR.mockReset()
  jsQR.mockReturnValue(null)
  drawImage = vi.fn()
  getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => ({
    data: new Uint8ClampedArray(w * h * 4),
    width: w,
    height: h,
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ({ drawImage, getImageData })) as unknown as HTMLCanvasElement['getContext'],
  )
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 1920 })
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 1080 })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

function conCamera(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
}

describe('LettoreQr', () => {
  it('non chiede la fotocamera finché non è attivo', () => {
    const gum = vi.fn()
    conCamera(gum)
    render(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    expect(gum).not.toHaveBeenCalled()
  })

  it('chiede la fotocamera posteriore, senza audio, quando diventa attivo', async () => {
    const { stream } = nuovoStream()
    const gum = vi.fn().mockResolvedValue(stream)
    conCamera(gum)
    const { rerender } = render(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    rerender(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
    expect(gum.mock.calls[0][0]).toMatchObject({ audio: false, video: { facingMode: { ideal: 'environment' } } })
  })

  it('permesso negato → motivo «negato»', async () => {
    conCamera(vi.fn().mockRejectedValue(errore('NotAllowedError')))
    const onNon = vi.fn()
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
    await waitFor(() => expect(onNon).toHaveBeenCalledWith('negato'))
    expect(onNon).toHaveBeenCalledTimes(1)
  })

  it('fotocamera assente → motivo «assente»', async () => {
    conCamera(vi.fn().mockRejectedValue(errore('NotFoundError')))
    const onNon = vi.fn()
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
    await waitFor(() => expect(onNon).toHaveBeenCalledWith('assente'))
  })

  it('API assente → motivo «non_supportato»', async () => {
    const onNon = vi.fn()
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
    await waitFor(() => expect(onNon).toHaveBeenCalledWith('non_supportato'))
  })

  it('un guasto qualunque → motivo «errore», e il testo del guasto non si propaga', async () => {
    conCamera(vi.fn().mockRejectedValue(errore('AbortError')))
    const onNon = vi.fn()
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
    await waitFor(() => expect(onNon).toHaveBeenCalledWith('errore'))
  })

  it('riduce il fotogramma a 640 px di lato massimo', async () => {
    const { stream } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    const [, w, h] = jsQR.mock.calls[0]
    expect(w).toBe(640)
    expect(h).toBe(360)
  })

  it('un QR estraneo non consegna niente e la lettura continua', async () => {
    const { stream } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    jsQR.mockReturnValue({ data: 'https://esempio.test/altro' })
    const onCodice = vi.fn()
    render(<LettoreQr attivo onCodice={onCodice} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(onCodice).not.toHaveBeenCalled()
  })

  it('un QR con prefisso giusto ma lunghezza sbagliata è ignorato', async () => {
    const { stream } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    jsQR.mockReturnValue({ data: 'KVT1:corto' })
    const onCodice = vi.fn()
    render(<LettoreQr attivo onCodice={onCodice} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(onCodice).not.toHaveBeenCalled()
  })

  it('il QR giusto consegna i 16 caratteri UNA volta, poi ferma tutto', async () => {
    const { stream, traccia } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    jsQR.mockReturnValue({ data: `KVT1:${CODICE}` })
    const onCodice = vi.fn()
    render(<LettoreQr attivo onCodice={onCodice} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(onCodice).toHaveBeenCalledWith(CODICE))
    await waitFor(() => expect(traccia.stop).toHaveBeenCalled())
    const letture = jsQR.mock.calls.length
    await new Promise(r => setTimeout(r, 400))
    expect(jsQR.mock.calls.length).toBe(letture)
    expect(onCodice).toHaveBeenCalledTimes(1)
  })

  it('ferma le tracce allo smontaggio', async () => {
    const { stream, traccia } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    unmount()
    expect(traccia.stop).toHaveBeenCalled()
  })

  it('ferma le tracce quando attivo torna falso', async () => {
    const { stream, traccia } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    const { rerender } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    rerender(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    expect(traccia.stop).toHaveBeenCalled()
  })

  it('se si smonta prima che la fotocamera risponda, la traccia arrivata dopo si ferma subito', async () => {
    const { stream, traccia } = nuovoStream()
    let risolvi: (s: MediaStream) => void = () => {}
    conCamera(vi.fn().mockReturnValue(new Promise<MediaStream>(r => { risolvi = r })))
    const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    unmount()
    await act(async () => { risolvi(stream) })
    expect(traccia.stop).toHaveBeenCalled()
  })

  it('ferma le tracce quando l\'app va in secondo piano', async () => {
    const { stream, traccia } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(traccia.stop).toHaveBeenCalled()
  })

  it('non salva né mostra fotogrammi: il canvas non entra nel documento', async () => {
    const { stream } = nuovoStream()
    conCamera(vi.fn().mockResolvedValue(stream))
    const { container } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('quando non è disponibile lo dice a parole, con il modo di riattivarla se negata', async () => {
    conCamera(vi.fn().mockRejectedValue(errore('NotAllowedError')))
    render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    const avviso = await screen.findByRole('status')
    expect(avviso.textContent).toMatch(/impostazioni/i)
  })
})
