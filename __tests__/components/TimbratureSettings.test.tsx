/**
 * @vitest-environment jsdom
 *
 * Compito 10 · l'interruttore delle timbrature raggiungibile da Impostazioni → Timbrature insegnanti.
 * Stesso comportamento della scheda «Schermo e regole»: conferma prima di accendere o spegnere, una sola PUT, errori visibili.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'ignoto' }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }))

import { SchedaSchermo } from '@/components/features/admin/timbrature/SchedaSchermo'
import { TimbratureSettings } from '@/components/features/admin/settings/TimbratureSettings'

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

const regole = (extra: Record<string, unknown> = {}, regoleSede: Record<string, unknown> = {}) => ({
  regole: { scuolaId: 'sede-uno', attiva: false, attivaDal: null, provaFinoAl: null, qrSecondi: 10, cifreSecondi: 20, responsabileId: 'r1', ...regoleSede },
  orari: [], responsabile: { id: 'r1', nome: 'Rita', cognome: 'Rossi' }, direzione: [{ id: 'r1', nome: 'Rita', cognome: 'Rossi' }], sonoResponsabile: false, ...extra,
})

let corpoRegole: ReturnType<typeof regole>
let richieste: Array<{ url: string; metodo: string; corpo: Record<string, unknown> | null }>
let rispostaPut: () => Response

beforeEach(() => {
  richieste = []
  corpoRegole = regole()
  rispostaPut = () => {
    // come la route vera: dopo la PUT riuscita la lettura successiva vede lo stato nuovo
    const corpo = richieste[richieste.length - 1].corpo
    if (corpo && typeof corpo.attiva === 'boolean') corpoRegole = { ...corpoRegole, regole: { ...corpoRegole.regole, attiva: corpo.attiva } }
    return json({ success: true })
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET'
    richieste.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
    if (metodo === 'PUT') return rispostaPut()
    if (url.includes('/regole')) return json(corpoRegole)
    if (url.includes('/giorno')) return json({ attiva: false, inProva: false, chiusura: null, schermo: { abbinato: false, vistoIl: null }, daDecidere: 0, persone: [] })
    return json({})
  }))
})
afterEach(() => vi.unstubAllGlobals())

const monta = async () => {
  render(<TimbratureSettings scuolaId="sede-uno" />)
  await screen.findByRole('heading', { name: /Timbrature (spente|accese)/ })
}
const put = () => richieste.filter((r) => r.metodo === 'PUT')

describe('Impostazioni · Timbrature insegnanti', () => {
  it('una sede mai accesa dice «Timbrature spente» e rimanda alla pagina Timbrature', async () => {
    await monta()
    expect(screen.getByRole('heading', { name: 'Timbrature spente' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Vai alla pagina Timbrature' })).toHaveAttribute('href', expect.stringContaining('/admin/timbrature'))
  })

  it('accendere chiede conferma; il sì manda UNA PUT e poi lo stato diventa «Timbrature accese»', async () => {
    await monta()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    expect(put()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, accendi' }))
    await screen.findByRole('heading', { name: 'Timbrature accese' })
    expect(put()).toHaveLength(1)
    expect(put()[0].corpo).toEqual({ scuola_id: 'sede-uno', attiva: true })
    expect(put()[0].url).toContain('/api/admin/timbrature/regole')
  })

  it('spegnere chiede conferma; il sì manda UNA PUT con attiva: false', async () => {
    corpoRegole = regole({}, { attiva: true })
    await monta()
    expect(screen.getByRole('heading', { name: 'Timbrature accese' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Spegni le timbrature' }))
    expect(put()).toHaveLength(0)
    fireEvent.click(await screen.findByRole('button', { name: /^Sì, spegni/ }))
    await screen.findByRole('heading', { name: 'Timbrature spente' })
    expect(put()).toHaveLength(1)
    expect(put()[0].corpo).toEqual({ scuola_id: 'sede-uno', attiva: false })
  })

  it('senza responsabile l’accensione è bloccata e nessuna PUT parte', async () => {
    corpoRegole = regole({ responsabile: null }, { responsabileId: null })
    await monta()
    expect(screen.getByText(/manca il responsabile/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    expect(screen.queryByRole('button', { name: 'Sì, accendi' })).not.toBeInTheDocument()
    expect(put()).toHaveLength(0)
  })

  it('la segreteria (sola lettura) non ha il pulsante di accensione', async () => {
    corpoRegole = regole({ puoModificare: false })
    await monta()
    expect(screen.queryByRole('button', { name: 'Accendi le timbrature' })).not.toBeInTheDocument()
    expect(screen.getByText(/chiedi alla direzione/)).toBeInTheDocument()
  })

  it('PUT rifiutata: l’errore si vede e lo stato resta quello di prima', async () => {
    rispostaPut = () => json({ error: 'No', codice: 'X' }, 500)
    await monta()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sì, accendi' }))
    expect(await screen.findByText('Non è stato salvato niente. Riprova.')).toBeInTheDocument()
    await waitFor(() => expect(put()).toHaveLength(1))
    expect(screen.getByRole('heading', { name: 'Timbrature spente' })).toBeInTheDocument()
  })

  it('lettura fallita: errore e «Riprova»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'giù' }, 500)))
    render(<TimbratureSettings scuolaId="sede-uno" />)
    expect(await screen.findByRole('button', { name: 'Riprova' })).toBeInTheDocument()
  })

  it('senza responsabile il pulsante di accensione è dipinto da spento', async () => {
    corpoRegole = regole({ responsabile: null }, { responsabileId: null })
    await monta()
    const b = screen.getByRole('button', { name: 'Accendi le timbrature' })
    expect(b).toHaveAttribute('aria-disabled', 'true')
    expect(b.className).toContain('aria-disabled:bg-kidville-neutral-soft')
    expect(b.className).toContain('aria-disabled:text-kidville-sub')
  })

  it('con il responsabile il pulsante non è dipinto da spento', async () => {
    await monta()
    expect(screen.getByRole('button', { name: 'Accendi le timbrature' }).className).not.toContain('aria-disabled:bg-kidville-neutral-soft')
  })

  it('lettura del giorno in errore: la conferma non dice niente sullo schermo', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      richieste.push({ url, metodo: init?.method ?? 'GET', corpo: null })
      if (url.includes('/giorno')) return json({ error: 'giù' }, 500)
      return json(corpoRegole)
    }))
    await monta()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    expect(await screen.findByRole('button', { name: 'Sì, accendi' })).toBeInTheDocument()
    expect(screen.queryByText(/schermo è|schermo non è/i)).not.toBeInTheDocument()
  })

  it('con lo schermo non collegato la conferma lo dice', async () => {
    await monta()
    fireEvent.click(screen.getByRole('button', { name: 'Accendi le timbrature' }))
    expect(await screen.findByText(/Lo schermo non è ancora collegato/)).toBeInTheDocument()
  })

  it('cambiando sede con la conferma aperta la conferma si chiude e nessuna PUT parte', async () => {
    const { rerender } = render(<TimbratureSettings scuolaId="sede-uno" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Accendi le timbrature' }))
    expect(screen.getByRole('button', { name: 'Sì, accendi' })).toBeInTheDocument()
    rerender(<TimbratureSettings scuolaId="sede-due" />)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sì, accendi' })).not.toBeInTheDocument())
    expect(put()).toHaveLength(0)
  })

  it('SchedaSchermo: dopo l’accensione parte onCambio', async () => {
    const onCambio = vi.fn()
    render(<SchedaSchermo scuolaId="sede-uno" onCambio={onCambio} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Accendi le timbrature' }))
    expect(onCambio).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sì, accendi' }))
    await waitFor(() => expect(onCambio).toHaveBeenCalledTimes(1))
    expect(put()).toHaveLength(1)
  })
})
