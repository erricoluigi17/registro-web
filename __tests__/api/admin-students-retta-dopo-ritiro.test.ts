// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { DBFinto, Scrittura } from '../fixtures/finto-supabase'

/**
 * Le tre porte dell'interruttore «continua a pagare la retta»: la sua route, il ritiro che la chiede insieme, il rientro che la spegne.
 * Le regole (anno, esente, a carico) sono provate contro il SQL vero in `__tests__/db/retta-dopo-ritiro-modulo.test.ts`: qui stanno
 * i ruoli, la sede e cosa risponde ogni porta.
 */
const SEDE_A = '11111111-1111-4111-8111-111111111111'
const SEDE_B = '22222222-2222-4222-8222-222222222222'
const ALU_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const ALU_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const SEC_A = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'

const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>, tabelle: [] as string[], scritture: [] as unknown[], errori: {} as Record<string, unknown>,
  ruolo: 'segreteria', cambia: vi.fn(), leggi: vi.fn(), accesa: vi.fn(), rientro: vi.fn(),
}))
vi.mock('@/lib/auth/require-staff', () => ({
  requireStaff: async (_r: unknown, ammessi: string[] = ['admin', 'coordinator', 'segreteria']) =>
    ammessi.includes(h.ruolo)
      ? { user: { id: 'u-1', role: h.ruolo, scuola_id: SEDE_A } }
      : { response: NextResponse.json({ error: 'negato' }, { status: 403 }) },
}))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase } = await import('../fixtures/finto-supabase')
  return { createAdminClient: async () => creaFintoSupabase(h.db, h.tabelle, { scritture: h.scritture as Scrittura[], errori: h.errori as never }) }
})
vi.mock('@/lib/anno/retta-dopo-ritiro', async (vera) => ({
  ...(await vera<typeof import('@/lib/anno/retta-dopo-ritiro')>()),
  cambiaRettaDopoRitiro: h.cambia, leggiRettaDopoRitiro: h.leggi, rettaDopoRitiroAccesa: h.accesa, registraSpegnimentoDaRientro: h.rientro,
}))
// Il rientro legge anno e finestra: qui si resta fuori dalla finestra, come nel test storico di `riattiva`.
vi.mock('@/lib/anno/iscrizione-anno', async (vera) => ({
  ...(await vera<typeof import('@/lib/anno/iscrizione-anno')>()),
  frequenzeDellaFinestra: async () => ({ ok: true, nellaFinestra: false }),
  archiviatoDalPassaggio: async () => ({ ok: true, si: false }),
  classeRicordataDelloStessoAnno: async () => ({ ok: true, stesso: true }),
}))
vi.mock('@/lib/anno/frequenze', async (vera) => ({ ...(await vera<typeof import('@/lib/anno/frequenze')>()), annoAttivoDiSede: async () => null }))

import { GET, POST } from '@/app/api/admin/students/retta-dopo-ritiro/route'
import { POST as ARCHIVIA } from '@/app/api/admin/students/archivia/route'
import { POST as RIATTIVA } from '@/app/api/admin/students/riattiva/route'

const post = (dove: string, body: unknown) => new NextRequest(`http://localhost/api/admin/students/${dove}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const get = (id: string) => new NextRequest(`http://localhost/api/admin/students/retta-dopo-ritiro?alunno_id=${id}`)
const alunno = (id: string, scuola: string, altro: Record<string, unknown> = {}) => ({
  id, scuola_id: scuola, section_id: SEC_A, classe_sezione: '2 ANNI', gruppo_mensa_id: null, stato: 'iscritto', anonimizzato_il: null,
  archiviato_il: null, archiviato_da: null, archiviato_motivo: null, archiviato_section_id: null, archiviato_classe_sezione: null, spazio_liberato_il: null, ...altro,
})
const STATO = { disponibile: true, ritirato: true, attivo: true }

beforeEach(() => {
  vi.clearAllMocks()
  h.ruolo = 'segreteria'; h.tabelle = []; h.scritture = []; h.errori = {}
  h.db = {
    utenti_scuole: [], utenti_sezioni: [], audit_scritture_docente: [], sections: [{ id: SEC_A, scuola_id: SEDE_A, name: '2 ANNI' }],
    alunni: [alunno(ALU_A, SEDE_A), alunno(ALU_B, SEDE_B)],
  } as DBFinto
  h.cambia.mockResolvedValue({ ok: true, cambiato: true, stato: STATO })
  h.leggi.mockResolvedValue(STATO)
  h.accesa.mockResolvedValue(null)
})
const scrittureAlunni = () => (h.scritture as Scrittura[]).filter((s) => s.tabella === 'alunni')

describe('la route dell’interruttore', () => {
  it.each([['admin', 200], ['segreteria', 200], ['coordinator', 403], ['educator', 403]])('POST da %s → %i', async (ruolo, stato) => {
    h.ruolo = ruolo
    const res = await POST(post('retta-dopo-ritiro', { alunno_id: ALU_A, attivo: true }))
    expect(res.status).toBe(stato)
    expect(h.cambia).toHaveBeenCalledTimes(stato === 200 ? 1 : 0)
  })
  it('la sede la dice la scheda, l’autore la sessione', async () => {
    await POST(post('retta-dopo-ritiro', { alunno_id: ALU_A, attivo: false }))
    expect(h.cambia).toHaveBeenCalledWith(expect.anything(), { alunnoId: ALU_A, scuolaId: SEDE_A, attivo: false, attore: expect.objectContaining({ id: 'u-1' }) })
  })
  it('l’alunno di un’altra sede è rifiutato, in lettura e in scrittura', async () => {
    expect((await POST(post('retta-dopo-ritiro', { alunno_id: ALU_B, attivo: true }))).status).toBe(403)
    expect((await GET(get(ALU_B))).status).toBe(403)
    expect(h.cambia).not.toHaveBeenCalled()
    expect(h.leggi).not.toHaveBeenCalled()
  })
  it('un corpo sbagliato è un 400', async () => {
    expect((await POST(post('retta-dopo-ritiro', { alunno_id: ALU_A, attivo: 'si' }))).status).toBe(400)
  })
  it.each([['RETTA_DOPO_RITIRO_ANNO_CHIUSO', 409], ['RETTA_DOPO_RITIRO_NON_DISPONIBILE', 503], ['RETTA_DOPO_RITIRO_NON_SALVATA', 500]])('%s → %i col suo codice', async (codice, stato) => {
    h.cambia.mockResolvedValue({ ok: false, codice })
    const res = await POST(post('retta-dopo-ritiro', { alunno_id: ALU_A, attivo: true }))
    expect(res.status).toBe(stato)
    expect((await res.json()).codice).toBe(codice)
  })
  it('GET: la coordinatrice vede com’è ma sa che non può cambiarlo; una lettura caduta è un 500, non «spento»', async () => {
    h.ruolo = 'coordinator'
    expect(await (await GET(get(ALU_A))).json()).toEqual({ stato: STATO, puo_cambiare: false })
    h.ruolo = 'admin'
    expect((await (await GET(get(ALU_A))).json()).puo_cambiare).toBe(true)
    h.leggi.mockResolvedValue(null)
    const res = await GET(get(ALU_A))
    expect(res.status).toBe(500)
    expect((await res.json()).codice).toBe('RETTA_DOPO_RITIRO_NON_LETTA')
  })
})

describe('insieme al ritiro', () => {
  it('senza la scelta (o con la scelta spenta) non si accende niente e la risposta è quella di sempre', async () => {
    for (const extra of [{}, { continua_a_pagare: false }]) {
      h.db.alunni = [alunno(ALU_A, SEDE_A)]
      const res = await ARCHIVIA(post('archivia', { alunno_id: ALU_A, ...extra }))
      expect(res.status).toBe(200)
      expect(await res.json()).not.toHaveProperty('retta_dopo_ritiro')
    }
    expect(h.cambia).not.toHaveBeenCalled()
  })
  it('con la scelta si ritira e poi si accende', async () => {
    const res = await ARCHIVIA(post('archivia', { alunno_id: ALU_A, continua_a_pagare: true }))
    expect(await res.json()).toMatchObject({ success: true, retta_dopo_ritiro: { attivo: true } })
    expect(h.db.alunni[0].stato).toBe('ritirato')
    expect(h.cambia).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ alunnoId: ALU_A, scuolaId: SEDE_A, attivo: true }))
  })
  it('la coordinatrice può ritirare, ma se accende la retta è un 403 PRIMA di scrivere', async () => {
    h.ruolo = 'coordinator'
    expect((await ARCHIVIA(post('archivia', { alunno_id: ALU_A, continua_a_pagare: true }))).status).toBe(403)
    expect(scrittureAlunni()).toHaveLength(0)
    expect(h.db.alunni[0].stato).toBe('iscritto')
    expect((await ARCHIVIA(post('archivia', { alunno_id: ALU_A }))).status).toBe(200)
  })
  it('se il ritiro riesce e l’interruttore no, la risposta lo dice col codice', async () => {
    h.cambia.mockResolvedValue({ ok: false, codice: 'RETTA_DOPO_RITIRO_NON_SALVATA' })
    const res = await ARCHIVIA(post('archivia', { alunno_id: ALU_A, continua_a_pagare: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, retta_dopo_ritiro: { attivo: false, codice: 'RETTA_DOPO_RITIRO_NON_SALVATA', error: expect.any(String) } })
  })
})

describe('il rientro fra gli iscritti', () => {
  const archiviato = () => alunno(ALU_A, SEDE_A, {
    stato: 'ritirato', section_id: null, classe_sezione: null, archiviato_il: '2026-11-10T09:00:00.000Z', archiviato_da: 'u-9', archiviato_section_id: SEC_A, archiviato_classe_sezione: '2 ANNI',
  })
  it('se l’interruttore era acceso si registra chi l’ha spento; se era spento no', async () => {
    h.db.alunni = [archiviato()]
    h.accesa.mockResolvedValue({ id: 'f-1', scuola_id: SEDE_A })
    expect((await RIATTIVA(post('riattiva', { alunno_id: ALU_A }))).status).toBe(200)
    expect(h.rientro).toHaveBeenCalledWith(expect.anything(), { alunnoId: ALU_A, frequenza: { id: 'f-1', scuola_id: SEDE_A }, attore: expect.objectContaining({ id: 'u-1' }) })
    h.rientro.mockClear()
    h.accesa.mockResolvedValue(null)
    h.db.alunni = [archiviato()]
    expect((await RIATTIVA(post('riattiva', { alunno_id: ALU_A }))).status).toBe(200)
    expect(h.rientro).not.toHaveBeenCalled()
  })
})
