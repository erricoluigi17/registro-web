import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
const h = vi.hoisted(() => ({
  auth: vi.fn(), sede: vi.fn(), scope: vi.fn(), consenso: vi.fn(), rpc: vi.fn(),
  notify: vi.fn(), destinatari: vi.fn(), insert: vi.fn(), log: vi.fn(), nome: vi.fn(async (...a: unknown[]) => (a.length < 0 ? ({} as never) : null)),
}))
vi.mock('@/lib/auth/require-staff', () => ({ requireDocente: h.auth, requireStaff: h.auth }))
vi.mock('@/lib/auth/scope', () => ({ resolveScuolaScrittura: h.sede, resolveScuoleAttive: vi.fn(), assertClasseNomeScrivibile: h.nome, assertSezioneInScope: async () => null, scuoleDiUtente: vi.fn() }))
vi.mock('@/lib/gallery/tag-scope', () => ({ assertTagStudentsInScope: h.scope }))
vi.mock('@/lib/gallery/privacy', () => ({ alunniSenzaConsenso: h.consenso }))
vi.mock('@/lib/notifiche/triggers', () => ({ notificaEvento: h.notify }))
vi.mock('@/lib/notifiche/config', () => ({ isNotificaAbilitata: async () => true }))
vi.mock('@/lib/notifiche/destinatari', () => ({ genitoriDiAlunni: h.destinatari, genitoriDiClassi: h.destinatari, genitoriDiScuola: h.destinatari }))
vi.mock('@/lib/logging/logger', () => ({ logErrore: h.log, logEvento: h.log, logOk: h.log }))
vi.mock('@/lib/supabase/server-client', () => ({ createAdminClient: async () => ({
  rpc: h.rpc,
  from: () => ({ insert: h.insert }),
}) }))
import { POST } from '@/app/api/gallery/route'

const OWNER = '11111111-1111-4111-8111-111111111111'
const SEDE = '22222222-2222-4222-8222-222222222222'
const UPLOAD = '33333333-3333-4333-8333-333333333333'
const ALTRO = '44444444-4444-4444-8444-444444444444'
const BODY = { upload_id: UPLOAD, file_url: `uploads/${OWNER}/foto.jpg`, scuola_id: SEDE }

// Cifre di Roma di un istante a `giorni` giorni da adesso, a mezzogiorno UTC (13:00/14:00 a Roma).
const cifreFra = (giorni: number) => {
  const d = new Date(Date.now() + giorni * 86_400_000)
  return `${d.toISOString().slice(0, 10)}T12:00`
}
const FRA_UNA_SETTIMANA = cifreFra(7)

const req = (body: unknown) => new Request('http://localhost/api/gallery', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const nomiRpc = () => h.rpc.mock.calls.map(c => c[0])

beforeEach(() => {
  vi.clearAllMocks()
  h.auth.mockResolvedValue({ user: { id: OWNER, role: 'educator', scuola_id: SEDE } })
  h.sede.mockResolvedValue({ scuolaId: SEDE })
  h.scope.mockResolvedValue(null)
  h.consenso.mockResolvedValue([])
  h.destinatari.mockResolvedValue([ALTRO])
  h.notify.mockResolvedValue(undefined)
  h.rpc.mockImplementation(async (nome: string, args: { p_payload?: Record<string, unknown> }) => nome === 'gallery_publish_photo_programmata'
    ? { data: { ok: true, created: true, media: { id: UPLOAD, programmata_per: args.p_payload?.programmata_per } }, error: null }
    : nome === 'notifiche_galleria_accoda'
      ? { data: null, error: { code: 'PGRST202', message: 'public.notifiche_galleria_accoda missing from schema cache' } }
      : { data: { ok: true, created: true, media: { id: UPLOAD } }, error: null })
  h.insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: ALTRO }, error: null }) }) })
})

describe('POST foto programmata', () => {
  it('programmata_per valida: 201, RPC programmata, orario ISO nel payload, nessuna notifica, log «programmata»', async () => {
    const res = await POST(req({ ...BODY, programmata_per: FRA_UNA_SETTIMANA, tag_students: [ALTRO] }))
    expect(res.status).toBe(201)
    expect(nomiRpc()).toEqual(['gallery_publish_photo_programmata'])
    const args = h.rpc.mock.calls[0][1]
    expect(args.p_payload.programmata_per).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/)
    expect(new Date(args.p_payload.programmata_per).getTime()).toBeGreaterThan(Date.now())
    expect(args.p_payload.giorno_competenza).toBeUndefined()
    expect((await res.json()).programmata_per).toBe(args.p_payload.programmata_per)
    expect(h.notify).not.toHaveBeenCalled()
    expect(h.destinatari).not.toHaveBeenCalled()
    const riga = h.log.mock.calls.map(c => c[2]).find(o => o && typeof o === 'object' && (o as { esito?: string }).esito === 'programmata') as Record<string, unknown>
    expect(riga).toBeDefined()
    expect(riga.sede_id).toBe(SEDE)
    expect(riga.nTag).toBe(1)
    expect(Object.keys(riga).filter(k => k.includes('media'))).toEqual([])
    expect(h.log.mock.calls.map(c => c[2]).find(o => o && typeof o === 'object' && (o as { esito?: string }).esito === 'pubblicata')).toBeUndefined()
  })

  it('un orario di ieri non è un rifiuto: 201', async () => {
    const res = await POST(req({ ...BODY, programmata_per: cifreFra(-1) }))
    expect(res.status).toBe(201)
    expect(nomiRpc()).toEqual(['gallery_publish_photo_programmata'])
    expect(new Date(h.rpc.mock.calls[0][1].p_payload.programmata_per).getTime()).toBeLessThan(Date.now())
  })

  it('oltre 60 giorni: 400 PROGRAMMAZIONE_ORARIO_NON_VALIDO, nessuna RPC', async () => {
    const res = await POST(req({ ...BODY, programmata_per: cifreFra(61) }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ codice: 'PROGRAMMAZIONE_ORARIO_NON_VALIDO' })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.insert).not.toHaveBeenCalled()
  })

  describe('il confine dei 60 giorni, attraverso la route', () => {
    // Adesso = 2026-12-10T10:00Z: il limite è 2027-02-08T10:00Z, cioè le 11:00 a Roma.
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z')) })
    afterEach(() => { vi.useRealTimers() })

    it('un minuto DENTRO il limite: 201, e l\u2019istante nel payload è quello giusto', async () => {
      const res = await POST(req({ ...BODY, programmata_per: '2027-02-08T10:59' }))
      expect(res.status).toBe(201)
      expect(h.rpc.mock.calls[0][1].p_payload.programmata_per).toBe('2027-02-08T09:59:00.000Z')
    })

    it('un minuto FUORI dal limite: 400 PROGRAMMAZIONE_ORARIO_NON_VALIDO, nessuna RPC', async () => {
      const res = await POST(req({ ...BODY, programmata_per: '2027-02-08T11:01' }))
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ codice: 'PROGRAMMAZIONE_ORARIO_NON_VALIDO' })
      expect(h.rpc).not.toHaveBeenCalled()
    })
  })

  it('con giorno_competenza: 400 PROGRAMMAZIONE_CON_COMPETENZA', async () => {
    const oggi = new Date().toISOString().slice(0, 10)
    const res = await POST(req({ ...BODY, programmata_per: FRA_UNA_SETTIMANA, giorno_competenza: oggi }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ codice: 'PROGRAMMAZIONE_CON_COMPETENZA' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('senza upload_id: 400 e nessuna scrittura', async () => {
    const res = await POST(req({ file_url: BODY.file_url, scuola_id: SEDE, programmata_per: FRA_UNA_SETTIMANA }))
    expect(res.status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('formato sbagliato: 400', async () => {
    const res = await POST(req({ ...BODY, programmata_per: '2026-12-18 16:00' }))
    expect(res.status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('con video_intent_id: il 409 del flusso vecchio, come oggi', async () => {
    const res = await POST(req({ ...BODY, video_intent_id: ALTRO, programmata_per: FRA_UNA_SETTIMANA }))
    expect(res.status).toBe(409)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each([['PGRST202'], ['42703'], ['42883']])('database non pronto (%s): 503 con Retry-After, mai le RPC che pubblicano subito', async (code) => {
    h.rpc.mockResolvedValue({ data: null, error: { code, message: 'assente' } })
    const res = await POST(req({ ...BODY, programmata_per: FRA_UNA_SETTIMANA }))
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(await res.json()).toMatchObject({ codice: 'CARICAMENTO_NON_DISPONIBILE' })
    expect(nomiRpc()).toEqual(['gallery_publish_photo_programmata'])
    expect(h.insert).not.toHaveBeenCalled()
    expect(h.notify).not.toHaveBeenCalled()
  })

  it('i cancelli rispondono prima, come per una foto «Subito»', async () => {
    const programmata = { ...BODY, programmata_per: FRA_UNA_SETTIMANA }
    // broadcast riservato alla Direzione
    expect((await POST(req({ ...programmata, is_broadcast: true }))).status).toBe(403)
    // sede non autorizzata
    h.sede.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 403 }) })
    expect((await POST(req(programmata))).status).toBe(403)
    // tag fuori sede
    h.scope.mockResolvedValueOnce(NextResponse.json({}, { status: 403 }))
    expect((await POST(req({ ...programmata, tag_students: [ALTRO] }))).status).toBe(403)
    // Privacy Lock
    h.consenso.mockResolvedValueOnce([{ id: ALTRO, nome: 'Nome sintetico' }])
    expect((await POST(req({ ...programmata, tag_students: [ALTRO] }))).status).toBe(422)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('replay: 200 con replayed, nessuna notifica', async () => {
    h.rpc.mockResolvedValue({ data: { ok: true, created: false, media: { id: UPLOAD } }, error: null })
    const res = await POST(req({ ...BODY, programmata_per: FRA_UNA_SETTIMANA }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ id: UPLOAD, replayed: true })
    expect(h.notify).not.toHaveBeenCalled()
    expect(h.destinatari).not.toHaveBeenCalled()
  })

  it('senza programmata_per tutto come oggi: RPC base e notifica', async () => {
    const res = await POST(req({ ...BODY, tag_students: [ALTRO] }))
    expect(res.status).toBe(201)
    expect(nomiRpc()[0]).toBe('gallery_publish_photo')
    expect(h.rpc.mock.calls[0][1].p_payload).not.toHaveProperty('programmata_per')
    expect(h.notify).toHaveBeenCalledOnce()
  })
})
