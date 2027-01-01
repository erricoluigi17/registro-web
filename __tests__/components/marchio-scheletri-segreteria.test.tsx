import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen } from '@testing-library/react'

/**
 * Gli altri elenchi della segreteria: mentre si leggono mostrano tre scheletri, che
 * spariscono anche quando la lettura fallisce o non trova niente.
 *
 * Dove la pagina fa due letture in fila (prima le sezioni, poi l'elenco), la prima
 * riesce sempre e l'esito sotto prova è quello della seconda: è quella che riempie
 * il riquadro con lo scheletro.
 */
const SEDE = 'aaaaaaaa-0000-4000-8000-00000000000a'
const SEZ = '11111111-0000-4000-8000-000000000001'

const h = vi.hoisted(() => ({
  parametri: new URLSearchParams(),
  sediInLettura: false,
}))

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }))
const sedi = [{ id: 'aaaaaaaa-0000-4000-8000-00000000000a', nome: 'Kidville Alfa' }]
const azioni = { toggle: vi.fn(), soloSede: vi.fn(), tutte: vi.fn(), ricarica: vi.fn() }
const contesti = [false, true].map((loading) => ({
  sedi,
  selezionate: [],
  effettive: [sedi[0].id],
  sedeCorrente: sedi[0].id,
  reFetchKey: sedi[0].id,
  epocaSede: 0,
  errore: false,
  loading,
  ...azioni,
}))
vi.mock('@/lib/context/sede-context', () => ({
  useSediAttive: () => contesti[h.sediInLettura ? 1 : 0],
  SedeNotice: () => null,
  SedeSelect: () => null,
  SedeRequired: () => null,
}))
const identita = { userId: 'u-1', ruolo: 'admin', role: 'admin', ready: true, withUser: (x: string) => x }
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => identita,
  useRuoloCockpit: () => 'admin',
}))
vi.mock('@/lib/auth/use-session-identity', () => ({ useSessionIdentity: () => identita }))
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }
const rotta = { id: '11111111-0000-4000-8000-000000000001' }
vi.mock('next/navigation', () => ({
  useSearchParams: () => h.parametri,
  useRouter: () => router,
  usePathname: () => '/admin',
  useParams: () => rotta,
}))

import AvvisiPage from '@/app/(dashboard)/admin/avvisi/page'
import CompitiPage from '@/app/(dashboard)/admin/compiti/page'
import ArmadiettoPage from '@/app/(dashboard)/admin/armadietto/page'
import MerchandisePage from '@/app/(dashboard)/admin/merchandise/page'
import ProtocolliPage from '@/app/(dashboard)/admin/protocolli/page'
import StudentsPage from '@/app/(dashboard)/admin/students/page'
import SezionePage from '@/app/(dashboard)/admin/students/sezioni/[id]/page'
import ModulisticaPage from '@/app/(dashboard)/admin/modulistica/page'
import DiaryPage from '@/app/(dashboard)/admin/diary/page'
import { SectionsView } from '@/components/features/admin/SectionsView'
import { CodiciFiscaliDaVerificare } from '@/components/features/admin/CodiciFiscaliDaVerificare'
import { AlunniInArrivoView } from '@/components/features/admin/AlunniInArrivoView'
import { AlunniArchiviatiView } from '@/components/features/admin/AlunniArchiviatiView'
import { SegnalazioniPanel } from '@/components/features/admin/moderazione/SegnalazioniPanel'
import { RankingTable } from '@/components/features/admin/forms/rankings/RankingTable'
import { SubmissionsTable } from '@/components/features/admin/forms/submissions/SubmissionsTable'

type Esito = 'attesa' | 'errore' | 'vuoto'

const ok = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200 })
const mai = () => new Promise<Response>(() => {})
const esitoDi = (esito: Esito, vuoto: unknown) =>
  esito === 'attesa'
    ? mai()
    : Promise.resolve(
        esito === 'errore' ? new Response(JSON.stringify({ error: 'guasto finto' }), { status: 500 }) : ok(vuoto),
      )

const SCOPED = {
  success: true,
  data: [{ scuolaId: SEDE, scuolaNome: 'Alfa', sezioni: [{ id: SEZ, name: 'Girasoli', school_type: 'infanzia' }] }],
}

interface Caso {
  nome: string
  monta: () => React.ReactElement
  risposta: (url: string, esito: Esito) => Promise<Response>
  parametri?: string
  sediInLettura?: boolean
}

const semplice = (vuoto: unknown) => (_url: string, esito: Esito) => esitoDi(esito, vuoto)
const dopoLeSezioni = (vuoto: unknown) => (url: string, esito: Esito) =>
  url.includes('/api/admin/sections/scoped') ? Promise.resolve(ok(SCOPED)) : esitoDi(esito, vuoto)

const CASI: Caso[] = [
  { nome: 'avvisi', monta: () => <AvvisiPage />, risposta: semplice([]) },
  {
    nome: 'compiti',
    monta: () => <CompitiPage />,
    risposta: (url, esito) => (url.includes('/api/tasks/meta') ? Promise.resolve(ok({ staff: [] })) : esitoDi(esito, [])),
  },
  { nome: 'armadietto, giornata', monta: () => <ArmadiettoPage />, risposta: dopoLeSezioni([]) },
  { nome: 'merchandise', monta: () => <MerchandisePage />, risposta: semplice([]) },
  { nome: 'protocolli', monta: () => <ProtocolliPage />, risposta: semplice([]) },
  { nome: 'anagrafica alunni', monta: () => <StudentsPage />, risposta: semplice([]) },
  { nome: 'dettaglio di sezione', monta: () => <SezionePage />, risposta: semplice({ success: true, data: [] }) },
  { nome: 'modulistica', monta: () => <ModulisticaPage />, risposta: semplice([]), parametri: 'tab=moduli-genitori' },
  { nome: 'diario', monta: () => <DiaryPage />, risposta: dopoLeSezioni([]) },
  { nome: 'sezioni', monta: () => <SectionsView />, risposta: semplice({ success: true, data: [] }) },
  { nome: 'segnalazioni', monta: () => <SegnalazioniPanel userId="u-1" />, risposta: semplice({ success: true, data: [] }) },
  { nome: 'graduatorie', monta: () => <RankingTable />, risposta: semplice([]) },
  { nome: 'compilazioni', monta: () => <SubmissionsTable />, risposta: semplice([]) },
]

const attese = (c: HTMLElement) => c.querySelectorAll('[data-attesa]')

function prepara(caso: Caso, esito: Esito) {
  h.parametri = new URLSearchParams(caso.parametri ?? '')
  h.sediInLettura = caso.sediInLettura ?? false
  const f = vi.fn((input: unknown) => caso.risposta(String(input), esito))
  vi.stubGlobal('fetch', f)
  vi.stubGlobal('alert', vi.fn())
  return f
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each(CASI)('$nome', (caso) => {
  it('durante la lettura mostra tre scheletri', async () => {
    prepara(caso, 'attesa')
    const { container } = render(caso.monta())
    await waitFor(() => expect(attese(container)).toHaveLength(3))
  })

  it.each(['errore', 'vuoto'] as const)('dopo una lettura con esito «%s» non ne resta nessuno', async (esito) => {
    const inVolo = prepara(caso, 'attesa')
    const { container, unmount } = render(caso.monta())
    await waitFor(() => expect(attese(container)).toHaveLength(3))
    expect(inVolo).toHaveBeenCalled()
    unmount()

    prepara(caso, esito)
    const dopo = render(caso.monta())
    await waitFor(() => expect(attese(dopo.container)).toHaveLength(0))
  })
})

describe('modulistica, mentre si leggono le sedi', () => {
  it('mostra tre scheletri', () => {
    const caso: Caso = { nome: '', monta: () => <ModulisticaPage />, risposta: semplice([]), parametri: 'tab=moduli-genitori', sediInLettura: true }
    prepara(caso, 'attesa')
    const { container } = render(caso.monta())
    expect(attese(container)).toHaveLength(3)
  })
})

describe('armadietto, scheda mensile', () => {
  const caso: Caso = {
    nome: '',
    monta: () => <ArmadiettoPage />,
    risposta: (url, esito) => {
      if (url.includes('/api/admin/sections/scoped')) return Promise.resolve(ok(SCOPED))
      return url.includes('mode=stock') ? Promise.resolve(ok([])) : esitoDi(esito, [])
    },
  }

  it.each(['attesa', 'errore', 'vuoto'] as const)('con esito «%s»', async (esito) => {
    prepara(caso, esito)
    const { container } = render(caso.monta())
    await waitFor(() => expect(attese(container)).toHaveLength(0))
    fireEvent.click(screen.getByText('Mensile'))
    await waitFor(() => expect(attese(container)).toHaveLength(esito === 'attesa' ? 3 : 0))
  })
})

const alunni = (fase: 'caricamento' | 'pronto' | 'errore') => ({
  fase, righe: [], totale: 0, ricaricando: false, riletturaFallita: false, errore: null, ricarica: vi.fn(),
})

const VISTE: Array<[string, (fase: 'caricamento' | 'pronto' | 'errore') => React.ReactElement]> = [
  ['codici fiscali da verificare', (fase) => (
    <CodiciFiscaliDaVerificare userId="u-1" esito={{ fase, righe: [], totale: 0, troncato: false, ricaricando: false } as never} />
  )],
  ['alunni in arrivo', (fase) => <AlunniInArrivoView userId="u-1" esito={alunni(fase)} />],
  ['alunni archiviati', (fase) => <AlunniArchiviatiView userId="u-1" ruolo="admin" faseSezioni="pronto" esito={alunni(fase)} />],
]

describe.each(VISTE)('%s', (_nome, monta) => {
  it('durante la lettura mostra tre scheletri', () => {
    const { container } = render(monta('caricamento'))
    expect(attese(container)).toHaveLength(3)
  })

  it.each(['errore', 'pronto'] as const)('in fase «%s» non ne ha nessuno', (fase) => {
    vi.stubGlobal('fetch', vi.fn(mai))
    const { container } = render(monta(fase))
    expect(attese(container)).toHaveLength(0)
  })
})
