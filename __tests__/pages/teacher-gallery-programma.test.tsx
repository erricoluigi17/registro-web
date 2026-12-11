import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'

import itShared from '../../messages/it/shared.json'
import itServizi from '../../messages/it/teacherServizi.json'
import { SEDE_A } from '../fixtures/sedi'

/**
 * LA GALLERIA DELL'INSEGNANTE: «QUANDO PUBBLICARE» (compito 10 di «Galleria — pubblicazione programmata»).
 *
 * Nel passo dei bambini, sopra «Pubblica», l'insegnante sceglie «Subito» (come sempre) o «Programma» (giorno e ora). La
 * scelta vale per TUTTE le foto e i video del caricamento, e dopo la conferma torna a «Subito». Quello che si prova qui è
 * quello che parte davvero:
 *
 *  · le foto: `accodaFotoGalleria` riceve `programmata_per` in cifre di Roma e NON `giorno_competenza`;
 *  · i video: l'apertura riceve `programmata_per` e NON `giorno_competenza` (il server rifiuterebbe i due insieme);
 *  · con «Subito» gli argomenti sono quelli di prima;
 *  · se il drain dice che qualcosa non è stato programmato (server più vecchio del client) l'avviso è BLOCCANTE: quei
 *    contenuti sono già visibili alle famiglie, e l'insegnante deve saperlo.
 *
 * «Adesso» è fisso: mercoledì 16/12/2026, 10:00 a Roma. Prima delle 15:00, quindi l'orario proposto è oggi alle 16:00.
 */

const h = vi.hoisted(() => ({
  logClient: vi.fn(),
  accoda: vi.fn(),
  carica: vi.fn(),
  pota: vi.fn(),
  annulla: vi.fn(),
  concludi: vi.fn(),
  accodaFoto: vi.fn(),
  listaFoto: vi.fn(),
  elaboraFoto: vi.fn(),
  sync: vi.fn(),
  righeArchivio: [] as Array<Record<string, unknown>>,
  /** Chi è l'utente della sessione: i test che cambiano docente lo cambiano qui e ridisegnano la pagina. */
  identita: { userId: '' },
  propsSezione: [] as Array<{ query: string; ricarica: number; onCambiate?: () => void }>,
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
  useSessionIdentity: () => ({ userId: h.identita.userId || DOCENTE, role: 'educator', ready: true }),
}))
vi.mock('@/lib/native/camera', () => ({
  fotocameraNativaDisponibile: vi.fn(() => false),
  scegliFotoNativa: vi.fn(async () => []),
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
vi.mock('@/lib/offline/syncEngine', () => ({
  saveLocalGalleryMedia: vi.fn(async () => undefined),
  syncPendingGalleryMedia: h.sync,
}))
vi.mock('@/lib/offline/db', () => ({}))
vi.mock('@/lib/gallery/video-galleria-flusso', async (originale) => ({
  ...(await originale<typeof import('@/lib/gallery/video-galleria-flusso')>()),
  durataVideoDalFile: vi.fn(async () => null),
}))
vi.mock('@/lib/media/video/upload', () => ({
  creaArchivioCaricamenti: vi.fn(async () => archivioFinto()),
  accodaCaricamentoVideo: h.accoda,
  caricaVideo: h.carica,
  potaArchivioCaricamenti: h.pota,
  annullaCaricamentoVideo: h.annulla,
  concludiCaricamentoVideo: h.concludi,
}))

// Una SPIA davanti alla sezione vera: registra con quali props la pagina la disegna, e poi la lascia fare.
vi.mock('@/components/features/gallery/ProgrammateSection', async (originale) => {
  const vero = await originale<typeof import('@/components/features/gallery/ProgrammateSection')>()
  return {
    ...vero,
    ProgrammateSection: (props: { query: string; ricarica: number; onCambiate?: () => void }) => {
      h.propsSezione.push(props)
      return <vero.ProgrammateSection {...props} />
    },
  }
})

import TeacherGalleryPage from '@/app/(dashboard)/teacher/gallery/page'
import { cifreRomaDaIstante, orarioProposto } from '@/lib/gallery/orario-programmato'

const DOCENTE = 'aaaa1111-0000-4000-8000-000000000001'
const ALTRO_DOCENTE = 'aaaa1111-0000-4000-8000-000000000009'
const SEZIONE = 'TEST Infanzia'
const ADA = { id: 'bbbb2222-0000-4000-8000-000000000002', nome: 'Ada', cognome: 'Bianchi', consenso_privacy: true }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADESSO = new Date('2026-12-16T09:00:00.000Z')
/** L'orario che la schermata propone da sola: oggi alle 16:00 di Roma. */
const PROPOSTO = '2026-12-16T16:00'

function archivioFinto() {
  return {
    leggi: async (jobId: string) => h.righeArchivio.find((r) => r.jobId === jobId),
    elenca: async () => h.righeArchivio,
    scrivi: async (riga: Record<string, unknown>) => { h.righeArchivio.push(riga) },
    aggiorna: async (jobId: string, mod: object) => Object.assign(h.righeArchivio.find((r) => r.jobId === jobId) ?? {}, mod),
    elimina: async (jobId: string) => { h.righeArchivio = h.righeArchivio.filter((r) => r.jobId !== jobId) },
    leggiByte: async () => new Blob(['x']),
    scriviByte: async () => undefined,
    eliminaByte: async () => undefined,
  }
}

const COORDINATE = {
  protocollo: 'tus',
  endpoint: 'https://esempio.supabase.co/storage/v1/upload/resumable/sign',
  bucket: 'video_originals',
  percorso: `${DOCENTE}/abc.mp4`,
  contentType: 'video/mp4',
  dimensioneBloccoByte: 6 * 1024 * 1024,
}

interface Chiamata { url: string; init?: RequestInit }
let chiamate: Chiamata[] = []
let ruolo = 'educator'
let aperture = 0
/** Il server rifiuta l'apertura del video (un 403 col codice): il file resta nell'elenco. */
let rifiutaVideo = false
/** Un server di una versione PRECEDENTE: scarta `programmata_per` e non conferma l'orario nella risposta. */
let serverSenzaProgrammazione = false

const json = (corpo: unknown, stato = 200) =>
  ({ ok: stato >= 200 && stato < 300, status: stato, json: async () => corpo }) as unknown as Response

function rispostaApertura(n: number, programmataPer?: string) {
  return json(
    {
      intentId: uuid(200 + n),
      revisione: 1,
      canale: 'gallery',
      intent: { status: 'confirmed' },
      scadenzaCaricamentoIl: '2026-12-16T12:00:00.000Z',
      ...(programmataPer ? { programmataPer } : {}),
      job: [{ jobId: uuid(100 + n), chiaveIdempotenza: `g-${n}`, caricamento: COORDINATE, firma: 'firma-finta', status: 'awaiting_upload', needs_upload: true, expires_at: new Date(Date.now() + 7_200_000).toISOString() }],
    },
    201,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ADESSO)
  vi.clearAllMocks()
  localStorage.clear()
  h.propsSezione.length = 0
  h.identita.userId = DOCENTE
  chiamate = []
  aperture = 0
  rifiutaVideo = false
  serverSenzaProgrammazione = false
  ruolo = 'educator'
  h.righeArchivio = []
  h.pota.mockResolvedValue(0)
  h.concludi.mockResolvedValue(undefined)
  h.accoda.mockImplementation(async (_dip: unknown, ingresso: Record<string, unknown> & { jobId: string; file: File }) => {
    const riga = { ...ingresso, stato: 'da_caricare', dimensioneByte: ingresso.file.size, mime: ingresso.file.type, nome: ingresso.file.name, offsetByte: 0, creatoIl: '2026-12-16T09:00:00.000Z' }
    h.righeArchivio.push(riga)
    return { ok: true, riga }
  })
  h.carica.mockImplementation(async (_dip: unknown, jobId: string) => ({ esito: 'caricato', jobId, byteCaricati: 1234 }))
  h.elaboraFoto.mockImplementation(async (f: File) => f)
  h.accodaFoto.mockResolvedValue(undefined)
  h.listaFoto.mockResolvedValue([])
  h.sync.mockResolvedValue({ nonProgrammate: 0 })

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
      if (u.includes('/api/me')) return json({ ruolo, scuola_id: SEDE_A })
      if (u.endsWith('/api/video-uploads') && init?.method === 'POST') {
        aperture += 1
        if (rifiutaVideo) return json({ error: 'prosa del server', codice: 'TAG_FUORI_SEDE' }, 403)
        const chiesto = init.body ? (JSON.parse(String(init.body)) as { programmata_per?: string }).programmata_per : undefined
        // Un server aggiornato conferma l'orario scritto; uno precedente non lo manda.
        return rispostaApertura(aperture, chiesto && !serverSenzaProgrammazione ? '2026-12-16T15:00:00.000Z' : undefined)
      }
      if (u.startsWith('/api/video-uploads?')) return json({ voci: [] })
      if (u.includes('/api/video-uploads/')) {
        return json({
          intentId: uuid(201), revisione: 3, canale: 'gallery', statoIntent: 'confirmed', aggiornatoIl: '2026-12-16T09:00:00.000Z',
          job: [{ jobId: uuid(101), intentId: uuid(201), canale: 'gallery', stato: 'queued', avanzamento: 25, codice: null, riprovaAutomatica: false, aggiornatoIl: '2026-12-16T09:00:00.000Z' }],
        })
      }
      if (u.includes('/api/gallery')) return init?.method === 'POST' ? json({ id: 'media-1' }, 201) : json({ media: [], total: 0 })
      return json({})
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const video = (nome = 'recita.mp4') => new File(['x'], nome, { type: 'video/mp4' })
const foto = (nome = 'gita.jpg') => new File(['x'], nome, { type: 'image/jpeg' })

async function scegliFile(v: ReturnType<typeof render>, ...files: File[]) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(itServizi.galleryCarica) }))
  await waitFor(() => expect(v.container.querySelector('input[type="file"]')).toBeTruthy())
  fireEvent.change(v.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files } })
}

/** Porta la schermata al passo «tag» con i file dati, e tagga Ada (e «Applica» agli altri). */
async function finoAlTag(...files: File[]) {
  const v = render(<TeacherGalleryPage />)
  await scegliFile(v, ...files)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
  await waitFor(() => expect(screen.getByText(`${ADA.nome} ${ADA.cognome}`)).toBeInTheDocument())
  fireEvent.click(screen.getByText(`${ADA.nome} ${ADA.cognome}`))
  if (files.length > 1) fireEvent.click(screen.getByRole('button', { name: /Applica/ }))
  return v
}

const radio = (nome: string) => screen.getByRole('radio', { name: nome })
const scegliProgramma = () => fireEvent.click(radio(itShared.galleriaQuandoProgramma))
const bottoneProgramma = (n: number) =>
  screen.getByRole('button', { name: n === 1 ? 'Programma 1 contenuto' : `Programma ${n} contenuti` })
const bottonePubblica = () => screen.getByRole('button', { name: /^Pubblica/ })
const avvisi = () => screen.getByTestId('avvisi-invio')
const aperturaVideo = (n = 0) => {
  const c = chiamate.filter((x) => x.url.endsWith('/api/video-uploads') && x.init?.method === 'POST')[n]
  return c?.init?.body ? (JSON.parse(String(c.init.body)) as Record<string, unknown>) : null
}

describe('la scelta «Quando pubblicare» nel passo dei bambini', () => {
  it('parte da «Subito»: il bottone dice «Pubblica» e giorno e ora non ci sono', async () => {
    await finoAlTag(foto())
    expect(screen.getByRole('radiogroup', { name: itShared.galleriaQuandoTitolo })).toBeInTheDocument()
    expect(radio(itShared.galleriaQuandoSubito)).toBeChecked()
    expect(bottonePubblica()).toBeEnabled()
    expect(screen.queryByLabelText(itShared.galleriaQuandoOra)).toBeNull()
  })

  it('scegliendo «Programma» l’orario di partenza è `orarioProposto()` (oggi alle 16:00)', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    expect(cifreRomaDaIstante(orarioProposto())).toBe(PROPOSTO)
    expect((screen.getByLabelText(itShared.galleriaQuandoOra) as HTMLInputElement).value).toBe('16:00')
    expect(screen.getByText('Escono oggi alle 16:00. Fino ad allora le famiglie non li vedono.')).toBeInTheDocument()
  })

  it('dopo le 15:00 a Roma l’orario proposto è domani alle 16:00', async () => {
    vi.setSystemTime(new Date('2026-12-16T15:30:00.000Z')) // 16:30 a Roma
    await finoAlTag(foto())
    scegliProgramma()
    expect(screen.getByText('Escono domani alle 16:00. Fino ad allora le famiglie non li vedono.')).toBeInTheDocument()
  })

  it('il bottone dice «Programma N contenuti» (plurale ICU) e «Programma 1 contenuto» al singolare', async () => {
    const v = await finoAlTag(foto())
    scegliProgramma()
    expect(bottoneProgramma(1)).toBeEnabled()
    v.unmount()
    await finoAlTag(foto('a.jpg'), video('b.mp4'))
    scegliProgramma()
    expect(bottoneProgramma(2)).toBeEnabled()
  })

  it('con un orario non valido il bottone è spento e dice perché; tornando a un orario buono si riaccende', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '09:00' } }) // già passato
    expect(screen.getByText('Scegli un orario futuro.')).toBeInTheDocument()
    expect(bottoneProgramma(1)).toBeDisabled()
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '18:00' } })
    expect(bottoneProgramma(1)).toBeEnabled()
  })

  it('tornando a «Subito» il bottone torna «Pubblica» e giorno e ora spariscono', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(radio(itShared.galleriaQuandoSubito))
    expect(bottonePubblica()).toBeEnabled()
    expect(screen.queryByLabelText(itShared.galleriaQuandoOra)).toBeNull()
  })
})

describe('«Annulla» e l’orario che scade (C1, C2)', () => {
  it('«Annulla» riporta la scelta a «Subito» e svuota l’orario: al caricamento dopo «Subito» è scelta, e per la segreteria il selettore di competenza c’è', async () => {
    ruolo = 'segreteria'
    const v = await finoAlTag(foto())
    scegliProgramma()
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '18:30' } })
    fireEvent.click(screen.getByRole('button', { name: itServizi.galleryAnnulla }))
    // La galleria si ridisegna (l'animazione di uscita del passo dei bambini finisce) prima di aprire un caricamento nuovo.
    await screen.findByText(itShared.galleryVuotoCorpo)
    // Un caricamento nuovo: nel primo passo il selettore del giorno di competenza deve esserci (con «Programma» resterebbe nascosto).
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itServizi.galleryCarica) }))
    await screen.findByText(itServizi.galleryStep1, undefined, { timeout: 3000 })
    expect(v.container.querySelector('input[type="date"][max]')).not.toBeNull()
    fireEvent.change(v.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [foto('seconda.jpg')] } })
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: itShared.galleriaQuandoTitolo })).toBeInTheDocument())
    expect(radio(itShared.galleriaQuandoSubito)).toBeChecked()
    expect(radio(itShared.galleriaQuandoProgramma)).not.toBeChecked()
    // E l'orario di prima (le 18:30) non c'è più: scegliendo «Programma» si riparte dalla proposta (le 16:00).
    scegliProgramma()
    expect((screen.getByLabelText(itShared.galleriaQuandoOra) as HTMLInputElement).value).toBe('16:00')
  })

  it('l’orario scelto passa mentre la schermata è aperta: la pressione non carica niente e FA COMPARIRE «Scegli un orario futuro.», col bottone spento', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    expect(bottoneProgramma(1)).toBeEnabled()
    // Nessuna riga di render in mezzo: il bottone è ancora quello acceso di prima.
    vi.setSystemTime(new Date('2026-12-16T15:30:00.000Z')) // le 16:30 a Roma: la proposta (le 16:00) è passata
    expect(screen.queryByText(itShared.galleriaQuandoNelPassato)).toBeNull()
    fireEvent.click(bottoneProgramma(1))
    // SUBITO dopo la pressione, senza attese: un re-render casuale più tardi non deve poter salvare il test.
    const avviso = screen.getByText(itShared.galleriaQuandoNelPassato)
    expect(avviso.closest('[role="alert"]')).not.toBeNull()
    expect(bottoneProgramma(1)).toBeDisabled()
    expect(h.accodaFoto).not.toHaveBeenCalled()
    expect(aperturaVideo()).toBeNull()
  })
})

describe('l’uscita anticipata quando l’orario è diventato passato (9d)', () => {
  it('foto e video: niente parte neanche DOPO, quando i passi asincroni avrebbero fatto il loro corso', async () => {
    await finoAlTag(foto(), video())
    scegliProgramma()
    expect(bottoneProgramma(2)).toBeEnabled()
    vi.setSystemTime(new Date('2026-12-16T15:30:00.000Z')) // le 16:30 a Roma: la proposta (le 16:00) è passata
    fireEvent.click(bottoneProgramma(2))
    // Foto (elaborazione, coda) e video (durata, apertura dell'intento) si muovono dopo qualche `await`: si lascia loro il tempo.
    await new Promise((r) => setTimeout(r, 80))
    expect(h.accodaFoto).not.toHaveBeenCalled()
    expect(aperturaVideo()).toBeNull()
    expect(h.accoda).not.toHaveBeenCalled()
    // Lo schermo lo dice e i file sono ancora lì, con la scelta ferma su «Programma».
    expect(screen.getByText(itShared.galleriaQuandoNelPassato)).toBeInTheDocument()
    expect(radio(itShared.galleriaQuandoProgramma)).toBeChecked()
    expect(bottoneProgramma(2)).toBeDisabled()
  })
})

describe('«Programma»: quello che parte', () => {
  it('la foto entra in coda con `programmata_per` in cifre di Roma e SENZA `giorno_competenza`', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    const riga = h.accodaFoto.mock.calls[0][0] as Record<string, unknown>
    expect(riga.programmata_per).toBe(PROPOSTO)
    expect(riga.giorno_competenza).toBeUndefined()
    expect(riga.tag_students).toEqual([ADA.id])
  })

  it('il video apre l’intento con `programmata_per` e SENZA `giorno_competenza`', async () => {
    await finoAlTag(video())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    await waitFor(() => expect(aperturaVideo()).not.toBeNull())
    const apertura = aperturaVideo()!
    expect(apertura.programmata_per).toBe(PROPOSTO)
    expect(apertura).not.toHaveProperty('giorno_competenza')
  })

  it('la scelta vale per TUTTI i contenuti del caricamento: la foto e il video escono allo stesso orario', async () => {
    await finoAlTag(foto(), video())
    scegliProgramma()
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '18:30' } })
    fireEvent.click(bottoneProgramma(2))
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(aperturaVideo()).not.toBeNull())
    expect((h.accodaFoto.mock.calls[0][0] as Record<string, unknown>).programmata_per).toBe('2026-12-16T18:30')
    expect(aperturaVideo()!.programmata_per).toBe('2026-12-16T18:30')
  })

  it('a caricamento riuscito l’avviso dice «Programmati: escono <giorno e ora>.»', async () => {
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    expect(await within(avvisi()).findByText('Programmati: escono oggi alle 16:00.')).toBeInTheDocument()
  })

  it('dopo la conferma la scelta torna a «Subito»', async () => {
    const v = await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    await within(avvisi()).findByText(/Programmati/)
    // Un secondo caricamento: la scelta di prima non c'è più.
    await scegliFile(v, foto('seconda.jpg'))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: itShared.galleriaQuandoTitolo })).toBeInTheDocument())
    expect(radio(itShared.galleriaQuandoSubito)).toBeChecked()
    expect(radio(itShared.galleriaQuandoProgramma)).not.toBeChecked()
  })
})

describe('«Subito»: gli argomenti sono quelli di oggi', () => {
  it('la foto non porta `programmata_per`, il video nemmeno', async () => {
    await finoAlTag(foto(), video())
    fireEvent.click(bottonePubblica())
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(aperturaVideo()).not.toBeNull())
    expect(h.accodaFoto.mock.calls[0][0]).not.toHaveProperty('programmata_per', expect.anything())
    expect((h.accodaFoto.mock.calls[0][0] as Record<string, unknown>).programmata_per).toBeUndefined()
    expect(aperturaVideo()).not.toHaveProperty('programmata_per')
  })

  it('la segreteria con la data di competenza di oggi: «Subito» manda `giorno_competenza` come prima', async () => {
    ruolo = 'segreteria'
    await finoAlTag(foto(), video())
    fireEvent.click(bottonePubblica())
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(aperturaVideo()).not.toBeNull())
    expect((h.accodaFoto.mock.calls[0][0] as Record<string, unknown>).giorno_competenza).toBe('2026-12-16')
    expect(aperturaVideo()!.giorno_competenza).toBe('2026-12-16')
  })
})

describe('la segreteria: programmazione e data di competenza non si mescolano', () => {
  it('con «Programma» non si manda la data di competenza, né per la foto né per il video', async () => {
    ruolo = 'segreteria'
    await finoAlTag(foto(), video())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(2))
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(aperturaVideo()).not.toBeNull())
    const riga = h.accodaFoto.mock.calls[0][0] as Record<string, unknown>
    expect(riga.programmata_per).toBe(PROPOSTO)
    expect(riga.giorno_competenza).toBeUndefined()
    expect(aperturaVideo()!.programmata_per).toBe(PROPOSTO)
    expect(aperturaVideo()).not.toHaveProperty('giorno_competenza')
  })

  it('con una data di competenza passata «Programma» è spenta e spiega perché', async () => {
    ruolo = 'segreteria'
    const v = render(<TeacherGalleryPage />)
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itServizi.galleryCarica) }))
    const data = await screen.findByLabelText('Data di competenza')
    fireEvent.change(data, { target: { value: '2026-12-10' } })
    await waitFor(() => expect(v.container.querySelector('input[type="file"]')).toBeTruthy())
    fireEvent.change(v.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [foto()] } })
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
    await waitFor(() => expect(screen.getByText(`${ADA.nome} ${ADA.cognome}`)).toBeInTheDocument())
    expect(radio(itShared.galleriaQuandoProgramma)).toBeDisabled()
    expect(screen.getByText('Con una data di competenza passata i contenuti escono subito.')).toBeInTheDocument()
    expect(radio(itShared.galleriaQuandoSubito)).toBeChecked()
  })

  it('con «Programma» scelto il selettore della data di competenza non si mostra nel passo dei file; con «Subito» ricompare', async () => {
    ruolo = 'segreteria'
    const v = await finoAlTag(foto())
    const selettore = () => v.container.querySelector('input[type="date"][max]')
    const togliFile = () => fireEvent.click(screen.getByRole('button', { name: itShared.galleryRimuoviFile }))
    // «Programma» nel passo dei bambini; togliendo l'unico file si torna al passo dei file (`upload`).
    scegliProgramma()
    togliFile()
    await screen.findByText(itServizi.galleryStep1)
    expect(selettore()).toBeNull()
    // Di nuovo nel passo dei bambini, «Subito»: tornando ai file il selettore c'è.
    fireEvent.change(v.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [foto('altra.jpg')] } })
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itShared.galleryModificaTag) }))
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: itShared.galleriaQuandoTitolo })).toBeInTheDocument())
    fireEvent.click(radio(itShared.galleriaQuandoSubito))
    togliFile()
    await screen.findByText(itServizi.galleryStep1)
    expect(selettore()).not.toBeNull()
  })

  it('FAIL-CLOSED: «Programma» scelta e poi impossibile (oltre la mezzanotte di Roma) blocca l’invio, non lo fa partire subito', async () => {
    ruolo = 'segreteria'
    await finoAlTag(foto(), video())
    scegliProgramma()
    // Un orario lontano: resta valido anche dopo la mezzanotte.
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoGiorno), { target: { value: '18/12/2026' } })
    expect(bottoneProgramma(2)).toBeEnabled()
    // La schermata resta aperta: a Roma è già il 17/12, e la data di competenza (ferma al 16) non è più oggi.
    vi.setSystemTime(new Date('2026-12-16T23:30:00.000Z'))
    fireEvent.click(screen.getByText(`${ADA.nome} ${ADA.cognome}`)) // un giro di render: toglie e rimette Ada
    fireEvent.click(screen.getByText(`${ADA.nome} ${ADA.cognome}`))
    expect(radio(itShared.galleriaQuandoProgramma)).toBeDisabled()
    expect(radio(itShared.galleriaQuandoProgramma)).toBeChecked()
    expect(screen.getByText('Con una data di competenza passata i contenuti escono subito.')).toBeInTheDocument()
    expect(radio(itShared.galleriaQuandoSubito)).toBeEnabled()
    // Il bottone dice ancora «Programma», ma è spento: niente parte, né foto né video.
    expect(bottoneProgramma(2)).toBeDisabled()
    fireEvent.click(bottoneProgramma(2))
    await new Promise((r) => setTimeout(r, 30))
    expect(h.accodaFoto).not.toHaveBeenCalled()
    expect(aperturaVideo()).toBeNull()
  })

  it('la scelta resta su «Programma» (e l’orario è quello scelto) se dopo la conferma resta un file nell’elenco', async () => {
    rifiutaVideo = true
    await finoAlTag(foto(), video())
    scegliProgramma()
    fireEvent.change(screen.getByLabelText(itShared.galleriaQuandoOra), { target: { value: '18:30' } })
    fireEvent.click(bottoneProgramma(2))
    // La foto è partita; il video è stato rifiutato e resta nel passo dei bambini.
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Programma 1 contenuto' })).toBeEnabled())
    expect(radio(itShared.galleriaQuandoProgramma)).toBeChecked()
    expect((screen.getByLabelText(itShared.galleriaQuandoOra) as HTMLInputElement).value).toBe('18:30')
    // Ripremere «Programma» per quel video lo programma ancora allo stesso orario: non esce subito.
    rifiutaVideo = false
    fireEvent.click(screen.getByRole('button', { name: 'Programma 1 contenuto' }))
    await waitFor(() => expect(aperturaVideo(1)).not.toBeNull())
    expect(aperturaVideo(1)!.programmata_per).toBe('2026-12-16T18:30')
  })
})

describe('un video programmato che il server non conferma', () => {
  it('niente «Programmati: escono…» per lui: l’insegnante vede l’errore, il file resta nell’elenco e nessun byte parte', async () => {
    serverSenzaProgrammazione = true
    await finoAlTag(video())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    expect(await within(avvisi()).findByText(itShared.erroreVideoProgrammazioneNonConfermata)).toBeInTheDocument()
    expect(screen.queryByText(/Programmati: escono/)).toBeNull()
    expect(h.accoda).not.toHaveBeenCalled()
    expect(h.carica).not.toHaveBeenCalled()
    // Il file è ancora lì e la scelta resta «Programma»: ripremere non deve far uscire subito ciò che era da programmare.
    expect(radio(itShared.galleriaQuandoProgramma)).toBeChecked()
  })
})

describe('se il server non ha programmato', () => {
  it('l’avviso è bloccante: un dialogo con il testo, da chiudere', async () => {
    h.sync.mockResolvedValue({ nonProgrammate: 1 })
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    const dialogo = await screen.findByRole('dialog')
    expect(within(dialogo).getByText('Il sistema non ha potuto programmare: i contenuti sono stati pubblicati subito.')).toBeInTheDocument()
    // Non è l'esito allegro: «Programmati: escono…» sarebbe falso.
    expect(screen.queryByText(/Programmati: escono/)).toBeNull()
    fireEvent.click(within(dialogo).getByRole('button', { name: itShared.chiudi }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('un esito del drain senza oggetto (i mock vecchi) non rompe niente e non apre il dialogo', async () => {
    h.sync.mockResolvedValue(undefined)
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    await within(avvisi()).findByText(/Programmati/)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('il dialogo bloccante ha UN SOLO titolo: il dialogo prende il nome dal titolo che si vede, non lo ripete', async () => {
    h.sync.mockResolvedValue({ nonProgrammate: 1 })
    await finoAlTag(foto())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    const dialogo = await screen.findByRole('dialog', { name: itServizi.galleryNonProgrammateTitolo })
    // Niente `aria-label` accanto al titolo visibile: un lettore di schermo lo leggerebbe due volte.
    expect(dialogo).not.toHaveAttribute('aria-label')
    const titolo = within(dialogo).getByRole('heading', { level: 2, name: itServizi.galleryNonProgrammateTitolo })
    expect(dialogo.getAttribute('aria-labelledby')).toBe(titolo.id)
    expect(within(dialogo).getAllByText(itServizi.galleryNonProgrammateTitolo)).toHaveLength(1)
  })

  it('lotto MISTO: alcune foto non programmate e un video davvero programmato — l’esito dice quanti sono programmati e quando escono, e quante foto no', async () => {
    h.sync.mockResolvedValue({ nonProgrammate: 1 })
    await finoAlTag(foto(), video())
    scegliProgramma()
    fireEvent.click(bottoneProgramma(2))
    // Il video è programmato (il server ha confermato l'orario): la sua riga non deve sparire.
    expect(await within(avvisi()).findByText('1 contenuto è programmato: escono oggi alle 16:00.')).toBeInTheDocument()
    // E per la foto che il server ha pubblicato subito c'è l'avviso, oltre al dialogo.
    expect(within(avvisi()).getByText('1 foto non è stata programmata: è stata pubblicata subito.')).toBeInTheDocument()
    expect(await screen.findByRole('dialog', { name: itServizi.galleryNonProgrammateTitolo })).toBeInTheDocument()
    // Non la frase intera «Programmati: escono…», che parlerebbe anche della foto.
    expect(screen.queryByText(/^Programmati: escono/)).toBeNull()
  })

  it('lotto in cui TUTTE le foto non sono programmate e non ci sono video: nessuna riga «escono», parla solo il dialogo', async () => {
    h.sync.mockResolvedValue({ nonProgrammate: 2 })
    await finoAlTag(foto('a.jpg'), foto('b.jpg'))
    scegliProgramma()
    fireEvent.click(bottoneProgramma(2))
    await screen.findByRole('dialog', { name: itServizi.galleryNonProgrammateTitolo })
    expect(screen.queryByText(/escono/)).toBeNull()
    expect(screen.queryByText(/non è stata programmata|non sono state programmate/)).toBeNull()
  })

  it('con «Subito» un `nonProgrammate` non c’è e non si dice niente', async () => {
    await finoAlTag(foto())
    fireEvent.click(bottonePubblica())
    await waitFor(() => expect(h.sync).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('la sezione «Programmate» nella galleria (compito 11)', () => {
  const programmate = () => chiamate.filter((c) => c.url.includes('stato=programmate'))
  const griglia = () => chiamate.filter((c) => c.url.startsWith('/api/gallery?classe=') && !c.url.includes('stato=') && !c.init?.method)

  // Una risposta SEMPRE LA STESSA per la griglia: con un `media` nuovo a ogni lettura, nei test (dove `t` cambia a ogni render)
  // la pagina rilegge in continuo e nessun conteggio vale. Con lo stesso riferimento `setMedia` non ridisegna niente.
  const GRIGLIA_FISSA = json({ media: [], total: 0 })

  /** Una riga programmata di venerdì 18/12 alle 16:00 di Roma: il resto del finto server resta quello di sempre. */
  function conUnaProgrammata() {
    const base = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (u.includes('stato=programmate') && !init?.method) {
        chiamate.push({ url: u, init })
        return json({
          media: [{ id: uuid(900), file_type: 'photo', file_url: null, programmata_per: '2026-12-18T15:00:00+00:00', trattenuta_il: null, trattenuta_motivo: null, created_at: '2026-12-15T08:00:00+00:00' }],
          total: 1, limit: 100, offset: 0,
        })
      }
      if (u.startsWith('/api/gallery?classe=') && !init?.method) {
        chiamate.push({ url: u, init })
        return GRIGLIA_FISSA
      }
      return base(url, init)
    }))
  }

  /** I `ricarica` con cui la sezione è stata disegnata, in ordine: la pagina li passa, la sezione vera li usa. */
  const vista = () => h.propsSezione

  it('nel passo «galleria» la sezione legge le programmate della classe scelta, con l’identità della pagina', async () => {
    conUnaProgrammata()
    render(<TeacherGalleryPage />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeInTheDocument()
    expect(programmate()[0].url).toBe(`/api/gallery?classe=${encodeURIComponent(SEZIONE)}&stato=programmate&limit=100&offset=0`)
    expect(programmate()[0].init?.headers).toEqual({ 'x-user-id': DOCENTE })
    expect(vista().at(-1)?.query).toBe(`classe=${encodeURIComponent(SEZIONE)}`)
    // Non sta negli altri passi: il passo dei bambini non la mostra.
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itServizi.galleryCarica) }))
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Programmate (1)' })).toBeNull())
  })

  it('un caricamento riuscito con «Subito» fa salire `ricarica`, e la sezione rilegge', async () => {
    conUnaProgrammata()
    await finoAlTag(foto())
    await waitFor(() => expect(vista().length).toBeGreaterThan(0))
    const prima = vista().at(-1)!.ricarica
    fireEvent.click(bottonePubblica())
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(vista().at(-1)!.ricarica).toBeGreaterThan(prima))
    await waitFor(() => expect(programmate().length).toBeGreaterThanOrEqual(2))
  })

  it('un caricamento riuscito con «Programma» fa salire `ricarica`', async () => {
    conUnaProgrammata()
    await finoAlTag(foto())
    await waitFor(() => expect(vista().length).toBeGreaterThan(0))
    const prima = vista().at(-1)!.ricarica
    scegliProgramma()
    fireEvent.click(bottoneProgramma(1))
    await waitFor(() => expect(h.accodaFoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(vista().at(-1)!.ricarica).toBeGreaterThan(prima))
  })

  it('cambiato il docente il conto della coda riparte da zero: la prima lettura nel nuovo ambito non fa rileggere le programmate a vuoto', async () => {
    conUnaProgrammata()
    // Tre foto in coda per il primo docente, una per il secondo: con un conto rimasto del primo, «1 < 3» sembrerebbe una coda che
    // si accorcia (foto arrivate al server) e farebbe salire `ricarica` senza che sia successo niente.
    const inCoda = (ownerId: string, quante: number) => Array.from({ length: quante }, (_, i) => ({
      id: uuid(700 + i), uploaded_by: ownerId, scuola_id: SEDE_A, file_type: 'foto', caption: null, tag_students: [], is_broadcast: true,
      target_classes: null, file_blob: new Blob(['x']), file_name: `coda-${i}.jpg`, sync_status: 'pending', creato_il: '2026-12-16T09:00:00.000Z',
    }))
    h.listaFoto.mockImplementation(async (ambito: { ownerId: string }) => inCoda(ambito.ownerId, ambito.ownerId === DOCENTE ? 3 : 1))
    const v = render(<TeacherGalleryPage />)
    await screen.findByRole('heading', { level: 2, name: 'Programmate (1)' })
    await waitFor(() => expect(h.listaFoto).toHaveBeenCalledWith(expect.objectContaining({ ownerId: DOCENTE })))
    await new Promise((r) => setTimeout(r, 30))
    const prima = vista().at(-1)!.ricarica

    h.identita.userId = ALTRO_DOCENTE
    v.rerender(<TeacherGalleryPage />)
    await waitFor(() => expect(h.listaFoto).toHaveBeenCalledWith(expect.objectContaining({ ownerId: ALTRO_DOCENTE })))
    await new Promise((r) => setTimeout(r, 50))
    expect(vista().at(-1)!.ricarica).toBe(prima)
  })

  it('`onCambiate` della sezione rilancia la lettura della griglia, una volta', async () => {
    conUnaProgrammata()
    render(<TeacherGalleryPage />)
    await screen.findByRole('heading', { level: 2, name: 'Programmate (1)' })
    await waitFor(() => expect(griglia().length).toBeGreaterThan(0))
    const prima = griglia().length
    await act(async () => { vista().at(-1)!.onCambiate?.() })
    await waitFor(() => expect(griglia().length).toBe(prima + 1))
  })
})
