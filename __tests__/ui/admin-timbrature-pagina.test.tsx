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
}))

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'ignoto' }))
vi.mock('next/navigation', () => ({ useSearchParams: () => h.params, useRouter: () => ({ push: h.push }) }))
vi.mock('@/lib/context/sede-context', () => ({
  useSediAttive: () => ({ sedi: [{ id: 'sede-uno', nome: 'Uno' }, { id: 'sede-due', nome: 'Due' }], sedeCorrente: h.sedeCorrente, soloSede: h.soloSede }),
  SedeRequired: ({ children }: { children: (id: string) => React.ReactNode }) => (h.sedeCorrente ? <>{children(h.sedeCorrente)}</> : <p>Scegli una sede</p>),
}))

import AdminTimbraturePage from '@/app/(dashboard)/admin/timbrature/page'

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

const regole = (extra: Record<string, unknown> = {}, regoleSede: Record<string, unknown> = {}) => ({
  regole: { scuolaId: 'sede-uno', attiva: true, attivaDal: '2026-12-01', provaFinoAl: null, qrSecondi: 10, cifreSecondi: 20, responsabileId: 'r1', ...regoleSede },
  orari: [], responsabile: { id: 'r1', nome: 'Rita', cognome: 'Rossi' }, direzione: [{ id: 'r1', nome: 'Rita', cognome: 'Rossi' }], sonoResponsabile: false, ...extra,
})

let corpoRegole: unknown
let richieste: Array<{ url: string; metodo: string; corpo: Record<string, unknown> | null }>
let rispostaPost: (url: string, metodo: string) => Response | Promise<Response>
let rispostaCodice: () => Response

beforeEach(() => {
  h.params = new URLSearchParams()
  h.sedeCorrente = 'sede-uno'
  h.soloSede.mockReset()
  h.push.mockReset()
  richieste = []
  corpoRegole = regole()
  rispostaPost = () => json({ success: true }, 200)
  rispostaCodice = () => json({}, 409)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET'
    richieste.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.startsWith('/api/schermo/codice')) return rispostaCodice()
    if (metodo !== 'GET') return rispostaPost(url, metodo)
    if (url.includes('/regole')) return json(corpoRegole)
    if (url.includes('/giorno')) return json({ attiva: true, inProva: false, chiusura: null, schermo: { abbinato: false, vistoIl: null }, daDecidere: 0, persone: [] })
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
  fireEvent.click(screen.getByRole('button', { name: nome }))
}

describe('Pagina Timbrature', () => {
  it('apre il giorno e la sede del link della notifica', async () => {
    h.params = new URLSearchParams('sede=sede-due&giorno=2026-12-10')
    await monta()
    expect(h.soloSede).toHaveBeenCalledWith('sede-due')
    expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe('2026-12-10')
    expect(richieste.some((r) => r.url.includes('/giorno') && r.url.includes('giorno=2026-12-10') && r.url.includes('scuola_id=sede-uno'))).toBe(true)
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
    const excel = screen.getByRole('link', { name: 'Scarica Excel' })
    expect(excel.getAttribute('href')).toMatch(/^\/api\/admin\/timbrature\/esporta\?.*mese=\d{4}-\d{2}/)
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
