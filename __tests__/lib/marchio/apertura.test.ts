import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decidiApertura } from '@/lib/marchio/apertura'

const base = { nativa: true, giaVista: false, ultimoGiorno: '2026-12-31', oggi: '2027-01-01', daAvvio: 900 }

describe('decidiApertura', () => {
  it.each([
    ['nel browser: mai', { ...base, nativa: false }, null],
    ['già vista in questa apertura dell’app: mai', { ...base, giaVista: true }, null],
    ['prima volta del giorno: completa', base, 'completa'],
    ['mai aperta prima: completa', { ...base, ultimoGiorno: null }, 'completa'],
    ['seconda volta nello stesso giorno: veloce', { ...base, ultimoGiorno: '2027-01-01' }, 'veloce'],
    ['pagina arrivata dopo che l’immagine fissa è già sparita: mai', { ...base, daAvvio: 6000 }, null],
  ])('%s', (_nome, dati, atteso) => expect(decidiApertura(dati)).toBe(atteso))
})

describe('leggiApertura', () => {
  const nativa = vi.fn(() => true)
  const carica = async () => {
    vi.resetModules()
    vi.doMock('@/lib/push/native-register', () => ({ isNativeApp: nativa }))
    return import('@/lib/marchio/apertura')
  }
  const guasto = () => { throw new DOMException('negato', 'SecurityError') }
  const finta = (voci: Record<string, string> = {}) => ({
    getItem: (k: string) => voci[k] ?? null, setItem: (k: string, v: string) => { voci[k] = v },
  })

  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.spyOn(performance, 'now').mockReturnValue(900)
    nativa.mockReturnValue(true)
    sessionStorage.clear()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('completa la prima volta, poi veloce lo stesso giorno, e mai due volte nella stessa apertura', async () => {
    const a = await carica()
    expect(a.leggiApertura()).toBe('completa')
    a.segnaApertura()
    const ricaricata = await carica()
    expect(ricaricata.leggiApertura()).toBeNull()
    sessionStorage.clear() // l'app è stata chiusa e riaperta
    expect((await carica()).leggiApertura()).toBe('veloce')
  })

  it('rete lentissima: niente velo sulla pagina già visibile, nemmeno alla ricarica dopo', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(9000)
    expect((await carica()).leggiApertura()).toBeNull()
    vi.spyOn(performance, 'now').mockReturnValue(900)
    expect((await carica()).leggiApertura()).toBeNull()
  })

  it('la risposta non cambia finché la pagina vive', async () => {
    const a = await carica()
    a.leggiApertura()
    a.segnaApertura()
    expect(a.leggiApertura()).toBe('completa')
    a.chiudiApertura()
    expect(a.leggiApertura()).toBeNull()
  })

  it('localStorage negato: veloce, senza eccezioni', async () => {
    vi.stubGlobal('localStorage', { getItem: guasto, setItem: guasto })
    const a = await carica()
    expect(a.leggiApertura()).toBe('veloce')
    expect(() => a.segnaApertura()).not.toThrow()
  })

  it('sessionStorage negato: nessuna apertura (si ripeterebbe a ogni pagina)', async () => {
    vi.stubGlobal('sessionStorage', { getItem: guasto, setItem: guasto })
    expect((await carica()).leggiApertura()).toBeNull()
  })

  it('?apertura= la forza per la prova: solo su anteprima e localhost', async () => {
    nativa.mockReturnValue(false)
    const su = async (hostname: string, search: string) => {
      vi.stubGlobal('location', { hostname, search })
      return (await carica()).leggiApertura()
    }
    expect(await su('ramo-prova.vercel.app', '?apertura=completa')).toBe('completa')
    expect(await su('localhost', '?apertura=veloce')).toBe('veloce')
    expect(await su('localhost', '?apertura=altro')).toBeNull()
    expect(await su('app.kidville.it', '?apertura=completa')).toBeNull()
    expect(await su('vercel.app.altro.it', '?apertura=completa')).toBeNull()
  })

  it('si usa una sede finta di memoria anche con chiavi estranee', async () => {
    vi.stubGlobal('localStorage', finta({ 'kv:apertura-giorno': 'non-una-data' }))
    expect((await carica()).leggiApertura()).toBe('completa')
  })
})
