import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * La visita fissata detta a Meta (`Schedule`, Conversions API), spec dei tracciamenti del 10/12/2026. Parte dal server
 * dopo che la visita è nata nel CRM: non c'è un telefono di mezzo, quindi niente IP, browser o indirizzo della pagina.
 */
const log: unknown[][] = []
vi.mock('@/lib/logging/logger', async (originale) => ({
  ...(await originale<typeof import('@/lib/logging/logger')>()),
  logEvento: (...a: unknown[]) => { log.push(a) },
  logErrore: (...a: unknown[]) => { log.push(a) },
}))

const { inviaVisitaMeta } = await import('@/lib/landing/meta')
const { CONTENUTI } = await import('@/lib/landing/contenuti')

const impronta = (v: string) => createHash('sha256').update(v).digest('hex')
const QUANDO = new Date('2026-12-10T10:00:00Z')
const BASE = {
  eventId: '00000000-0000-4000-8000-0000000000aa',
  quando: QUANDO,
  telefoniNorm: ['3330000001', '3330000002'],
  emailNorm: ['prova@example.invalid'],
  fbp: 'fb.1.1700000000000.1',
  fbc: 'fb.1.1700000000000.AbCdEf',
  actionSource: 'chat' as const,
  sede: 'cesa',
  eta: 'nido' as const,
  fissataDa: 'assistente' as const,
  origine: 'whatsapp',
}

let rete: ReturnType<typeof vi.spyOn>
const finto = (r: Response | Error) => {
  rete = vi.spyOn(globalThis, 'fetch')
  if (r instanceof Error) rete.mockRejectedValue(r)
  else rete.mockResolvedValue(r)
}
const spedito = () => {
  const [url, init] = rete.mock.calls[0] as [string, RequestInit]
  return { url, corpo: JSON.parse(String(init.body)) }
}

afterEach(() => { vi.restoreAllMocks(); log.length = 0 })

describe('inviaVisitaMeta · Schedule', () => {
  it('manda il corpo fissato, allo stesso indirizzo del contatto', async () => {
    finto(Response.json({ events_received: 1 }))
    expect(await inviaVisitaMeta(BASE, 'GETTONE')).toBe(true)
    const { url, corpo } = spedito()
    expect(url).toBe(`https://graph.facebook.com/v21.0/${CONTENUTI.pixelId}/events`)
    expect(corpo).toEqual({
      access_token: 'GETTONE',
      data: [{
        event_name: 'Schedule',
        event_time: Math.floor(QUANDO.getTime() / 1000),
        event_id: BASE.eventId,
        action_source: 'chat',
        user_data: {
          ph: [impronta('393330000001'), impronta('393330000002')],
          em: [impronta('prova@example.invalid')],
          fbp: BASE.fbp,
          fbc: BASE.fbc,
        },
        custom_data: { sede: 'cesa', eta: 'nido', fissata_da: 'assistente', origine: 'whatsapp' },
      }],
    })
    expect(corpo.data[0].user_data.ph[0]).toBe(createHash('sha256').update('393330000001').digest('hex'))
  })

  it('senza email, senza fbp/fbc e senza età le chiavi non ci sono', async () => {
    finto(Response.json({ events_received: 1 }))
    await inviaVisitaMeta({ ...BASE, emailNorm: [], fbp: undefined, fbc: undefined, eta: undefined }, 'GETTONE')
    const d = spedito().corpo.data[0]
    expect(d.user_data).toEqual({ ph: [impronta('393330000001'), impronta('393330000002')] })
    expect(d.custom_data).toEqual({ sede: 'cesa', fissata_da: 'assistente', origine: 'whatsapp' })
  })

  it('con il codice di prova c’è test_event_code', async () => {
    finto(Response.json({ events_received: 1 }))
    await inviaVisitaMeta({ ...BASE, codiceProva: 'TEST123' }, 'GETTONE')
    expect(spedito().corpo.test_event_code).toBe('TEST123')
  })

  it('mai IP, browser o indirizzo della pagina', async () => {
    finto(Response.json({ events_received: 1 }))
    await inviaVisitaMeta(BASE, 'GETTONE')
    const d = spedito().corpo.data[0]
    expect(d).not.toHaveProperty('event_source_url')
    expect(d.user_data).not.toHaveProperty('client_ip_address')
    expect(d.user_data).not.toHaveProperty('client_user_agent')
  })

  it('una risposta 400 dà false, senza lanciare', async () => {
    finto(new Response('{"error":{"message":"no"}}', { status: 400 }))
    await expect(inviaVisitaMeta(BASE, 'GETTONE')).resolves.toBe(false)
  })

  it('una rete giù dà false, senza lanciare', async () => {
    finto(new TypeError('fetch failed'))
    await expect(inviaVisitaMeta(BASE, 'GETTONE')).resolves.toBe(false)
  })

  it('il gettone e i numeri non finiscono nei log', async () => {
    finto(new Response('{"error":{"message":"no"}}', { status: 400 }))
    await inviaVisitaMeta(BASE, 'GETTONE-SEGRETO')
    finto(Response.json({ events_received: 1 }))
    await inviaVisitaMeta(BASE, 'GETTONE-SEGRETO')
    const righe = JSON.stringify(log.map((a) => a.map((x) => (x instanceof Error ? x.message : x))))
    expect(righe).toContain('visita/meta-visita')
    expect(righe).not.toContain('GETTONE-SEGRETO')
    expect(righe).not.toContain('3330000001')
  })
})
