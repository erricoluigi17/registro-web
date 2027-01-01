/**
 * LA RISPOSTA DI UN SALVATAGGIO VALE PER IL SUO GIORNO.
 *
 * L'insegnante tocca «Presente» e, prima che il server risponda, passa al giorno prima. La risposta
 * (o il fallimento) riguarda il giorno di partenza: non deve cambiare la riga del giorno che ora è a
 * schermo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'

vi.mock('@/lib/offline/db', () => ({}))
// `t` stabile fra un render e l'altro, come quello vero: il caricamento dell'appello ne dipende.
vi.mock('next-intl', () => {
    const t = Object.assign((k: string) => k, { rich: (k: string) => k, has: () => true })
    return { useTranslations: () => t, useLocale: () => 'it' }
})
vi.mock('@/lib/logging/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/logging/client')>()),
    logClient: vi.fn(),
}))

import { AppelloGiornaliero } from '@/components/features/teacher/attendance/AppelloGiornaliero'

const OGGI = '2026-09-25'
const IERI = '2026-09-24'
const BIMBO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const DOCENTE = '11111111-1111-4111-8111-111111111111'

let rispondi: (r: { status: number; body: unknown }) => void
const risposta = (status: number, body: unknown) =>
    ({ ok: status < 300, status, json: () => Promise.resolve(body) }) as Response

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${OGGI}T12:00:00.000Z`))
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith('/api/diary/students')) return Promise.resolve(risposta(200, [{ id: BIMBO, nome: 'Bimbo', cognome: 'Uno' }]))
        if (url.startsWith('/api/attendance/daily')) {
            if (init?.method === 'POST') return new Promise<Response>((ok) => { rispondi = (r) => ok(risposta(r.status, r.body)) })
            const data = new URL(url, 'http://x').searchParams.get('data')
            return Promise.resolve(risposta(200, data === IERI
                ? [{ id: 'p-ieri', alunno_id: BIMBO, data: IERI, stato: 'assente', orario_entrata: null, orario_uscita: null, registrato_da: DOCENTE }]
                : []))
        }
        return Promise.resolve(risposta(200, []))
    }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

const premuto = (stato: string) => document.querySelector(`#btn-${stato}-${BIMBO}`)?.getAttribute('aria-pressed')

async function toccaPresenteEVaiAIeri() {
    render(<AppelloGiornaliero sezione="Sezione prova" sectionId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" />)
    await screen.findByText('Bimbo Uno')
    fireEvent.click(document.querySelector(`#btn-presente-${BIMBO}`)!)
    await waitFor(() => expect(rispondi).toBeTypeOf('function'))
    fireEvent.click(document.querySelector('[title="giornoPrecedente"], [title="Giorno precedente"]')!)
}

describe('appello: si cambia giorno con un salvataggio in viaggio', () => {
    it.each([
        ['riuscita', 200, { id: 'p-oggi', alunno_id: BIMBO, data: OGGI, stato: 'presente', orario_entrata: `${OGGI}T07:30:00.000Z`, orario_uscita: null }],
        ['fallita', 500, { error: 'no' }],
    ])('risposta %s: la riga di ieri resta com’era', async (_, status, body) => {
        await toccaPresenteEVaiAIeri()
        await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
        await act(async () => { rispondi({ status: status as number, body }); await new Promise((r) => setTimeout(r, 30)) })
        await waitFor(() => expect(premuto('assente')).toBe('true'))
        expect(premuto('presente')).toBe('false')
    })
})
