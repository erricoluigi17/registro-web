import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import itAltro from '../../../messages/it/adminAltro.json'
import itAlunni from '../../../messages/it/adminStudents.json'
import itPassword from '../../../messages/it/password.json'

/**
 * «FATTO» SOLO DOPO LA RISPOSTA RIUSCITA DEL SERVER.
 *
 * Per ognuna delle cinque conferme due casi: con il server che dice di sì compare la scritta, con un
 * 500 no. Il caso del 500 aspetta prima un segno che il rifiuto è arrivato (frase, avviso o log):
 * un'assenza da sola sarebbe vera anche a richiesta ancora in volo.
 */

const h = vi.hoisted(() => ({
  logClient: vi.fn(),
  // Stabili: un oggetto nuovo a ogni disegno farebbe ripartire gli effetti delle pagine.
  router: { push: () => {}, replace: () => {}, refresh: () => {} },
  params: new URLSearchParams(),
}))
vi.mock('@/lib/logging/client', async (orig) => ({ ...(await orig<object>()), logClient: h.logClient }))
vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  usePathname: () => '/parent/attendance',
  useSearchParams: () => h.params,
}))
vi.mock('@/lib/auth/use-parent-identity', () => ({
  useParentIdentity: () => ({ parentId: 'p-1', studentId: 's-1', figliIds: ['s-1'], ready: true }),
}))
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: 'u-1', role: 'admin', ready: true }),
}))
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'u-1', ruolo: 'admin', withUser: (u: string) => u }),
}))
vi.mock('@/lib/auth/logout', () => ({ doLogout: vi.fn() }))

// I due moduli dell'anagrafica hanno i loro test: qui interessa che cosa succede DOPO il salvataggio.
vi.mock('@/components/features/admin/ScrollableStudentForm', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  return {
    ScrollableStudentForm: forwardRef(function Alunno(_p: object, ref: React.Ref<unknown>) {
      useImperativeHandle(ref, () => ({ validate: () => ({ ok: true, data: { nome: 'Prova', cognome: 'Finta' } }), reset() {} }))
      return null
    }),
  }
})
vi.mock('@/components/features/admin/ScrollableAdultForm', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  return {
    ScrollableAdultForm: forwardRef(function Adulto(_p: object, ref: React.Ref<unknown>) {
      useImperativeHandle(ref, () => ({ isEmpty: () => true, validate: () => ({ ok: true, data: {} }), reset() {} }))
      return null
    }),
  }
})

import { CambiaPasswordCard } from '@/components/features/account/CambiaPasswordCard'
import { WizardContainer } from '@/components/features/parent/forms/WizardContainer'
import { FamilyRegistryManager } from '@/components/features/admin/FamilyRegistryManager'
import ProtocolliPage from '@/app/(dashboard)/admin/protocolli/page'
import ParentAttendancePage from '@/app/(dashboard)/parent/attendance/page'

const fetchMock = vi.fn()
const alertFinto = vi.fn()
const risposta = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
const fatto = () => document.querySelector('[data-scritta="fatto"]')
const compare = () => waitFor(() => expect(fatto()).toBeInTheDocument())

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('alert', alertFinto)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('password cambiata', () => {
  function invia(status: number) {
    fetchMock.mockResolvedValue(risposta(status, status < 400 ? { ok: true, sessioniTerminate: true } : {}))
    render(<CambiaPasswordCard origine="self-service" />)
    fireEvent.change(screen.getByLabelText(itPassword.labelAttuale), { target: { value: 'Adcf-hjk2-3n4p-5rt6' } })
    fireEvent.change(screen.getByLabelText(itPassword.labelNuova), { target: { value: 'nonnarosa42' } })
    fireEvent.change(screen.getByLabelText(itPassword.labelConferma), { target: { value: 'nonnarosa42' } })
    fireEvent.click(document.querySelector('button[type="submit"]')!)
  }

  it('200: la scritta, dentro il riquadro di stato, col titolo di sempre', async () => {
    invia(200)
    await compare()
    expect(screen.getByRole('status')).toContainElement(fatto() as HTMLElement)
    expect(screen.getByRole('status')).toHaveTextContent(itPassword.successoTitolo)
  })

  it('500: nessuna scritta', async () => {
    invia(500)
    await screen.findByRole('alert')
    expect(fatto()).toBeNull()
  })
})

describe('modulo inviato', () => {
  function invia(status: number) {
    fetchMock.mockResolvedValue(risposta(status, {}))
    render(
      <WizardContainer
        modelId="mod-1"
        title="Modulo di prova"
        description={null}
        schema={{ version: '1', pages: [{ id: 'p1', title: 'Pagina Uno', fields: [{ id: 'note', type: 'textarea', label: 'Note' }] }] }}
        requiresSignature={false}
        userId={null}
        parentEmail={null}
        publicToken="tok"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /invia/i }))
  }

  it('200: la scritta', async () => {
    invia(200)
    await compare()
  })

  it('500: nessuna scritta', async () => {
    invia(500)
    await waitFor(() => expect(alertFinto).toHaveBeenCalled())
    expect(fatto()).toBeNull()
  })
})

describe('anagrafica salvata', () => {
  function salva(status: number, body: unknown) {
    fetchMock.mockResolvedValue(risposta(status, body))
    render(<FamilyRegistryManager />)
    fireEvent.click(screen.getByRole('button', { name: itAlunni.familySalvaAnagrafica }))
  }

  it('200: la scritta', async () => {
    salva(200, { parents: [] })
    await compare()
  })

  it('500: nessuna scritta', async () => {
    salva(500, { error: 'Guasto di prova' })
    await screen.findByText('Guasto di prova')
    expect(fatto()).toBeNull()
  })

  it('alunno salvato ma un genitore no: non è «Fatto», resta l’icona di oggi', async () => {
    salva(200, { parents: [{ label: 'Madre', ok: false, error: 'non collegata' }] })
    await screen.findByText(itAlunni.familyAnagraficaSalvata)
    expect(fatto()).toBeNull()
    expect(document.querySelector('.lucide-circle-check')).toBeInTheDocument()
  })
})

describe('documento generato', () => {
  async function genera(status: number) {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url)
      if (u.includes('genera-documento')) {
        return Promise.resolve(risposta(status, status < 400
          ? { data: { numeroFormattato: '1/2027', downloadTimbrato: null } }
          : { error: 'Generazione di prova fallita' }))
      }
      if (u.includes('/api/admin/students')) return Promise.resolve(risposta(200, [{ id: 'alu-1', nome: 'Prova', cognome: 'Finta' }]))
      return Promise.resolve(risposta(200, { success: true, data: [] }))
    })
    render(<ProtocolliPage />)
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itAltro.protBtnGenera, 'i') }))
    fireEvent.click(await screen.findByText('Finta Prova'))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(itAltro.protGeneraProtocolla, 'i') }))
  }

  it('200: la scritta', async () => {
    await genera(200)
    await compare()
  })

  it('500: nessuna scritta', async () => {
    await genera(500)
    await screen.findByText('Generazione di prova fallita')
    expect(fatto()).toBeNull()
  })
})

describe('assenza comunicata', () => {
  async function comunica(status: number) {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve((init?.method ?? 'GET') === 'GET'
        ? risposta(200, { success: true, data: { comunicate: [], comunicateLette: true } })
        : risposta(status, { success: status < 400, data: {} })),
    )
    render(<ParentAttendancePage />)
    const giorno = await screen.findByLabelText(/giorno/i)
    h.logClient.mockClear()
    fireEvent.submit(giorno.closest('form')!)
  }

  it('200: la scritta', async () => {
    await comunica(200)
    await compare()
  })

  it('500: nessuna scritta', async () => {
    await comunica(500)
    await waitFor(() => expect(h.logClient).toHaveBeenCalled())
    expect(fatto()).toBeNull()
  })
})
