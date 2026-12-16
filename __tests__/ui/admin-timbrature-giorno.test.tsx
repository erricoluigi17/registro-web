/**
 * @vitest-environment jsdom
 *
 * La scheda «Giorno» della pagina Timbrature (segreteria). Si prova quello che alle 8:15 conta: i numeri in alto, l'ordine
 * (chi richiede un'azione sta sopra, chi è puntuale in fondo), la decisione che aggiorna la riga DAL SERVER, il rifiuto che
 * si vede e non fa sembrare riuscito niente, il doppio clic che manda un solo invio, e la risposta vecchia che non scavalca
 * la nuova quando si cambia giorno.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'ignoto' }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }))

import { TimbratureShell } from '@/components/features/admin/timbrature/TimbratureShell'

const SEDE = 'sede-uno'
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

const ieri = () => {
  const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  const [a, m, g] = oggi.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, g - 1, 12)).toISOString().slice(0, 10)
}
const persona = (id: string, cognome: string, stato: string, extra: Record<string, unknown> = {}) => ({
  utenteId: id, nome: 'Anna', cognome, stato, minutiRitardo: 0, oraAttesa: '08:00',
  turno: { inizio: '08:00', fine: '16:00', tolleranzaMin: 10 }, timbrature: [], decisione: null, variazione: null, ...extra,
})
const ritardo = (id: string, cognome: string, extra: Record<string, unknown> = {}) =>
  persona(id, cognome, 'ritardo_da_decidere', {
    minutiRitardo: 17,
    timbrature: [{ id: `t-${id}`, verso: 'entrata', avvenutaIl: '2026-12-10T07:17:00Z', metodo: 'qr', sedeNome: null }],
    ...extra,
  })

let giorno: Record<string, unknown>
let richieste: Array<{ url: string; metodo: string; corpo: Record<string, unknown> | null }>
let rispostaScrittura: (url: string) => Response | Promise<Response>
let rispostaGiorno: (url: string) => Response | Promise<Response>

beforeEach(() => {
  richieste = []
  giorno = {
    attiva: true, inProva: false, chiusura: null, schermo: { abbinato: false, vistoIl: null }, daDecidere: 1,
    persone: [persona('u1', 'Puntuale', 'puntuale', { timbrature: [{ id: 't1', verso: 'entrata', avvenutaIl: '2026-12-10T06:55:00Z', metodo: 'cifre', sedeNome: null }] }),
      persona('u2', 'Assente', 'non_timbrato'), ritardo('u3', 'Ritardataria')],
  }
  rispostaScrittura = () => json({ success: true, id: 'x' }, 201)
  rispostaGiorno = () => json(giorno)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET'
    richieste.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.includes('/giorno')) return rispostaGiorno(url)
    if (url.includes('/regole')) return json({ regole: {}, orari: [], responsabile: null, direzione: [], sonoResponsabile: false })
    return rispostaScrittura(url)
  }))
})
afterEach(() => vi.unstubAllGlobals())

const monta = async () => {
  const r = render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
  await screen.findByText(/Ritardataria/)
  return r
}
const righe = () => screen.getAllByRole('listitem').filter((li) => li.hasAttribute('data-stato'))

describe('Scheda Giorno', () => {
  it('in alto dice quante non hanno timbrato e quanti ritardi sono da decidere; chi richiede un’azione sta sopra e il puntuale in fondo', async () => {
    await monta()
    expect(screen.getByText('persona non ha ancora timbrato')).toBeInTheDocument()
    expect(screen.getByText('ritardo da decidere')).toBeInTheDocument()
    expect(righe().map((r) => r.getAttribute('data-stato'))).toEqual(['ritardo_da_decidere', 'non_timbrato', 'puntuale'])
    expect(within(righe()[0]).getByText(/Entrata 0?8:17 · 17 minuti di ritardo/)).toBeInTheDocument()
    expect(within(righe()[1]).getByText(/Non ha ancora timbrato · attesa alle 08:00/)).toBeInTheDocument()
  })

  it('«Comunicato» manda la decisione e la riga si aggiorna dalla risposta del server', async () => {
    await monta()
    rispostaScrittura = () => {
      giorno = {
        ...giorno, daDecidere: 0,
        persone: (giorno.persone as Array<Record<string, unknown>>).map((p) =>
          p.utenteId === 'u3' ? { ...p, stato: 'ritardo_comunicato', decisione: { esito: 'comunicato', decisaDaNome: 'Luisa', decisaIl: '2026-12-10T07:30:00Z' } } : p),
      }
      return json({ success: true, id: 'd1' }, 201)
    }
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Comunicato' }))
    await waitFor(() => expect(righe()[0].getAttribute('data-stato')).not.toBe('ritardo_da_decidere'))
    const post = richieste.find((r) => r.metodo === 'POST')!
    expect(post.url).toBe('/api/admin/timbrature/decisione')
    expect(post.corpo).toMatchObject({ scuola_id: SEDE, utente_id: 'u3', esito: 'comunicato' })
    expect(screen.getByText(/Deciso da: Luisa/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Non comunicato' })).not.toBeInTheDocument()
  })

  it('se il server rifiuta (409) si vede il messaggio e la riga si rilegge dal server, restando com’era', async () => {
    await monta()
    const letture = richieste.filter((r) => r.url.includes('/giorno')).length
    rispostaScrittura = () => json({ error: 'x', codice: 'GIORNATA_NON_IN_RITARDO' }, 409)
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Comunicato' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(richieste.filter((r) => r.url.includes('/giorno')).length).toBe(letture + 1))
    expect(righe()[0].getAttribute('data-stato')).toBe('ritardo_da_decidere')
  })

  it('un rifiuto che non è un 409 non fa rileggere: il messaggio si vede e basta', async () => {
    await monta()
    const letture = richieste.filter((r) => r.url.includes('/giorno')).length
    rispostaScrittura = () => json({ error: 'x', codice: 'ERRORE_INTERNO' }, 500)
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Comunicato' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(richieste.filter((r) => r.url.includes('/giorno')).length).toBe(letture)
  })

  it('doppio clic: un solo invio', async () => {
    await monta()
    let sblocca: (r: Response) => void = () => {}
    rispostaScrittura = () => new Promise<Response>((ok) => { sblocca = ok })
    const pulsante = within(righe()[0]).getByRole('button', { name: 'Comunicato' })
    fireEvent.click(pulsante)
    fireEvent.click(pulsante)
    await act(async () => sblocca(json({ success: true }, 201)))
    expect(richieste.filter((r) => r.metodo === 'POST')).toHaveLength(1)
  })

  it('cambiando giorno, finché la nuova risposta non arriva non si mostrano i dati del giorno di prima', async () => {
    await monta()
    let nuova: (r: Response) => void = () => {}
    rispostaGiorno = () => new Promise<Response>((ok) => { nuova = ok })
    fireEvent.click(screen.getByRole('button', { name: 'Giorno prima' }))
    expect(await screen.findByText('Carico…')).toBeInTheDocument()
    expect(screen.queryByText(/Ritardataria/)).not.toBeInTheDocument()
    await act(async () => nuova(json({ ...giorno, persone: [persona('u9', 'Soloieri', 'puntuale')] })))
    expect(await screen.findByText(/Soloieri/)).toBeInTheDocument()
  })

  it('cambiando giorno con una risposta in viaggio, quella vecchia non copre la nuova', async () => {
    let vecchia: (r: Response) => void = () => {}
    const iniziale = giorno
    // La prima lettura (oggi) resta in sospeso; la seconda (giorno prima) risponde subito con un'altra persona.
    let chiamate = 0
    rispostaGiorno = () => {
      chiamate++
      if (chiamate === 1) return new Promise<Response>((ok) => { vecchia = ok })
      return json({ ...iniziale, persone: [persona('u9', 'Soloieri', 'puntuale')] })
    }
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Giorno prima' }))
    await screen.findByText(/Soloieri/)
    await act(async () => vecchia(json(iniziale)))
    expect(screen.getByText(/Soloieri/)).toBeInTheDocument()
    expect(screen.queryByText(/Ritardataria/)).not.toBeInTheDocument()
  })

  it('«Annulla timbratura» chiede conferma e dice cosa succede; solo dopo il sì parte l’annullo', async () => {
    await monta()
    const riga = righe()[0]
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Annulla timbratura' }))
    expect(within(riga).getByText(/Un annullo non si annulla/)).toBeInTheDocument()
    expect(richieste.filter((r) => r.metodo === 'POST')).toHaveLength(0)
    fireEvent.click(within(riga).getByRole('button', { name: 'Sì, annulla' }))
    await waitFor(() => expect(richieste.some((r) => r.metodo === 'POST')).toBe(true))
    expect(richieste.find((r) => r.metodo === 'POST')!.corpo).toMatchObject({ solo_annulla: true, sostituisce_id: 't-u3', scuola_id: SEDE })
  })

  it('con la prova in corso un avviso dice che quei giorni non contano', async () => {
    giorno = { ...giorno, inProva: true }
    await monta()
    expect(screen.getByRole('note')).toHaveTextContent('non contano nei totali')
  })

  it('«Inserisci a mano» respinto per fuori sequenza: si vede il messaggio e si propone di correggere quella che c’è; la correzione manda sostituisce_id', async () => {
    await monta()
    const riga = righe()[0]
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Inserisci a mano' }))
    fireEvent.change(within(riga).getByLabelText('Ora'), { target: { value: '08:05' } })
    rispostaScrittura = () => json({ error: 'x', codice: 'TIMBRATURA_FUORI_SEQUENZA' }, 409)
    fireEvent.click(within(riga).getByRole('button', { name: 'Salva' }))
    expect(await within(riga).findByRole('alert')).toBeInTheDocument()
    rispostaScrittura = () => json({ id: 'n' }, 201)
    fireEvent.click(within(riga).getByRole('button', { name: 'Correggi la timbratura che c’è già' }))
    fireEvent.change(within(riga).getByLabelText('Ora giusta'), { target: { value: '08:05' } })
    fireEvent.click(within(riga).getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(richieste.filter((r) => r.metodo === 'POST')).toHaveLength(2))
    expect(richieste.filter((r) => r.metodo === 'POST')[1].corpo).toMatchObject({ sostituisce_id: 't-u3', ora: '08:05', verso: 'entrata' })
  })

  it('«Correggi l’ora» è disponibile su ogni timbratura', async () => {
    await monta()
    const riga = righe()[0]
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    expect(within(riga).getByRole('button', { name: 'Correggi l’ora' })).toBeInTheDocument()
  })

  it('«in attesa» dice «Attesa alle 10:00», non conta fra chi non ha timbrato e non propone «Assente»', async () => {
    giorno = { ...giorno, daDecidere: 0, persone: [persona('u4', 'Mancante', 'non_timbrato'), persona('u5', 'Inattesa', 'in_attesa', { oraAttesa: '10:00' }), persona('u6', 'Inattesa2', 'in_attesa', { oraAttesa: '11:00' })] }
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    expect(await screen.findByText('Attesa alle 10:00')).toBeInTheDocument()
    // Il contatore in alto conta UNA persona (il solo «non timbrato»), non tre e non zero: le due «in attesa» ne restano fuori.
    expect(screen.getByText('persona non ha ancora timbrato').previousElementSibling).toHaveTextContent(/^1$/)
    const riga = righe().find((r) => r.getAttribute('data-stato') === 'in_attesa')!
    expect(within(riga).queryByRole('button', { name: 'Assente' })).not.toBeInTheDocument()
    expect(within(riga).getByRole('button', { name: 'Inserisci a mano' })).toBeInTheDocument()
  })

  it('su un giorno passato dice «Non ha timbrato», senza «ancora»', async () => {
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: ieri(), n: 0 }} />)
    await screen.findByText(/Ritardataria/)
    expect(screen.getByText('persona non ha timbrato')).toBeInTheDocument()
    expect(screen.queryByText(/ancora timbrato/)).not.toBeInTheDocument()
    expect(within(righe()[1]).getByText(/Non ha timbrato/)).toBeInTheDocument()
  })

  it('«Assente» su un giorno passato chiede conferma e solo dopo il sì scrive', async () => {
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: ieri(), n: 0 }} />)
    await screen.findByText(/Ritardataria/)
    fireEvent.click(within(righe()[1]).getByRole('button', { name: 'Assente' }))
    expect(within(righe()[1]).getByText(/già passato/)).toBeInTheDocument()
    expect(richieste.filter((r) => r.metodo === 'POST')).toHaveLength(0)
    fireEvent.click(within(righe()[1]).getByRole('button', { name: 'Sì, segna assente' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'POST')?.corpo).toMatchObject({ tipo: 'assenza', dal: ieri(), al: ieri(), utente_id: 'u2' }))
  })

  it('«Annulla assenza» chiede conferma e manda DELETE variazioni?id=', async () => {
    giorno = { ...giorno, persone: [persona('u6', 'Assenta', 'assente', { variazione: { id: 'v1', tipo: 'assenza', dal: '2026-12-10', al: '2026-12-12', ora: null } })] }
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    const riga = (await screen.findAllByRole('listitem')).find((li) => li.hasAttribute('data-stato'))!
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Annulla assenza' }))
    expect(within(riga).getByText(/tornano da contare/)).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'DELETE')).toBe(false)
    fireEvent.click(within(riga).getByRole('button', { name: 'Sì, annulla' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'DELETE')?.url).toMatch(/\/variazioni\?.*id=v1/))
  })

  it('un giorno di chiusura mostra l’avviso con le date in italiano', async () => {
    giorno = { ...giorno, chiusura: { dal: '2026-12-08', al: '2026-12-09' } }
    await monta()
    expect(screen.getByRole('note')).toHaveTextContent('8 dicembre 2026 – 9 dicembre 2026')
  })

  it('una decisione senza nome e una presa un altro giorno si leggono con la data', async () => {
    giorno = { ...giorno, persone: [
      persona('u7', 'Senzanome', 'ritardo_comunicato', { minutiRitardo: 15, decisione: { esito: 'comunicato', decisaDaNome: null, decisaIl: '2026-12-03T07:30:00Z' } }),
    ] }
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    expect(await screen.findByText(/Deciso il 3 dicembre 2026, alle 08:30/)).toBeInTheDocument()
    expect(screen.queryByText(/Deciso da:/)).not.toBeInTheDocument()
  })

  it('durante l’invio il pulsante dice «Invio…»; fra il successo e la nuova lettura i pulsanti non ci sono; la riga decisa resta al suo posto e la decisione è annunciata', async () => {
    await monta()
    let postOk: (r: Response) => void = () => {}
    let letturaOk: (r: Response) => void = () => {}
    rispostaScrittura = () => new Promise<Response>((ok) => { postOk = ok })
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Comunicato' }))
    expect(within(righe()[0]).getByRole('button', { name: 'Invio…' })).toBeInTheDocument()
    const dopo = {
      ...giorno, daDecidere: 0,
      persone: (giorno.persone as Array<Record<string, unknown>>).map((p) =>
        p.utenteId === 'u3' ? { ...p, stato: 'ritardo_comunicato', decisione: { esito: 'comunicato', decisaDaNome: 'Luisa', decisaIl: new Date().toISOString() } } : p),
    }
    rispostaGiorno = () => new Promise<Response>((ok) => { letturaOk = ok })
    await act(async () => postOk(json({ success: true }, 201)))
    // Successo, ma la nuova lettura non è arrivata: nessun pulsante di decisione sulla riga.
    expect(within(righe()[0]).queryByRole('button', { name: /Comunicato/ })).not.toBeInTheDocument()
    expect(within(righe()[0]).queryByRole('button', { name: 'Invio…' })).not.toBeInTheDocument()
    await act(async () => letturaOk(json(dopo)))
    await waitFor(() => expect(righe()[0].getAttribute('data-stato')).toBe('ritardo_comunicato'))
    // Resta al suo posto (in alto) anche se ora peserebbe meno di chi non ha timbrato.
    expect(righe()[0]).toHaveTextContent('Ritardataria')
    expect(within(righe()[0]).getByRole('status')).toHaveTextContent('Deciso: Comunicato')
  })

  it('una rilettura di sfondo non chiude un pannello aperto', async () => {
    const { rerender } = await monta()
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Inserisci a mano' }))
    expect(within(righe()[0]).getByLabelText('Ora')).toBeInTheDocument()
    rerender(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    const prima = richieste.filter((r) => r.url.includes('/giorno')).length
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(richieste.filter((r) => r.url.includes('/giorno')).length).toBeGreaterThan(prima))
    expect(within(righe()[0]).getByLabelText('Ora')).toBeInTheDocument()
  })

  it('un link nuovo porta al suo giorno anche a pagina già aperta, e il giorno scelto a mano non cambia da solo', async () => {
    const { rerender } = render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    await screen.findByText(/Ritardataria/)
    fireEvent.change(screen.getByLabelText('Giorno da guardare'), { target: { value: '2026-11-02' } })
    await waitFor(() => expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe('2026-11-02'))
    // Una rilettura (ritorno in primo piano) non tocca il giorno scelto.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe('2026-11-02')
    rerender(<TimbratureShell scuolaId={SEDE} link={{ giorno: '2026-12-10', n: 1 }} />)
    await waitFor(() => expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe('2026-12-10'))
    expect(richieste.some((r) => r.url.includes('giorno=2026-12-10'))).toBe(true)
  })

  it('«Oggi» riporta al giorno di oggi', async () => {
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: '2025-01-08', n: 0 }} />)
    await screen.findByText(/Ritardataria/)
    fireEvent.click(screen.getByRole('button', { name: 'Oggi' }))
    const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
    await waitFor(() => expect((screen.getByLabelText('Giorno da guardare') as HTMLInputElement).value).toBe(oggi))
  })

  it('«Altre azioni» propone solo ciò che la route accetta in quel giorno', async () => {
    const giornoRoma = (n: number) => {
      const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
      const [a, m, g] = oggi.split('-').map(Number)
      return new Date(Date.UTC(a, m - 1, g + n, 12)).toISOString().slice(0, 10)
    }
    const menu = async (n: number) => {
      const { unmount } = render(<TimbratureShell scuolaId={SEDE} link={{ giorno: giornoRoma(n), n: 0 }} />)
      await screen.findByText(/Ritardataria/)
      const riga = righe().find((r) => r.querySelector('span')?.textContent?.startsWith('Assente'))!
      const altre = within(riga).queryByRole('button', { name: 'Altre azioni' })
      if (altre) fireEvent.click(altre)
      const nomi = within(riga).queryAllByRole('button').map((b) => b.textContent)
      unmount()
      return nomi
    }
    // Il futuro: niente timbratura a mano, ma l'entrata concordata sì.
    const futuro = await menu(3)
    expect(futuro).toContain('Entrata concordata')
    expect(futuro).not.toContain('Inserisci a mano')
    // Il passato dentro i 60 giorni: a mano sì, concordata no.
    const passato = await menu(-3)
    expect(passato).toContain('Inserisci a mano')
    expect(passato).not.toContain('Entrata concordata')
    // Oltre i 60 giorni: niente a mano.
    const lontano = await menu(-70)
    expect(lontano).not.toContain('Inserisci a mano')
    // E «Assente» non si offre oltre i 60 giorni, dove la route rifiuta (né come pulsante principale né nel menu).
    expect(lontano).not.toContain('Assente')
  })

  it('il fuoco entra nel pannello che si apre e, alla chiusura, torna a «Altre azioni»', async () => {
    await monta()
    const riga = righe()[0]
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Inserisci a mano' }))
    await waitFor(() => expect(within(riga).getByLabelText('Cosa registri')).toHaveFocus())
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    await waitFor(() => expect(within(riga).getByRole('button', { name: 'Altre azioni' })).toHaveFocus())
  })

  it('una lettura vecchia che arriva dopo non chiude la ricarica nuova: i pulsanti non tornano sui dati vecchi', async () => {
    await monta()
    const vecchi = JSON.parse(JSON.stringify(giorno))
    let primaOk: (r: Response) => void = () => {}
    let secondaOk: (r: Response) => void = () => {}
    let n = 0
    rispostaGiorno = () => new Promise<Response>((ok) => { if (n++ === 0) primaOk = ok; else secondaOk = ok })
    // Una rilettura di sfondo parte (lenta), poi l'azione dell'utente ne chiede un'altra (giro esterno e ricarica).
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(1))
    rispostaScrittura = () => json({ success: true }, 201)
    fireEvent.click(within(righe()[0]).getByRole('button', { name: 'Comunicato' }))
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(2))
    // Arriva la lettura VECCHIA (dati di prima): non deve far tornare i pulsanti, la nuova non è arrivata.
    await act(async () => primaOk(json(vecchi)))
    expect(within(righe()[0]).queryByRole('button', { name: 'Comunicato' })).not.toBeInTheDocument()
    const nuovi = { ...vecchi, daDecidere: 0, persone: vecchi.persone.map((p: { utenteId: string }) => (p.utenteId === 'u3' ? { ...p, stato: 'ritardo_comunicato', decisione: { esito: 'comunicato', decisaDaNome: 'L', decisaIl: new Date().toISOString() } } : p)) }
    await act(async () => secondaOk(json(nuovi)))
    await waitFor(() => expect(righe()[0].getAttribute('data-stato')).toBe('ritardo_comunicato'))
  })

  it('dopo un salvataggio riuscito il fuoco resta sulla riga (non si perde sul documento)', async () => {
    await monta()
    const riga = righe()[0]
    fireEvent.click(within(riga).getByRole('button', { name: 'Comunicato' }))
    await waitFor(() => expect(righe()[0].getAttribute('data-stato')).toBe('ritardo_da_decidere'))
    await waitFor(() => expect(riga.contains(document.activeElement)).toBe(true))
  })

  it('le persone puntuali hanno «Orari e metodo» e «Altre azioni» sulla stessa riga', async () => {
    await monta()
    const riga = righe().find((r) => r.getAttribute('data-stato') === 'puntuale')!
    const a = within(riga).getByRole('button', { name: 'Orari e metodo' })
    const b = within(riga).getByRole('button', { name: 'Altre azioni' })
    expect(a.parentElement).toBe(b.parentElement!.parentElement)
  })

  it('una sede spenta con giorni registrati lo dice; la frase «non sono ancora accese» c\'è solo se non lo sono mai state', async () => {
    giorno = { ...giorno, attiva: false }
    await monta()
    expect(screen.getByText(/spente: stai guardando un giorno registrato/)).toBeInTheDocument()
  })

  const giornoRoma = (n: number) => {
    const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
    const [a, m, g] = oggi.split('-').map(Number)
    return new Date(Date.UTC(a, m - 1, g + n, 12)).toISOString().slice(0, 10)
  }
  const conAssenza = (dal: number, al: number) => {
    giorno = { ...giorno, persone: [persona('u8', 'Assenta', 'assente', { variazione: { id: 'v9', tipo: 'assenza', dal: giornoRoma(dal), al: giornoRoma(al), ora: null } })] }
  }

  it('«È rientrata» per un’assenza in corso: conferma, poi PATCH variazioni con al = ieri', async () => {
    conAssenza(-3, 2)
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    const riga = (await screen.findAllByRole('listitem')).find((li) => li.hasAttribute('data-stato'))!
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'È rientrata' }))
    expect(within(riga).getByText(/I giorni prima restano assenti/)).toBeInTheDocument()
    expect(within(riga).getByText(new RegExp(`L’assenza finisce il ${new Date(giornoRoma(-1) + 'T12:00:00Z').getUTCDate()} `))).toBeInTheDocument()
    expect(richieste.some((r) => r.metodo === 'PATCH')).toBe(false)
    fireEvent.click(within(riga).getByRole('button', { name: 'Sì, è rientrata' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'PATCH')?.corpo).toMatchObject({ id: 'v9', al: giornoRoma(-1) }))
  })

  it('«È rientrata» non c’è se l’assenza comincia oggi o è già finita; «Annulla assenza» non c’è oltre i 60 giorni', async () => {
    const menu = async (dal: number, al: number) => {
      conAssenza(dal, al)
      const { unmount } = render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
      const riga = (await screen.findAllByRole('listitem')).find((li) => li.hasAttribute('data-stato'))!
      const altre = within(riga).queryByRole('button', { name: 'Altre azioni' })
      if (altre) fireEvent.click(altre)
      const nomi = within(riga).queryAllByRole('button').map((b) => b.textContent)
      unmount()
      return nomi
    }
    const iniziaOggi = await menu(0, 3)
    expect(iniziaOggi).not.toContain('È rientrata')
    expect(iniziaOggi).toContain('Annulla assenza')
    const finita = await menu(-5, -1)
    expect(finita).not.toContain('È rientrata')
    const vecchia = await menu(-70, 3)
    expect(vecchia).toContain('È rientrata')
    expect(vecchia).not.toContain('Annulla assenza')
  })

  it('l’uscita a mano non si offre a chi non ha nessuna timbratura', async () => {
    await monta()
    const riga = righe().find((r) => r.getAttribute('data-stato') === 'non_timbrato')!
    fireEvent.click(within(riga).getByRole('button', { name: 'Inserisci a mano' }))
    const verso = within(riga).getByLabelText('Cosa registri') as HTMLSelectElement
    expect([...verso.options].map((o) => o.value)).toEqual(['entrata'])
    // Chi ha già l'entrata può registrare l'uscita.
    const conEntrata = righe().find((r) => r.getAttribute('data-stato') === 'ritardo_da_decidere')!
    fireEvent.click(within(conEntrata).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(conEntrata).getByRole('button', { name: 'Inserisci a mano' }))
    expect([...(within(conEntrata).getByLabelText('Cosa registri') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['entrata', 'uscita'])
  })

  it('con un pannello aperto, un rifiuto non sposta il fuoco; su un pulsante diretto resta sul pulsante', async () => {
    await monta()
    const riga = righe().find((r) => r.getAttribute('data-stato') === 'non_timbrato')!
    fireEvent.click(within(riga).getByRole('button', { name: 'Inserisci a mano' }))
    const ora = within(riga).getByLabelText('Ora') as HTMLInputElement
    fireEvent.change(ora, { target: { value: '08:30' } })
    const verso = within(riga).getByLabelText('Cosa registri')
    verso.focus()
    rispostaScrittura = () => json({ error: 'x', codice: 'ERRORE_INTERNO' }, 500)
    const salva = within(riga).getByRole('button', { name: 'Salva' })
    salva.focus()
    fireEvent.click(salva)
    await screen.findByRole('alert')
    expect(riga.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(within(riga).getByLabelText('Cosa registri'))
    // Pulsante diretto: dopo un rifiuto il fuoco non salta a «Altre azioni».
    const diretto = within(righe()[0]).getByRole('button', { name: 'Comunicato' })
    diretto.focus()
    fireEvent.click(diretto)
    await waitFor(() => expect(within(righe()[0]).getByRole('button', { name: 'Comunicato' })).toBeInTheDocument())
    expect(document.activeElement).not.toBe(within(righe()[0]).queryByRole('button', { name: 'Altre azioni' }))
  })

  it('se la chiusura dell’assenza si incrocia con un’altra modifica (409) si vede il testo, la riga si rilegge e «È rientrata» resta disponibile', async () => {
    conAssenza(-3, 2)
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: null, n: 0 }} />)
    const riga = (await screen.findAllByRole('listitem')).find((li) => li.hasAttribute('data-stato'))!
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'È rientrata' }))
    const letture = richieste.filter((r) => r.url.includes('/giorno')).length
    rispostaScrittura = () => json({ error: 'x', codice: 'CONFLITTO_CONCORRENTE' }, 409)
    fireEvent.click(within(riga).getByRole('button', { name: 'Sì, è rientrata' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(richieste.filter((r) => r.url.includes('/giorno')).length).toBe(letture + 1))
    await waitFor(() => expect(within(riga).getByRole('button', { name: 'Altre azioni' })).toBeInTheDocument())
    // Il pannello della conferma è ancora aperto: si chiude e si riapre il menu.
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    expect(within(riga).getByRole('button', { name: 'È rientrata' })).toBeInTheDocument()
  })

  it('«Rientra in questo giorno» su un giorno futuro dell’assenza: al = giorno guardato meno uno', async () => {
    conAssenza(-3, 6)
    render(<TimbratureShell scuolaId={SEDE} link={{ giorno: giornoRoma(4), n: 0 }} />)
    const riga = (await screen.findAllByRole('listitem')).find((li) => li.hasAttribute('data-stato'))!
    fireEvent.click(within(riga).getByRole('button', { name: 'Altre azioni' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Rientra in questo giorno' }))
    fireEvent.click(within(riga).getByRole('button', { name: 'Sì, è rientrata' }))
    await waitFor(() => expect(richieste.find((r) => r.metodo === 'PATCH')?.corpo).toMatchObject({ id: 'v9', al: giornoRoma(3) }))
  })

  it('dopo un 409 su «Comunicato» il fuoco resta sulla riga', async () => {
    await monta()
    const riga = righe()[0]
    rispostaScrittura = () => json({ error: 'x', codice: 'GIORNATA_NON_IN_RITARDO' }, 409)
    const b = within(riga).getByRole('button', { name: 'Comunicato' })
    b.focus()
    fireEvent.click(b)
    await screen.findByRole('alert')
    await waitFor(() => expect(within(righe()[0]).queryAllByRole('button').length).toBeGreaterThan(0))
    await waitFor(() => expect(righe()[0].contains(document.activeElement)).toBe(true))
  })
})
