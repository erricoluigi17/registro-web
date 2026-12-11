import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

import itShared from '../../messages/it/shared.json'
import itServizi from '../../messages/it/teacherServizi.json'
import { SEDE_A } from '../fixtures/sedi'

/**
 * LA GALLERIA DELL'INSEGNANTE, «QUANDO PUBBLICARE» SUL RAMO DEL VIDEO NATIVO (app 1.2): `avviaVideoNativo`.
 *
 * Il ramo nativo ha il suo `avviaVideoNativo` (nessun `File`, i byte li spedisce il sistema operativo) e va provato a parte:
 * con «Programma» l'apertura porta `programmata_per` (cifre di Roma) e NON `giorno_competenza`; con «Subito» gli argomenti
 * sono quelli di oggi. Il ruolo è di segreteria, perché solo lì `giorno_competenza` esiste.
 * «Adesso» è fisso: mercoledì 16/12/2026, 10:00 a Roma (orario proposto: oggi alle 16:00).
 */

const h = vi.hoisted(() => ({
  logClient: vi.fn(),
  disponibili: vi.fn(),
  scegliMedia: vi.fn(),
  annullaScelta: vi.fn(),
  ascoltaPreparazione: vi.fn(),
  leggiFoto: vi.fn(),
  scartaScelti: vi.fn(),
  accodaVideo: vi.fn(),
  elenco: vi.fn(),
  annulla: vi.fn(),
  dimentica: vi.fn(),
  ascoltaCaricamenti: vi.fn(),
  elaboraFoto: vi.fn(),
  accodaFoto: vi.fn(),
  listaFoto: vi.fn(),
}))

vi.mock('@/lib/logging/client', () => ({
  logClient: h.logClient,
  nomeErrore: (e: unknown) => (e instanceof Error ? e.constructor.name : 'Sconosciuto'),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  useParams: () => ({}),
  usePathname: () => '/teacher/gallery',
}))
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: DOCENTE, role: 'educator', ready: true }),
}))
vi.mock('@/lib/media/processing', async (originale) => ({
  ...(await originale<typeof import('@/lib/media/processing')>()),
  processImageWithWatermark: h.elaboraFoto,
}))
vi.mock('@/lib/gallery/coda-foto', async (originale) => ({
  ...(await originale<typeof import('@/lib/gallery/coda-foto')>()),
  accodaFotoGalleria: h.accodaFoto,
  listaFotoInCoda: h.listaFoto,
}))
vi.mock('@/lib/native/camera', () => ({
  fotocameraNativaDisponibile: vi.fn(() => true),
  scegliFotoNativa: vi.fn(async () => []),
}))
vi.mock('@/lib/native/caricamenti-nativi', async (originale) => ({
  ...(await originale<typeof import('@/lib/native/caricamenti-nativi')>()),
  caricamentiNativiDisponibili: h.disponibili,
  scegliMedia: h.scegliMedia,
  annullaScelta: h.annullaScelta,
  ascoltaPreparazione: h.ascoltaPreparazione,
  leggiFoto: h.leggiFoto,
  scartaScelti: h.scartaScelti,
  accodaVideo: h.accodaVideo,
  elenco: h.elenco,
  annulla: h.annulla,
  dimentica: h.dimentica,
  ascoltaCaricamenti: h.ascoltaCaricamenti,
}))
// framer-motion → render diretto (deterministico in jsdom: niente animazioni di ingresso e di uscita fra i passi)
vi.mock('framer-motion', async () => {
  const React = await import('react')
  const strip = (props: Record<string, unknown>) => {
    const { initial, animate, exit, variants, transition, whileHover, whileTap, layout, ...rest } = props
    void initial; void animate; void exit; void variants; void transition; void whileHover; void whileTap; void layout
    return rest
  }
  // Un componente per TAG, creato una volta: se `motion.div` ne creasse uno nuovo a ogni accesso, ogni render
  // cambierebbe il TIPO dell'elemento e React smonterebbe e rimonterebbe tutto il sotto-albero (e con lui
  // gli effetti: una rilevazione che parte, viene scartata e riparte, all'infinito).
  const cache: Record<string, unknown> = {}
  const motion = new Proxy({}, {
    get: (_t, tag: string) => (cache[tag] ??= React.forwardRef(function M(
      { children, ...props }: { children?: React.ReactNode }, ref: React.Ref<HTMLElement>,
    ) { return React.createElement(tag, { ...strip(props), ref }, children) })),
  })
  return { motion, AnimatePresence: ({ children }: { children?: React.ReactNode }) => children }
})
vi.mock('@/lib/offline/syncEngine', () => ({
  saveLocalGalleryMedia: vi.fn(async () => undefined),
  syncPendingGalleryMedia: vi.fn(async () => undefined),
}))
vi.mock('@/lib/offline/db', () => ({}))
vi.mock('@/lib/media/video/upload', () => ({
  creaArchivioCaricamenti: vi.fn(async () => ({
    leggi: async () => undefined, elenca: async () => [], scrivi: async () => undefined, aggiorna: async () => undefined,
    elimina: async () => undefined, leggiByte: async () => new Blob(['x']), scriviByte: async () => undefined, eliminaByte: async () => undefined,
  })),
  accodaCaricamentoVideo: vi.fn(),
  caricaVideo: vi.fn(),
  potaArchivioCaricamenti: vi.fn(async () => 0),
  annullaCaricamentoVideo: vi.fn(),
  concludiCaricamentoVideo: vi.fn(),
}))

import TeacherGalleryPage from '@/app/(dashboard)/teacher/gallery/page'

const DOCENTE = 'aaaa1111-0000-4000-8000-000000000001'
const SEZIONE = 'TEST Infanzia'
const ADA = { id: 'bbbb2222-0000-4000-8000-000000000002', nome: 'Ada', cognome: 'Bianchi', consenso_privacy: true }
const INFO = { protocollo: 1, piattaforma: 'ios', motore: 'urlsession' } as const
const SHA = 'd'.repeat(64)
const MINIATURA = 'data:image/jpeg;base64,/9j/AAAA'
const ADESSO = new Date('2026-12-16T09:00:00.000Z')
const PROPOSTO = '2026-12-16T16:00'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const URL_PUT = 'https://esempio.supabase.co/storage/v1/object/upload/sign/video_originals/percorso.mov?token=TOKEN-FINTO-DELLA-PUT'
const TOKEN_RINNOVO = `kvr_${'Ab1_-'.repeat(8)}Ab1`

const videoNativo = {
  id: 'video-1', tipo: 'video' as const, nome: 'filmato-1.mov', byte: 73_000_000, mime: 'video/quicktime',
  durataSecondi: 52, miniatura: MINIATURA, sha256: SHA,
}

const json = (corpo: unknown, stato = 200) =>
  ({ ok: stato >= 200 && stato < 300, status: stato, json: async () => corpo }) as unknown as Response

let chiamate: Array<{ url: string; init?: RequestInit }> = []

function aperturaNativa(programmataPer?: string) {
  return json(
    {
      intentId: uuid(201), revisione: 1, canale: 'gallery', intent: { status: 'confirmed' },
      scadenzaCaricamentoIl: '2026-12-17T12:00:00.000Z',
      ...(programmataPer ? { programmataPer } : {}),
      job: [{
        jobId: uuid(101), chiaveIdempotenza: 'gn1-prova-1', firma: '', status: 'awaiting_upload', needs_upload: true,
        expires_at: '2026-12-17T12:00:00.000Z',
        caricamento: { protocollo: 'put', url: URL_PUT, metodo: 'PUT', intestazioni: { 'content-type': 'video/quicktime' } },
        rinnovo: { token: TOKEN_RINNOVO, scadeIl: '2026-12-19T10:00:00.000Z' },
      }],
    },
    201,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  vi.clearAllMocks()
  localStorage.clear()
  chiamate = []
  h.accodaVideo.mockImplementation(async (r: { jobId: string; intentId: string }) => ({
    jobId: r.jobId, intentId: r.intentId, utenteId: DOCENTE, scuolaId: SEDE_A, nome: 'filmato-1.mov', mime: 'video/quicktime',
    stato: 'in-coda', byteInviati: 0, byteTotali: 73_000_000, tentativi: 0, rinnovi: 0, codice: null,
    creatoIl: '2026-12-16T09:00:00.000Z', aggiornatoIl: '2026-12-16T09:00:00.000Z',
  }))
  h.elenco.mockResolvedValue({ caricamenti: [] })
  h.annulla.mockResolvedValue({ annullato: true })
  h.dimentica.mockResolvedValue({ dimenticati: 1 })
  h.ascoltaCaricamenti.mockResolvedValue(async () => undefined)
  h.elaboraFoto.mockImplementation(async (f: File) => f)
  h.accodaFoto.mockResolvedValue(undefined)
  h.listaFoto.mockResolvedValue([])
  h.disponibili.mockResolvedValue(INFO)
  h.scegliMedia.mockResolvedValue({ annullato: true, elementi: [] })
  h.annullaScelta.mockResolvedValue({ annullata: true })
  h.scartaScelti.mockResolvedValue({ eliminati: 1 })
  h.ascoltaPreparazione.mockResolvedValue(async () => undefined)
  vi.stubGlobal('alert', vi.fn())
  vi.stubGlobal('confirm', vi.fn(() => true))
  let n = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:anteprima-${++n}`, revokeObjectURL: vi.fn() }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      chiamate.push({ url: u, init })
      if (u.includes('/api/educator-sections')) return json({ sectionNames: [SEZIONE] })
      if (u.includes('/api/diary/students')) return json([ADA])
      if (u.includes('/api/me')) return json({ ruolo: 'segreteria', scuola_id: SEDE_A })
      if (u.endsWith('/api/video-uploads') && init?.method === 'POST') {
        // Un server aggiornato conferma l'orario scritto (`programmataPer`); senza, il client rifiuta il caricamento.
        const chiesto = init.body ? (JSON.parse(String(init.body)) as { programmata_per?: string }).programmata_per : undefined
        return aperturaNativa(chiesto ? '2026-12-16T15:00:00.000Z' : undefined)
      }
      if (u.startsWith('/api/video-uploads?')) return json({ voci: [] })
      if (u.includes('/api/gallery')) return json({ media: [], total: 0 })
      return json({})
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function finoAlTagNativo() {
  const v = render(<TeacherGalleryPage />)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(itServizi.galleryCarica) }))
  await screen.findByTestId('gallery-selettore-galleria')
  h.scegliMedia.mockResolvedValueOnce({ annullato: false, elementi: [videoNativo] })
  fireEvent.click(screen.getByTestId('gallery-selettore-galleria'))
  await waitFor(() => expect(screen.queryAllByRole('button', { name: itShared.galleryRimuoviFile })).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
  await waitFor(() => expect(screen.getByText(`${ADA.nome} ${ADA.cognome}`)).toBeInTheDocument())
  fireEvent.click(screen.getByText(`${ADA.nome} ${ADA.cognome}`))
  return v
}

const aperturaVideo = () => {
  const c = chiamate.find((x) => x.url.endsWith('/api/video-uploads') && x.init?.method === 'POST')
  return c?.init?.body ? (JSON.parse(String(c.init.body)) as Record<string, unknown>) : null
}

describe('il video NATIVO e «Quando pubblicare»', () => {
  it('con «Programma» l’apertura porta `programmata_per` in cifre di Roma e NON `giorno_competenza`', async () => {
    await finoAlTagNativo()
    fireEvent.click(screen.getByRole('radio', { name: itShared.galleriaQuandoProgramma }))
    fireEvent.click(screen.getByRole('button', { name: 'Programma 1 contenuto' }))
    await waitFor(() => expect(h.accodaVideo).toHaveBeenCalledTimes(1))
    const apertura = aperturaVideo()!
    expect(apertura.programmata_per).toBe(PROPOSTO)
    expect(apertura).not.toHaveProperty('giorno_competenza')
  })

  it('con «Subito» gli argomenti sono quelli di oggi: `giorno_competenza` della segreteria, nessun `programmata_per`', async () => {
    await finoAlTagNativo()
    fireEvent.click(screen.getByRole('button', { name: /^Pubblica/ }))
    await waitFor(() => expect(h.accodaVideo).toHaveBeenCalledTimes(1))
    const apertura = aperturaVideo()!
    expect(apertura.giorno_competenza).toBe('2026-12-16')
    expect(apertura).not.toHaveProperty('programmata_per')
  })
})
