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
import { render, screen, waitFor, act, cleanup } from '@testing-library/react'

const jsQR = vi.fn()
// `gancio` scatta nell'istante in cui il componente legge `default` dal modulo appena importato: cioè DENTRO la finestra
// «import finito, controllo non ancora fatto». Serve a smontare esattamente lì, dove un controllo mancante lascia partire la fotocamera.
const gancio = vi.hoisted(() => ({ fn: null as null | (() => void) }))
vi.mock('jsqr', () => ({
  get default() {
    gancio.fn?.()
    return (...a: unknown[]) => jsQR(...a)
  },
}))
const piattaforma = vi.fn(() => 'web')
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => piattaforma() } }))
// La versione dell'app: si finge `leggiVersione`, il confronto è quello vero.
const leggiVersione = vi.fn()
vi.mock('@/lib/native/aggiornamento-app', async () => {
  const vero = await vi.importActual<typeof import('@/lib/native/aggiornamento-app')>('@/lib/native/aggiornamento-app')
  return { confrontaVersioni: vero.confrontaVersioni, leggiVersione: () => leggiVersione() }
})
vi.mock('@/lib/logging/client', () => ({
  logClient: vi.fn(),
  nomeErrore: (e: unknown) => (e instanceof Error ? e.name : 'ignoto'),
}))

import { LettoreQr } from '@/components/features/teacher/LettoreQr'
import { logClient } from '@/lib/logging/client'

const CODICE = 'AbCdEfGh01234567' // 16 caratteri base64url

function nuovoStream() {
  const ascoltatori: Record<string, () => void> = {}
  const traccia = {
    stop: vi.fn(),
    addEventListener: (nome: string, f: () => void) => { ascoltatori[nome] = f },
    removeEventListener: vi.fn(),
    termina: () => ascoltatori.ended?.(),
  }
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
  gancio.fn = null
  piattaforma.mockReturnValue('web')
  leggiVersione.mockReset()
  vi.mocked(logClient).mockClear()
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
    const gum = vi.fn().mockReturnValue(new Promise<MediaStream>(r => { risolvi = r }))
    conCamera(gum)
    const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
    await waitFor(() => expect(gum).toHaveBeenCalled())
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

  describe('avvio: nessuna fotocamera chiesta fuori tempo', () => {
    it('smontato mentre il pezzo di lettura si scarica: nessuna richiesta', async () => {
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      unmount() // subito, prima che l'import dinamico abbia risposto
      await act(async () => { await new Promise(r => setTimeout(r, 50)) })
      expect(gum).not.toHaveBeenCalled()
    })

    it('smontato PROPRIO mentre l\'import finisce: nessuna richiesta', async () => {
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      gancio.fn = () => unmount()
      await act(async () => { await new Promise(r => setTimeout(r, 50)) })
      expect(gum).not.toHaveBeenCalled()
    })

    it('«attivo» torna falso durante l\'import: nessuna richiesta', async () => {
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      const { rerender } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      rerender(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await act(async () => { await new Promise(r => setTimeout(r, 50)) })
      expect(gum).not.toHaveBeenCalled()
    })

    it('vero → falso → vero di fila: una sola richiesta viva alla volta', async () => {
      let vive = 0
      let massimo = 0
      const risolutori: Array<(s: MediaStream) => void> = []
      const gum = vi.fn(() => {
        vive++
        massimo = Math.max(massimo, vive)
        return new Promise<MediaStream>(r => { risolutori.push(s => { vive--; r(s) }) })
      })
      conCamera(gum)
      const { rerender } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
      rerender(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      rerender(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await act(async () => { await new Promise(r => setTimeout(r, 50)) })
      expect(gum).toHaveBeenCalledTimes(1) // la seconda aspetta la prima
      const prima = nuovoStream()
      await act(async () => { risolutori[0](prima.stream) })
      expect(prima.traccia.stop).toHaveBeenCalled() // arrivata fuori tempo: si spegne
      const seconda = nuovoStream()
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(2))
      await act(async () => { risolutori[1](seconda.stream) })
      expect(massimo).toBe(1)
    })
  })

  describe('ritorno dal secondo piano', () => {
    const nascondi = (nascosto: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => nascosto })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    }

    it('riparte se il codice non è stato letto', async () => {
      const gum = vi.fn().mockImplementation(async () => nuovoStream().stream)
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(jsQR).toHaveBeenCalled())
      nascondi(true)
      nascondi(false)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(2))
    })

    it('NON riparte dopo la consegna del codice', async () => {
      const gum = vi.fn().mockImplementation(async () => nuovoStream().stream)
      conCamera(gum)
      jsQR.mockReturnValue({ data: `KVT1:${CODICE}` })
      const onCodice = vi.fn()
      render(<LettoreQr attivo onCodice={onCodice} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(onCodice).toHaveBeenCalled())
      nascondi(true)
      nascondi(false)
      await act(async () => { await new Promise(r => setTimeout(r, 100)) })
      expect(gum).toHaveBeenCalledTimes(1)
    })

    it('secondo piano e ritorno mentre la richiesta è in volo: alla fine la fotocamera è aperta, una sola', async () => {
      const risolutori: Array<(s: MediaStream) => void> = []
      const gum = vi.fn(() => new Promise<MediaStream>(r => { risolutori.push(r) }))
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
      nascondi(true)
      nascondi(false)
      const prima = nuovoStream()
      await act(async () => { risolutori[0](prima.stream) })
      expect(prima.traccia.stop).toHaveBeenCalled()
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(2))
      const seconda = nuovoStream()
      await act(async () => { risolutori[1](seconda.stream) })
      await waitFor(() => expect(jsQR).toHaveBeenCalled())
      expect(seconda.traccia.stop).not.toHaveBeenCalled()
    })

    it('non lancia una seconda richiesta mentre una è in volo', async () => {
      const gum = vi.fn(() => new Promise<MediaStream>(() => {}))
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
      nascondi(false)
      nascondi(true)
      nascondi(false)
      await act(async () => { await new Promise(r => setTimeout(r, 100)) })
      expect(gum).toHaveBeenCalledTimes(1)
    })
  })

  describe('app Android vecchia (1.2, senza CAMERA nel manifest)', () => {
    it('1.2: nessuna richiesta, motivo «non_supportato» e invito ad aggiornare', async () => {
      piattaforma.mockReturnValue('android')
      leggiVersione.mockResolvedValue('1.2')
      const gum = vi.fn()
      conCamera(gum)
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await waitFor(() => expect(onNon).toHaveBeenCalledWith('non_supportato'))
      expect(gum).not.toHaveBeenCalled()
      expect((await screen.findByRole('status')).textContent).toMatch(/aggiorna l.app dal Play Store/i)
    })

    it.each([['1.3'], ['1.10'], ['timeout']])('versione %s: la fotocamera si prova', async v => {
      piattaforma.mockReturnValue('android')
      leggiVersione.mockResolvedValue(v)
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
    })

    it('versione che non si riesce a leggere (errore del plugin): si prova la fotocamera', async () => {
      piattaforma.mockReturnValue('android')
      leggiVersione.mockRejectedValue(new Error('x'))
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
    })

    it.each([['ios'], ['web']])('%s: parte senza guardare la versione', async p => {
      piattaforma.mockReturnValue(p)
      const gum = vi.fn().mockResolvedValue(nuovoStream().stream)
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
      expect(leggiVersione).not.toHaveBeenCalled()
    })
  })

  describe('anteprima ferma e registri', () => {
    it('play() che fallisce → «errore», e tutto si ferma', async () => {
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(errore('NotAllowedError'))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await waitFor(() => expect(onNon).toHaveBeenCalledWith('errore'))
      expect(traccia.stop).toHaveBeenCalled()
    })

    it('traccia che finisce (altra app, interruzione) → «errore», e tutto si ferma', async () => {
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await waitFor(() => expect(jsQR).toHaveBeenCalled())
      act(() => { traccia.termina() })
      await waitFor(() => expect(onNon).toHaveBeenCalledWith('errore'))
      expect(traccia.stop).toHaveBeenCalled()
    })

    it('«errore» si registra a livello error, il rifiuto dell\'utente resta warn', async () => {
      conCamera(vi.fn().mockRejectedValue(errore('AbortError')))
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(logClient).toHaveBeenCalled())
      expect(vi.mocked(logClient).mock.calls[0][0]).toMatchObject({ livello: 'error', campi: { esito: 'errore' } })
      vi.mocked(logClient).mockClear()
      cleanup()
      conCamera(vi.fn().mockRejectedValue(errore('NotAllowedError')))
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(logClient).toHaveBeenCalled())
      expect(vi.mocked(logClient).mock.calls[0][0]).toMatchObject({ livello: 'warn', campi: { esito: 'negato' } })
    })

    it('la lettura riuscita lascia una riga con i millisecondi e MAI il codice', async () => {
      conCamera(vi.fn().mockResolvedValue(nuovoStream().stream))
      jsQR.mockReturnValue({ data: `KVT1:${CODICE}` })
      const onCodice = vi.fn()
      render(<LettoreQr attivo onCodice={onCodice} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(onCodice).toHaveBeenCalled())
      const riga = vi.mocked(logClient).mock.calls.map(c => c[0]).find(r => r.messaggio === 'timbrature-lettore-codice-letto')
      expect(riga).toBeDefined()
      expect(typeof riga!.campi!.ms).toBe('number')
      expect(JSON.stringify(riga)).not.toContain(CODICE)
    })
  })

  describe('richiesta che non risponde mai', () => {
    afterEach(() => { vi.useRealTimers() })
    const passa = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

    it('dopo 20 secondi si libera il lucchetto, si logga error e si chiede di nuovo; la prima, se arriva tardi, si spegne senza toccare la nuova', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const risolutori: Array<(s: MediaStream) => void> = []
      const gum = vi.fn(() => new Promise<MediaStream>(r => { risolutori.push(r) }))
      conCamera(gum)
      const { rerender } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await passa(50)
      expect(gum).toHaveBeenCalledTimes(1)
      rerender(<LettoreQr attivo={false} onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      rerender(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await passa(19_000)
      expect(gum).toHaveBeenCalledTimes(1)
      await passa(1_500)
      expect(gum).toHaveBeenCalledTimes(2)
      const riga = vi.mocked(logClient).mock.calls.map(c => c[0]).find(r => r.messaggio === 'timbrature-lettore-richiesta-appesa')
      expect(riga).toMatchObject({ livello: 'error' })
      const nuova = nuovoStream()
      await act(async () => { risolutori[1](nuova.stream) })
      await passa(300)
      const tardiva = nuovoStream()
      await act(async () => { risolutori[0](tardiva.stream) })
      expect(tardiva.traccia.stop).toHaveBeenCalled()
      expect(nuova.traccia.stop).not.toHaveBeenCalled()
    })

    it('la propria richiesta, dopo 30 secondi senza risposta: solo una riga di log, non si annulla', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      let risolvi: (s: MediaStream) => void = () => {}
      const gum = vi.fn(() => new Promise<MediaStream>(r => { risolvi = r }))
      conCamera(gum)
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await passa(29_000)
      expect(vi.mocked(logClient).mock.calls.some(c => c[0].messaggio === 'timbrature-lettore-richiesta-lenta')).toBe(false)
      await passa(1_500)
      expect(vi.mocked(logClient).mock.calls.some(c => c[0].messaggio === 'timbrature-lettore-richiesta-lenta')).toBe(true)
      expect(onNon).not.toHaveBeenCalled()
      const { stream, traccia } = nuovoStream()
      await act(async () => { risolvi(stream) })
      await passa(300)
      expect(traccia.stop).not.toHaveBeenCalled() // la persona stava leggendo il dialogo: la richiesta vale ancora
    })

    it('i timer si puliscono allo smontaggio: nessuna riga dopo', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      conCamera(vi.fn(() => new Promise<MediaStream>(() => {})))
      const { unmount } = render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await passa(50)
      unmount()
      vi.mocked(logClient).mockClear()
      await passa(60_000)
      expect(logClient).not.toHaveBeenCalled()
    })
  })

  describe('fine della traccia e secondo piano (Android toglie la fotocamera da solo)', () => {
    afterEach(() => { vi.useRealTimers() })
    const passa = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    const nascondi = (nascosto: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => nascosto })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    }

    it('la traccia finisce PRIMA del cambio di visibilità: nessun falso guasto', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await passa(300)
      act(() => { traccia.termina() })
      await passa(100)
      nascondi(true)
      await passa(1_000)
      expect(onNon).not.toHaveBeenCalled()
    })

    it('il cambio di visibilità arriva PRIMA della fine della traccia: nessun falso guasto', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await passa(300)
      nascondi(true)
      act(() => { traccia.termina() })
      await passa(1_000)
      expect(onNon).not.toHaveBeenCalled()
    })

    it('app già in secondo piano ma l\'evento di visibilità non è ancora arrivato: nessun falso guasto', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await passa(300)
      act(() => { traccia.termina() })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }) // senza `visibilitychange`
      await passa(1_000)
      expect(onNon).not.toHaveBeenCalled()
    })

    it('la traccia finisce con l\'app in primo piano: dopo 300 ms è un guasto', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { stream, traccia } = nuovoStream()
      conCamera(vi.fn().mockResolvedValue(stream))
      const onNon = vi.fn()
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={onNon} />)
      await passa(300)
      act(() => { traccia.termina() })
      await passa(200)
      expect(onNon).not.toHaveBeenCalled()
      await passa(200)
      expect(onNon).toHaveBeenCalledWith('errore')
    })
  })

  describe('«visibile» senza «nascosto» mentre la richiesta è in volo', () => {
    it('una sola richiesta, e la prima traccia non si ferma', async () => {
      let risolvi: (s: MediaStream) => void = () => {}
      const gum = vi.fn(() => new Promise<MediaStream>(r => { risolvi = r }))
      conCamera(gum)
      render(<LettoreQr attivo onCodice={vi.fn()} onNonDisponibile={vi.fn()} />)
      await waitFor(() => expect(gum).toHaveBeenCalledTimes(1))
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      const { stream, traccia } = nuovoStream()
      await act(async () => { risolvi(stream) })
      await waitFor(() => expect(jsQR).toHaveBeenCalled())
      expect(gum).toHaveBeenCalledTimes(1)
      expect(traccia.stop).not.toHaveBeenCalled()
    })
  })
})
