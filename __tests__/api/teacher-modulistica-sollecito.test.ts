import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { DBFinto, OpzioniFinto } from '../fixtures/finto-supabase'

// Il sollecito del semaforo consensi: dice «inviato» solo se la notifica è davvero in coda.

const SEDE_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const SEDE_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const SEZ_A = '5a5a5a5a-1111-4111-8111-aaaaaaaaaaaa'
const SEZ_A2 = '5a5a5a5a-2222-4222-8222-aaaaaaaaaaaa'
const SEZ_B = '5b5b5b5b-1111-4111-8111-bbbbbbbbbbbb'
const ALU = 'a1a1a1a1-1111-4111-8111-aaaaaaaaaaaa'
const FRATELLO = 'a3a3a3a3-1111-4111-8111-aaaaaaaaaaaa'
const ALU_B = 'b2b2b2b2-2222-4222-8222-bbbbbbbbbbbb'
const MODULO = 'f1f1f1f1-1111-4111-8111-ffffffffffff'
const MODULO_B = 'f2f2f2f2-2222-4222-8222-ffffffffffff'
const MODULO_ALTRA_CLASSE = 'f3f3f3f3-3333-4333-8333-ffffffffffff'
const MAMMA = 'c1c1c1c1-1111-4111-8111-cccccccccccc'
const PAPA = 'c2c2c2c2-2222-4222-8222-cccccccccccc'

const h = vi.hoisted(() => ({
  requireDocente: vi.fn(),
  logEvento: vi.fn(),
  db: {} as Record<string, Record<string, unknown>[]>,
  tabelle: [] as string[],
  opzioni: {} as Record<string, unknown>,
}))

vi.mock('@/lib/auth/require-staff', () => ({ requireDocente: h.requireDocente }))
vi.mock('@/lib/logging/logger', async (originale) => ({
  ...(await originale<typeof import('@/lib/logging/logger')>()),
  logEvento: h.logEvento,
}))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase } = await import('../fixtures/finto-supabase')
  return { createAdminClient: async () => creaFintoSupabase(h.db, h.tabelle, h.opzioni as OpzioniFinto) }
})

import { POST } from '@/app/api/teacher/modulistica/sollecito/route'
import { invalidateNotificheConfigCache } from '@/lib/notifiche/config'
import { campiDaCompilare } from '@/components/features/parent/filtri-modulistica'
import { valoriIniziali } from '@/lib/ui/filtri/motore'

const chiama = async (corpo: unknown) => {
  const res = await POST(
    new NextRequest('http://localhost/api/teacher/modulistica/sollecito', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    }),
  )
  return { stato: res.status, corpo: (await res.json()) as { esito?: string; error?: string } }
}
const sollecita = (student_id = ALU, form_id = MODULO) => chiama({ form_id, student_id })

const alunno = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nome: 'Alfa', cognome: 'Prova', section_id: SEZ_A, classe_sezione: '2 ANNI', scuola_id: SEDE_A, stato: 'iscritto', ...extra,
})
const modulo = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: 'Gita', scuola_id: SEDE_A, target_section_ids: [SEZ_A], target_classes: ['2 ANNI'], expiration_date: null, ...extra,
})

const dbBase = (): DBFinto => ({
  sections: [
    { id: SEZ_A, scuola_id: SEDE_A, name: '2 ANNI' },
    { id: SEZ_A2, scuola_id: SEDE_A, name: '5 ANNI' },
    { id: SEZ_B, scuola_id: SEDE_B, name: '2 ANNI' },
  ],
  utenti_sezioni: [],
  utenti_scuole: [],
  admin_settings: [],
  alunni: [alunno(ALU), alunno(FRATELLO, { nome: 'Gamma' }), alunno(ALU_B, { scuola_id: SEDE_B, section_id: SEZ_B })],
  forms_templates: [
    modulo(MODULO),
    modulo(MODULO_B, { scuola_id: SEDE_B, target_section_ids: [SEZ_B] }),
    modulo(MODULO_ALTRA_CLASSE, { target_section_ids: [SEZ_A2], target_classes: ['5 ANNI'] }),
  ],
  forms_submissions: [],
  legame_genitori_alunni: [
    { alunno_id: ALU, genitore_id: MAMMA },
    { alunno_id: ALU, genitore_id: PAPA },
    { alunno_id: FRATELLO, genitore_id: MAMMA },
  ],
  student_parents: [],
  parents: [],
  notifiche: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-11T10:00:00Z'))
  invalidateNotificheConfigCache()
  h.db = dbBase()
  h.tabelle = []
  h.opzioni = {}
  h.requireDocente.mockResolvedValue({ user: { id: 'seg1', role: 'segreteria', scuola_id: SEDE_A } })
})
afterEach(() => vi.useRealTimers())

describe('POST /api/teacher/modulistica/sollecito — invio', () => {
  it('accoda una notifica per ciascun genitore, e lo registra', async () => {
    expect(await sollecita()).toEqual({ stato: 200, corpo: { esito: 'inviato' } })
    expect(h.db.notifiche).toHaveLength(2)
    expect(h.db.notifiche.map((n) => n.utente_id).sort()).toEqual([MAMMA, PAPA].sort())
    expect(h.db.notifiche[0]).toMatchObject({
      tipo: 'modulo_sollecito',
      titolo: 'Modulo da firmare',
      corpo: 'Il modulo «Gita» per Alfa è ancora da firmare.',
      link: '/parent/modulistica?tab=compilare&stato=pending,expired',
      entita_id: MODULO,
      invio_programmato_il: '2027-01-11T10:00:00.000Z',
    })
    const log = h.logEvento.mock.calls.find((c) => c[0] === 'modulistica')
    expect(log?.[2]).toMatchObject({ esito: 'inviato', n: 2 })
    expect(JSON.stringify(log)).not.toMatch(/Alfa|Gita/)
  })

  it('un modulo scaduto si sollecita: i genitori possono ancora firmarlo', async () => {
    h.db.forms_templates[0].expiration_date = '2026-12-01T00:00:00Z'
    expect((await sollecita()).corpo.esito).toBe('inviato')
  })

  it('il tocco apre la pagina del genitore anche sui moduli scaduti, che di partenza nasconde', async () => {
    await sollecita()
    const indirizzo = new URL(String(h.db.notifiche[0].link), 'http://x')
    const campi = campiDaCompilare([], ((c: string) => c) as never, { oggi: '2027-01-11' })
    expect(valoriIniziali(campi).stato).toEqual(['pending'])
    expect(valoriIniziali(campi, indirizzo.searchParams).stato).toEqual(['pending', 'expired'])
  })

  it('un bambino sospeso resta sollecitabile', async () => {
    h.db.alunni[0].stato = 'sospeso'
    expect((await sollecita()).corpo.esito).toBe('inviato')
  })

  it('senza nome del bambino il testo resta una frase', async () => {
    h.db.alunni[0].nome = null
    await sollecita()
    expect(h.db.notifiche[0].corpo).toBe('Il modulo «Gita» per tuo figlio è ancora da firmare.')
  })
})

describe('POST …/sollecito — quando non c’è niente da inviare lo dice', () => {
  it('il secondo nello stesso giorno di Roma non duplica; il giorno dopo riparte', async () => {
    await sollecita()
    expect((await sollecita()).corpo.esito).toBe('gia_inviato')
    expect(h.db.notifiche).toHaveLength(2)
    vi.setSystemTime(new Date('2027-01-11T23:30:00Z')) // a Roma è già il 12
    expect((await sollecita()).corpo.esito).toBe('inviato')
    expect(h.db.notifiche).toHaveLength(4)
  })

  it('il fratello con lo stesso modulo è un altro sollecito', async () => {
    await sollecita()
    expect((await sollecita(FRATELLO)).corpo.esito).toBe('inviato')
    expect(h.db.notifiche).toHaveLength(3)
  })

  it('già firmato', async () => {
    h.db.forms_submissions.push({ id: 's1', form_id: MODULO, student_id: ALU, is_signed: true })
    expect((await sollecita()).corpo.esito).toBe('gia_firmato')
    expect(h.db.notifiche).toHaveLength(0)
  })

  it('sondaggio già inviato: non si firma, ma è fatto', async () => {
    h.db.forms_submissions.push({ id: 's1', form_id: MODULO, student_id: ALU, is_signed: false })
    expect((await sollecita()).corpo.esito).toBe('gia_firmato')
    expect(h.db.notifiche).toHaveLength(0)
  })

  it('nessun genitore con account', async () => {
    h.db.legame_genitori_alunni = []
    expect((await sollecita()).corpo.esito).toBe('senza_account')
  })

  it('interruttore della sede spento', async () => {
    h.db.admin_settings = [{ scuola_id: SEDE_A, notifiche_config: { toggles: { modulo_sollecito: false } } }]
    expect((await sollecita()).corpo.esito).toBe('notifiche_spente')
    expect(h.db.notifiche).toHaveLength(0)
  })
})

describe('POST …/sollecito — perimetro', () => {
  it('bambino di un’altra sede: 403, e il modulo non viene letto', async () => {
    expect((await sollecita(ALU_B)).stato).toBe(403)
    expect(h.tabelle).not.toContain('forms_templates')
  })

  it('l’insegnante sollecita la sua classe, non le altre, e non una classe in sola lettura', async () => {
    h.requireDocente.mockResolvedValue({ user: { id: 'ed1', role: 'educator', scuola_id: SEDE_A } })
    expect((await sollecita()).stato).toBe(403)
    h.db.utenti_sezioni = [{ utente_id: 'ed1', section_id: SEZ_A }]
    expect((await sollecita()).corpo.esito).toBe('inviato')
    h.db.notifiche = []
    h.opzioni = { rpc: { sezioni_visibili_docente: () => ({ data: [{ section_id: SEZ_A, sola_lettura: true }], error: null }) } }
    expect((await sollecita()).stato).toBe(403)
    expect(h.db.notifiche).toHaveLength(0)
  })

  it.each([['di un’altra sede', MODULO_B], ['di un’altra classe', MODULO_ALTRA_CLASSE], ['inesistente', SEDE_B]])(
    'modulo %s: 404 e nessuna notifica',
    async (_caso, id) => {
      expect((await sollecita(ALU, id)).stato).toBe(404)
      expect(h.db.notifiche).toHaveLength(0)
    },
  )

  it.each(['ritirato', 'in_arrivo'])('bambino %s: 404', async (stato) => {
    h.db.alunni[0].stato = stato
    expect((await sollecita()).stato).toBe(404)
  })

  it('corpo malformato: 400; anonimo: 401 senza toccare il database', async () => {
    expect((await chiama({ form_id: 'x', student_id: ALU })).stato).toBe(400)
    h.requireDocente.mockResolvedValue({ response: NextResponse.json({ error: 'x' }, { status: 401 }) })
    expect((await sollecita()).stato).toBe(401)
    expect(h.tabelle).toHaveLength(0)
  })
})

describe('POST …/sollecito — un guasto non diventa mai un esito', () => {
  const guasto = { code: '57014', message: 'timeout' }
  it.each(['forms_templates', 'forms_submissions', 'legame_genitori_alunni', 'notifiche:select', 'notifiche:upsert'])(
    'errore su %s → 500',
    async (chiave) => {
      h.opzioni = { errori: { [chiave]: guasto } }
      const r = await sollecita()
      expect(r.stato).toBeGreaterThanOrEqual(500)
      expect(r.corpo.esito).toBeUndefined()
      expect(h.db.notifiche).toHaveLength(0)
    },
  )
})
