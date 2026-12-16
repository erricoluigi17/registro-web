/**
 * @vitest-environment jsdom
 *
 * La pagina Timbrature intera: apertura dal link della notifica (`?sede=&giorno=`), scheda «Quadro mensile» solo per il
 * responsabile, «Schermo e regole» (nomina del responsabile, accensione, abbinamento del computer).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  soloSede: vi.fn(),
  push: vi.fn(),
  sedeCorrente: 'sede-uno' as string | null,
  scarica: vi.fn(),
  ricarica: vi.fn(),
  elenco: { sedi: [{ id: 'sede-uno', nome: 'Uno' }, { id: 'sede-due', nome: 'Due' }], loading: false, errore: false },
}))

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'ignoto' }))
vi.mock('@/lib/native/scarica', () => ({ scaricaDocumento: h.scarica, fileConsegnato: (e: { esito: string }) => e.esito !== 'non-riuscito' }))
vi.mock('next/navigation', () => ({ useSearchParams: () => h.params, useRouter: () => ({ push: h.push }) }))
vi.mock('@/lib/context/sede-context', () => ({
  useSediAttive: () => ({ ...h.elenco, sedeCorrente: h.sedeCorrente, soloSede: h.soloSede, ricarica: h.ricarica }),
  SedeRequired: ({ children }: { children: (id: string) => React.ReactNode }) => (h.sedeCorrente ? <>{children(h.sedeCorrente)}</> : <p>Scegli una sede</p>),
}))

import AdminTimbraturePage from '@/app/(dashboard)/admin/timbrature/page'

/** Il giorno di Roma, `n` giorni da oggi, calcolato qui (non con gli aiuti della pagina) perché il test non ripeta il codice. */
const giornoRoma = (n: number) => {
  const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  const [a, m, g] = oggi.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, g + n, 12)).toISOString().slice(0, 10)
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

const regole = (extra: Record<string, unknown> = {}, regoleSede: Record<string, unknown> = {}) => ({
  regole: { scuolaId: 'sede-uno', attiva: true, attivaDal: '2026-12-01', provaFinoAl: null, qrSecondi: 10, cifreSecondi: 20, responsabileId: 'r1', ...regoleSede },
  orari: [], responsabile: { id: 'r1', nome: 'Rita', cognome: 'Rossi' }, direzione: [{ id: 'r1', nome: 'Rita', cognome: 'Rossi' }], sonoResponsabile: false, ...extra,
})

let corpoRegole: unknown
let corpoTurni: Array<Record<string, unknown>>
let corpoChiusure: unknown[]
let richieste: Array<{ url: string; metodo: string; corpo: Record<string, unknown> | null }>
let rispostaPost: (url: string, metodo: string) => Response | Promise<Response>
let rispostaCodice: () => Response

beforeEach(() => {
  h.params = new URLSearchParams()
  h.sedeCorrente = 'sede-uno'
  h.soloSede.mockReset()
  h.soloSede.mockImplementation((id: string) => { h.sedeCorrente = id })
  h.ricarica.mockReset()
  h.elenco = { sedi: [{ id: 'sede-uno', nome: 'Uno' }, { id: 'sede-due', nome: 'Due' }], loading: false, errore: false }
  corpoChiusure = [{ id: 'c1', dal: '2026-12-01', al: '2026-12-02' }]
  h.push.mockReset()
  h.scarica.mockReset()
  h.scarica.mockResolvedValue({ esito: 'web' })
  richieste = []
  corpoRegole = regole()
  corpoTurni = []
  window.history.replaceState(null, '', '/admin/timbrature')
  rispostaPost = () => json({ success: true }, 200)
  rispostaCodice = () => json({}, 409)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET'
    richieste.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.startsWith('/api/schermo/codice')) return rispostaCodice()
    if (metodo === 'PATCH' && url.includes('/turni')) {
      const c = JSON.parse(String(init?.body))
      corpoTurni = corpoTurni.map((x) => (x.id === c.id ? { ...x, al: c.al } : x))
    }
    if (metodo === 'DELETE' && url.includes('/turni')) corpoTurni = corpoTurni.filter((x) => !url.includes(`id=${x.id}`))
    if (metodo !== 'GET') return rispostaPost(url, metodo)
    if (url.includes('/regole')) return json(corpoRegole)
    if (url.includes('/giorno')) return json({ attiva: true, inProva: false, chiusura: null, schermo: { abbinato: false, vistoIl: null }, daDecidere: 0, persone: [] })
    if (url.includes('/turni')) return json({ turni: corpoTurni, persone: [{ utenteId: 'u7', nome: 'Elena', cognome: 'Verdi' }] })
    if (url.includes('/chiusure')) return json({ chiusure: corpoChiusure })
    if (url.includes('/mese')) return json({ mese: '2026-12', attiva: true, persone: [{ utenteId: 'u1', nome: 'Anna', cognome: 'Bianchi',
      riepilogo: { giorniLavorati: 5, ritardiNonComunicati: 2, minutiNonComunicati: 31, ritardiComunicati: 1, minutiComunicati: 12, daDecidere: 0, assenze: 1, nonTimbrate: 0 },
      giornate: [{ giorno: '2026-12-03', stato: 'ritardo_non_comunicato', minutiRitardo: 20, oraAttesa: '08:00', entrata: null, uscita: null, inProva: true, chiusura: null, decisione: null }] }] })
    return json({})
  }))
})
afterEach(() => vi.unstubAllGlobals())

const monta = async () => {
  render(<AdminTimbraturePage />)
  await screen.findByRole('button', { name: 'Giorno prima' })
}
const vaiA = async (nome: string) => {
  // La scheda «Quadro mensile» compare solo dopo la risposta delle regole: si aspetta, non si cerca e basta.
  fireEvent.click(await screen.findByRole('button', { name: nome }))
}

describe('Pagina Timbrature', () => {
  it('apre il giorno e la sede del link della notifica', async () => {
    h.params = new URLSearchParams('sede=sede-due&giorno=2026-12-10')
    await monta()
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
    expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe('2026-12-10')
    expect(richieste.some((r) => r.url.includes('/giorno') && r.url.includes('giorno=2026-12-10') && r.url.includes('scuola_id=sede-due'))).toBe(true)
    expect(richieste.some((r) => r.url.includes('scuola_id=sede-uno'))).toBe(false)
  })

  it('una sede del link che non è fra le proprie non viene scelta', async () => {
    h.params = new URLSearchParams('sede=altrui&giorno=2026-12-10')
    await monta()
    expect(h.soloSede).not.toHaveBeenCalled()
  })

  it('senza sede scelta la pagina la chiede e non parte nessuna richiesta', async () => {
    h.sedeCorrente = null
    render(<AdminTimbraturePage />)
    expect(await screen.findByText('Scegli una sede')).toBeInTheDocument()
    expect(richieste).toHaveLength(0)
  })

  it('la scheda «Quadro mensile» non c’è per chi non è il responsabile', async () => {
    await monta()
    await waitFor(() => expect(richieste.some((r) => r.url.includes('/regole'))).toBe(true))
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Quadro mensile' })).not.toBeInTheDocument()
    expect(richieste.some((r) => r.url.includes('/mese'))).toBe(false)
  })

  it('il responsabile vede il quadro: totali, giorni di prova segnati, link all’Excel', async () => {
    corpoRegole = regole({ sonoResponsabile: true })
    await monta()
    await vaiA('Quadro mensile')
    fireEvent.click(await screen.findByRole('button', { name: /Bianchi Anna/ }))
    expect(await screen.findByText(/prova, non conta/)).toBeInTheDocument()
    expect(screen.getAllByText('31').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Scarica Excel' }))
    await waitFor(() => expect(h.scarica).toHaveBeenCalled())
    const arg = h.scarica.mock.calls[0][0]
    expect(arg.sorgente).toMatch(/^\/api\/admin\/timbrature\/esporta\?.*mese=\d{4}-\d{2}/)
    expect(arg.nomeFile).toMatch(/^timbrature-\d{4}-\d{2}\.xlsx$/)
  })

  it('senza responsabile la prima cosa è nominarlo e l’accensione dice perché è bloccata', async () => {
    corpoRegole = regole({ responsabile: null }, { responsabileId: null, attiva: false })
    await monta()
    await vaiA('Schermo e regole')
    expect(await screen.findByText('Prima cosa: nomina il responsabile')).toBeInTheDocument()
    expect(screen.getByText(/manca il responsabile/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    expect(screen.queryByText(/Prima di accendere ricorda/)).not.toBeInTheDocument()
  })

  it('accendere chiede conferma e ricorda l’informativa; il sì manda l’accensione', async () => {
    corpoRegole = regole({}, { attiva: false })
    await monta()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Accendi le timbrature' }))
    expect(screen.getByText(/informativa/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'PUT')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, accendi' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'PUT')?.corpo).toMatchObject({ scuola_id: 'sede-uno', attiva: true }))
  })

  it('«Usa questo computer come schermo»: bloccato durante la richiesta, poi verifica (409 va bene) e apre /schermo', async () => {
    await monta()
    await vaiA('Schermo e regole')
    let sblocca: (r: Response) => void = () => {}
    rispostaPost = () => new Promise<Response>((ok) => { sblocca = ok })
    const pulsante = await screen.findByRole('button', { name: 'Usa questo computer come schermo' })
    fireEvent.click(pulsante)
    fireEvent.click(screen.getByRole('button', { name: 'Attendi…' }))
    await act(async () => sblocca(json({ success: true })))
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/schermo'))
    expect(richieste.filter((r) => r.metodo === 'POST')).toHaveLength(1)
    expect(richieste.some((r) => r.url.startsWith('/api/schermo/codice'))).toBe(true)
  })

  it('se la verifica risponde 401 l’abbinamento non è riuscito: si dice e non si apre lo schermo', async () => {
    rispostaCodice = () => json({}, 401)
    await monta()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Usa questo computer come schermo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('abbinamento non è riuscito')
    expect(h.push).not.toHaveBeenCalled()
  })

  it('un rifiuto del server nell’abbinamento si vede e non apre lo schermo', async () => {
    rispostaPost = () => json({ error: 'x', codice: 'TIMBRATURE_SPENTE' }, 409)
    await monta()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Usa questo computer come schermo' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(h.push).not.toHaveBeenCalled()
  })
})

describe('Adeguamenti 1', () => {
  it('il menu «Persona» delle eccezioni viene da GET turni (tutte le insegnanti), le chiusure si annullano e partono da 60 giorni indietro', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    expect(await screen.findByRole('option', { name: 'Verdi Elena' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Annulla chiusura' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Togli' })).not.toBeInTheDocument()
    const min = (screen.getAllByLabelText('Da').at(-1) as HTMLInputElement).min
    expect(min).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('il nuovo orario e le eccezioni partono da domani in ora di Roma, e le chiusure da 60 giorni indietro (date esatte)', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    const campi = (await screen.findAllByLabelText('Da')) as HTMLInputElement[]
    // [orario di sede, eccezione, chiusura]
    expect(campi[0].min).toBe(giornoRoma(1))
    expect(campi[0].value).toBe(giornoRoma(1))
    expect(campi[1].min).toBe(giornoRoma(1))
    expect(campi[1].value).toBe(giornoRoma(1))
    expect(campi[2].min).toBe(giornoRoma(-60))
    expect(campi[2].value).toBe(giornoRoma(0))
    expect(((await screen.findAllByLabelText('A')) as HTMLInputElement[])[0].min).toBe(giornoRoma(-60))
  })

  it('se la sede non è mai stata accesa l’orario può partire da oggi', async () => {
    corpoRegole = regole({}, { attivaDal: null, attiva: false })
    await monta()
    await vaiA('Orari e chiusure')
    const campi = (await screen.findAllByLabelText('Da')) as HTMLInputElement[]
    await waitFor(() => expect(campi[0].min).toBe(giornoRoma(0)))
  })

  it('con puoModificare falso orari e regole sono in sola lettura, senza moduli né interruttore', async () => {
    corpoRegole = regole({ puoModificare: false })
    await monta()
    await vaiA('Orari e chiusure')
    await screen.findByText(/solo guardare/)
    expect(screen.queryByLabelText('Tolleranza (minuti)')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aggiungi chiusura' })).toBeInTheDocument()
    await vaiA('Schermo e regole')
    await screen.findByText('Schermo all’ingresso')
    expect(screen.queryByRole('button', { name: 'Spegni le timbrature' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Usa questo computer come schermo' })).toBeInTheDocument()
  })

  it('spegnere chiede conferma e dice che i giorni registrati restano e la pausa diventa chiusura', async () => {
    await monta()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Spegni le timbrature' }))
    expect(screen.getByText(/giorni già registrati restano/)).toBeInTheDocument()
    expect(screen.getByText(/segnato come chiusura/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'PUT')).toBe(false)
  })

  it('a prova finita la data si vede ma non si cambia', async () => {
    corpoRegole = regole({}, { provaFinoAl: '2026-01-10' })
    await monta()
    await vaiA('Schermo e regole')
    expect(await screen.findByText(/La prova è finita il 10 gennaio 2026/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Prova fino al')).not.toBeInTheDocument()
  })
})

describe('Correzioni 1', () => {
  it('un’eccezione già iniziata si chiude da domani e la riga lo mostra senza più il pulsante', async () => {
    corpoTurni = [{ id: 'tA', utenteId: 'u7', nome: 'Elena', cognome: 'Verdi', giornoSettimana: 2, inizio: '09:00', fine: '17:00', dal: giornoRoma(-10), al: null }]
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Chiudi da domani' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'PATCH')?.corpo).toMatchObject({ id: 'tA', al: giornoRoma(0) }))
    expect(await screen.findByText(/fino al /)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chiudi da domani' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chiudi da oggi' })).not.toBeInTheDocument()
  })

  it('un’eccezione non ancora iniziata si elimina solo dopo la conferma, con DELETE turni?id=', async () => {
    corpoTurni = [{ id: 'tB', utenteId: 'u7', nome: 'Elena', cognome: 'Verdi', giornoSettimana: 3, inizio: null, fine: null, dal: giornoRoma(5), al: null }]
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Elimina' }))
    expect(screen.getByText(/viene tolta del tutto/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, elimina' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'DELETE')?.url).toMatch(/\/turni\?.*id=tB/))
  })

  it('«Annulla chiusura» segue la data di INIZIO, come la route: inizio oltre 60 giorni non si propone anche se la fine è recente', async () => {
    corpoChiusure = [
      { id: 'vecchia', dal: giornoRoma(-70), al: giornoRoma(-5) },
      { id: 'recente', dal: giornoRoma(-50), al: giornoRoma(-40) },
    ]
    await monta()
    await vaiA('Orari e chiusure')
    await screen.findAllByRole('button', { name: 'Annulla chiusura' })
    expect(screen.getAllByRole('button', { name: 'Annulla chiusura' })).toHaveLength(1)
  })

  it('dopo un salvataggio compare «Salvato.» negli orari e nelle regole', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Aggiungi chiusura' }))
    expect(await screen.findByText('Salvato.')).toBeInTheDocument()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Salva' }))
    expect(await screen.findByText('Salvato.')).toBeInTheDocument()
  })

  it('annullare una chiusura chiede conferma e dice che i giorni tornano da contare; oltre i 60 giorni non si propone', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Annulla chiusura' }))
    expect(screen.getByText(/tornano da contare per tutta la sede/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, annulla la chiusura' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'DELETE')?.url).toMatch(/\/chiusure\?.*id=c1/))
  })

  it('una chiusura con date passate chiede conferma prima di partire', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    const da = (await screen.findAllByLabelText('Da'))[2] as HTMLInputElement
    fireEvent.change(da, { target: { value: giornoRoma(-3) } })
    fireEvent.click(screen.getByRole('button', { name: 'Aggiungi chiusura' }))
    expect(screen.getByText(/giorni già passati/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'POST')).toBe(false)
  })

  it('sostituire uno schermo già collegato e scollegarlo chiedono conferma e dicono cosa succede', async () => {
    const giornoConSchermo = { attiva: true, inProva: false, chiusura: null, schermo: { abbinato: true, vistoIl: '2026-12-10T06:00:00Z' }, daDecidere: 0, persone: [] }
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      const metodo = init?.method ?? 'GET'
      richieste.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
      if (url.includes('/regole')) return json(corpoRegole)
      if (url.includes('/giorno')) return json(giornoConSchermo)
      return json({ success: true })
    })
    await monta()
    await vaiA('Schermo e regole')
    fireEvent.click(await screen.findByRole('button', { name: 'Usa questo computer come schermo' }))
    expect(screen.getByText(/smette di mostrare il codice/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'POST')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Indietro' }))
    fireEvent.click(screen.getByRole('button', { name: 'Scollega' }))
    expect(screen.getByText(/nessuna può timbrare/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, scollega' }))
    await waitFor(() => expect(richieste.some((r) => r.metodo === 'DELETE')).toBe(true))
  })

  it('la conferma di accensione dice quale orario vale, se lo schermo è collegato e che dopo gli orari cambiano da domani', async () => {
    corpoRegole = regole({}, { attiva: false })
    await monta()
    await vaiA('Schermo e regole')
    expect(await screen.findByText(/Per cominciare, in quest’ordine/)).toBeInTheDocument()
    expect(document.querySelector('[data-passo="resp"]')).toHaveTextContent('fatto')
    expect(document.querySelector('[data-passo="orari"]')).toHaveTextContent('8–16 dal lunedì al venerdì')
    expect(document.querySelector('[data-passo="schermo"]')).toHaveTextContent('da fare')
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    const dialogo = screen.getByRole('alertdialog')
    expect(dialogo).toHaveTextContent('8–16 dal lunedì al venerdì')
    expect(dialogo).toHaveTextContent('non è ancora collegato')
    expect(dialogo).toHaveTextContent('solo da domani')
  })

  it('chi non può accendere legge a chi chiederlo; la segreteria vede le regole in sola lettura', async () => {
    corpoRegole = regole({ puoModificare: false }, { attiva: false, provaFinoAl: '2099-01-10', qrSecondi: 12, cifreSecondi: 25 })
    await monta()
    await vaiA('Schermo e regole')
    expect(await screen.findByText(/chiedi alla direzione/)).toBeInTheDocument()
    expect(screen.getByText('Prova fino al 10 gennaio 2099')).toBeInTheDocument()
    expect(screen.getByText(/ogni 12 secondi, le cifre ogni 25 secondi/)).toBeInTheDocument()
  })

  it('dopo che ci si nomina responsabile il «Quadro mensile» compare senza ricaricare la pagina', async () => {
    corpoRegole = regole({ responsabile: null }, { responsabileId: null, attiva: false })
    await monta()
    await vaiA('Schermo e regole')
    expect(screen.queryByRole('button', { name: 'Quadro mensile' })).not.toBeInTheDocument()
    corpoRegole = regole({ sonoResponsabile: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Nomina' }))
    expect(await screen.findByRole('button', { name: 'Quadro mensile' })).toBeInTheDocument()
  })

  it('se il file Excel non arriva si vede l’errore', async () => {
    corpoRegole = regole({ sonoResponsabile: true })
    h.scarica.mockResolvedValue({ esito: 'non-riuscito' })
    await monta()
    await vaiA('Quadro mensile')
    fireEvent.click(await screen.findByRole('button', { name: 'Scarica Excel' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Excel non è stato scaricato')
  })

  it('il link della notifica si applica una volta e si toglie dall’indirizzo; una data impossibile ripiega su oggi', async () => {
    window.history.replaceState(null, '', '/admin/timbrature?sede=sede-due&giorno=2026-02-30')
    h.params = new URLSearchParams('sede=sede-due&giorno=2026-02-30')
    await monta()
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
    expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe(giornoRoma(0))
    expect(window.location.search).toBe('')
  })

  it('con la pagina già aperta, un link nuovo porta al suo giorno e rilegge', async () => {
    const r = render(<AdminTimbraturePage />)
    await screen.findByRole('button', { name: 'Giorno prima' })
    h.params = new URLSearchParams(`sede=sede-uno&giorno=${giornoRoma(-2)}`)
    r.rerender(<AdminTimbraturePage />)
    await waitFor(() => expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe(giornoRoma(-2)))
    expect(richieste.some((q) => q.url.includes(`giorno=${giornoRoma(-2)}`))).toBe(true)
  })

  it('il tocco su una notifica con la pagina aperta fa rileggere', async () => {
    await monta()
    const prima = richieste.filter((q) => q.url.includes('/giorno')).length
    await act(async () => { window.dispatchEvent(new CustomEvent('kv:notifica-aperta', { detail: { percorso: '/admin/timbrature' } })) })
    await waitFor(() => expect(richieste.filter((q) => q.url.includes('/giorno')).length).toBeGreaterThan(prima))
  })
})

describe('Correzioni 3', () => {
  it('«Salvato.» sparisce alla prima modifica del modulo', async () => {
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Aggiungi chiusura' }))
    expect(await screen.findByText('Salvato.')).toBeInTheDocument()
    fireEvent.change(screen.getAllByLabelText('A')[0], { target: { value: giornoRoma(3) } })
    expect(screen.queryByText('Salvato.')).not.toBeInTheDocument()
  })

  it('«Salvato.» dopo aver eliminato un’eccezione sparisce appena si compila «Aggiungi eccezione»', async () => {
    corpoTurni = [{ id: 'tB', utenteId: 'u7', nome: 'Elena', cognome: 'Verdi', giornoSettimana: 3, inizio: null, fine: null, dal: giornoRoma(5), al: null }]
    await monta()
    await vaiA('Orari e chiusure')
    fireEvent.click(await screen.findByRole('button', { name: 'Elimina' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sì, elimina' }))
    expect(await screen.findByText('Salvato.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Giorno della settimana'), { target: { value: '2' } })
    expect(screen.queryByText('Salvato.')).not.toBeInTheDocument()
  })
})

describe('Link della notifica con le sedi che arrivano dopo il montaggio', () => {
  const sedi = [{ id: 'sede-uno', nome: 'Uno' }, { id: 'sede-due', nome: 'Due' }]
  const ric = () => richieste.filter((q) => q.url.startsWith('/api/admin/timbrature'))

  it.each([['con la sede A nel cookie', 'sede-uno'], ['senza cookie', null]])('a pagina chiusa, %s: non si chiede niente di un’altra sede e si apre quella del link', async (_n, cookie) => {
    h.sedeCorrente = cookie
    h.elenco = { sedi: [], loading: true, errore: false }
    h.params = new URLSearchParams(`sede=sede-due&giorno=${giornoRoma(-1)}`)
    window.history.replaceState(null, '', `/admin/timbrature?sede=sede-due&giorno=${giornoRoma(-1)}`)
    const r = render(<AdminTimbraturePage />)
    expect(screen.getByText('Carico…')).toBeInTheDocument()
    expect(ric()).toHaveLength(0)
    h.elenco = { sedi, loading: false, errore: false }
    r.rerender(<AdminTimbraturePage />)
    await screen.findByRole('button', { name: 'Giorno prima' })
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
    expect(ric().length).toBeGreaterThan(0)
    expect(ric().every((q) => q.url.includes('scuola_id=sede-due'))).toBe(true)
    expect(ric().some((q) => q.url.includes(`giorno=${giornoRoma(-1)}`))).toBe(true)
    await waitFor(() => expect(window.location.search).toBe(''))
  })

  it('una sede del link che non è fra le tue si dice con una riga, senza aprire un’altra sede in silenzio', async () => {
    h.elenco = { sedi: [], loading: true, errore: false }
    h.params = new URLSearchParams('sede=altrui&giorno=2026-12-10')
    const r = render(<AdminTimbraturePage />)
    h.elenco = { sedi, loading: false, errore: false }
    r.rerender(<AdminTimbraturePage />)
    expect(await screen.findByText(/non è fra le tue/)).toBeInTheDocument()
    expect(h.soloSede).not.toHaveBeenCalled()
  })

  it('se l’elenco delle sedi non si carica il link non si perde: «Riprova» lo applica', async () => {
    h.sedeCorrente = null
    h.elenco = { sedi: [], loading: false, errore: true }
    h.params = new URLSearchParams('sede=sede-due')
    const r = render(<AdminTimbraturePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('elenco delle sedi')
    expect(ric()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Riprova' }))
    expect(h.ricarica).toHaveBeenCalled()
    h.elenco = { sedi, loading: false, errore: false }
    r.rerender(<AdminTimbraturePage />)
    await screen.findByRole('button', { name: 'Giorno prima' })
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
    expect(ric().every((q) => q.url.includes('scuola_id=sede-due'))).toBe(true)
  })

  it('a pagina già aperta, un link a un’altra sede non chiede dati della sede di prima', async () => {
    const r = render(<AdminTimbraturePage />)
    await screen.findByRole('button', { name: 'Giorno prima' })
    h.params = new URLSearchParams(`sede=sede-due&giorno=${giornoRoma(-2)}`)
    r.rerender(<AdminTimbraturePage />)
    await waitFor(() => expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe(giornoRoma(-2)))
    const delLink = ric().filter((q) => q.url.includes(`giorno=${giornoRoma(-2)}`))
    expect(delLink.length).toBeGreaterThan(0)
    expect(delLink.every((q) => q.url.includes('scuola_id=sede-due'))).toBe(true)
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
  })
})
