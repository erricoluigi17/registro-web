import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'

import itAvvisi from '../../messages/it/avvisi.json'
import { AvvisoDetailsContent } from '@/components/features/avvisi/AvvisoDetailsContent'
import type { Avviso } from '@/components/features/avvisi/AvvisoCard'
import { ChatMessageArea } from '@/components/features/chat/ChatMessageArea'
import { useConversazioneChat } from '@/components/features/chat/useConversazioneChat'
import { SchedeVotazione } from '@/components/features/votazioni/genitore/SchedeVotazione'
import { StatoElenco, testiStatoElenco } from '@/components/ui/StatoElenco'

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Errore' }))
vi.mock('@/components/features/chat/useChatRealtime', () => ({ useChatRealtime: () => {} }))
vi.mock('@/components/features/chat/useUnreadNotifications', () => ({ useUnreadNotifications: () => {} }))
vi.mock('@/lib/push/native-register', () => ({ isNativeApp: () => false }))

/**
 * Gli scheletri al posto delle rotelline: ci sono finché la lettura è in volo e spariscono quando
 * fallisce o torna vuota. Uno scheletro che resta su un errore è il difetto che si misura qui.
 */

const scheletri = () => document.querySelectorAll('[data-attesa]').length

const risposta = (status: number, corpo: unknown) =>
  ({ ok: status < 400, status, json: async () => corpo }) as unknown as Response

const maiRisolta = () => new Promise<Response>(() => {})

async function scorri() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('StatoElenco', () => {
  const testi = testiStatoElenco((chiave: string) => chiave)

  it('durante il caricamento: tre scheletri dentro role="status", con il testo di sempre', () => {
    render(<StatoElenco stato="caricamento" testi={testi} />)
    expect(screen.getByRole('status')).toHaveTextContent('caricamentoInCorso')
    expect(screen.getByRole('status').querySelectorAll('[data-attesa]')).toHaveLength(3)
  })

  it.each(['errore', 'vuoto'] as const)('nello stato %s nessuno scheletro', (stato) => {
    render(<StatoElenco stato={stato} testi={testi} />)
    expect(scheletri()).toBe(0)
  })
})

describe('schede delle votazioni', () => {
  const monta = () => render(<SchedeVotazione parentId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" />)

  it('durante il caricamento: tre scheletri', () => {
    vi.stubGlobal('fetch', vi.fn(maiRisolta))
    monta()
    expect(scheletri()).toBe(3)
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('con risposta 500 nessuno scheletro', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(500, { error: 'no' })))
    monta()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(scheletri()).toBe(0)
  })

  it('con elenco vuoto nessuno scheletro', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(200, { disponibile: true, schede: [] })))
    monta()
    expect(await screen.findByRole('heading')).toBeInTheDocument()
    expect(scheletri()).toBe(0)
  })
})

describe('riepilogo di un avviso', () => {
  const AVVISO = {
    id: 'av-1',
    author_id: 'u-1',
    titolo: 'TEST Uscita',
    contenuto: 'TEST corpo.',
    tipo: 'adesione',
    target_scope: 'classe',
    target_classes: ['TEST 1A'],
    scadenza: null,
    attachment_url: null,
    created_at: '2026-09-17T08:00:00Z',
    stats: { letti: 0, adesioni_si: 0, adesioni_no: 0 },
  } as unknown as Avviso

  const monta = () =>
    render(<AvvisoDetailsContent avviso={AVVISO} availableClasses={['TEST 1A']} userId="u-1" layout="page" />)

  it('durante il caricamento: tre scheletri e il testo', () => {
    vi.stubGlobal('fetch', vi.fn(maiRisolta))
    monta()
    expect(scheletri()).toBe(3)
    expect(screen.getByText(itAvvisi.analisiInCorso)).toBeInTheDocument()
  })

  it.each([
    ['con risposta 500', 500],
    ['con elenco vuoto', 200],
  ])('%s nessuno scheletro', async (_nome, status) => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(status, [])))
    monta()
    expect(await screen.findByText(itAvvisi.filtri)).toBeInTheDocument()
    expect(scheletri()).toBe(0)
  })
})

describe('messaggi della chat', () => {
  const IO = 'gen-1'
  const THREAD = {
    id: 'th-a', teacher_id: 'doc-1', parent_id: IO, student_id: 'alu-1',
    other_user: { first_name: 'A', last_name: 'A', role: 'teacher' },
    student: { nome: 'N', cognome: 'C', classe_sezione: 'S' },
    last_message: null, last_message_at: '2026-09-14T07:00:00.000Z', unread_count: 0, sospensione: null,
  }

  // Il filo vero: è l'hook a spegnere il caricamento, anche quando la lettura fallisce.
  let apri: () => void = () => {}
  function Conversazione() {
    const chat = useConversazioneChat({ userId: IO, ready: true, rotta: '/parent/chat' })
    apri = () => chat.apri(THREAD as never)
    return (
      <ChatMessageArea
        messages={chat.messaggi}
        currentUserId={IO}
        otherUserName="TEST"
        loading={chat.caricamentoMessaggi}
        azioniFoto="genitore"
      />
    )
  }

  async function montaAperta(messaggi: () => Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const percorso = String(url).split('?')[0]
      if (percorso === '/api/chat/messages') return messaggi()
      if (percorso === '/api/chat/threads') return Promise.resolve(risposta(200, [THREAD]))
      return Promise.resolve(risposta(200, {}))
    }))
    render(<Conversazione />)
    await scorri()
    await act(async () => apri())
    await scorri()
  }

  it('durante il caricamento: tre scheletri', async () => {
    await montaAperta(maiRisolta)
    expect(scheletri()).toBe(3)
  })

  it.each([
    ['con risposta 500', 500, { error: 'no' }],
    ['con conversazione vuota', 200, { messages: [], total: 0 }],
  ])('%s nessuno scheletro', async (_nome, status, corpo) => {
    const messaggi = vi.fn(async () => risposta(status, corpo))
    await montaAperta(messaggi)
    expect(messaggi).toHaveBeenCalled()
    expect(scheletri()).toBe(0)
  })
})
