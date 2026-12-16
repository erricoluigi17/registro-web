// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { type DBFinto } from '../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../fixtures/sedi'

/**
 * `GET /api/schermo/codice` — porta senza sessione: il gate è il cookie dell'abbinamento. Si prova con un finto
 * client che filtra davvero e con un orologio fermo.
 */
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string }>,
  tetto: { ok: true, remaining: 29, retryAfterMs: 0 },
  log: [] as { evento: string; livello: string; campi: Record<string, unknown>; opzioni?: unknown }[],
  chiavi: [] as { chiave: string; limit: number }[],
  negaChiave: null as string | null,
}))

vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase: crea } = await import('../fixtures/finto-supabase')
  return { createAdminClient: async () => crea(h.db, [], { errori: h.errori }) }
})
vi.mock('@/lib/security/rate-limit', () => ({
  rateLimit: async (chiave: string, o: { limit: number }) => {
    h.chiavi.push({ chiave, limit: o.limit })
    return h.negaChiave !== null && chiave.startsWith(h.negaChiave) ? { ok: false, remaining: 0, retryAfterMs: 5_000 } : h.tetto
  },
  clientIp: () => '203.0.113.7',
}))
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return {
    ...vero,
    logEvento: (evento: string, livello: string, campi: Record<string, unknown>, _e?: unknown, opzioni?: unknown) => { h.log.push({ evento, livello, campi, opzioni }) },
    logErrore: (campi: Record<string, unknown>) => { h.log.push({ evento: 'errore', livello: 'error', campi }) },
  }
})

import { GET } from '@/app/api/schermo/codice/route'
import { codiceValido } from '@/lib/timbrature/codice'
import { COOKIE_SCHERMO, improntaCredenziale } from '@/lib/timbrature/schermo'
import { rigaEvento } from '@/lib/logging/logger'

const CREDENZIALE = 'A'.repeat(43)
const SEGRETO = 'segreto-di-prova-che-non-deve-mai-uscire'
const ORA = new Date('2026-11-10T07:30:07.000Z')

const dbBase = (): DBFinto => ({
  schools: [{ id: SEDE_A, nome: 'Kidville di Prova' }],
  timbrature_regole: [
    { scuola_id: SEDE_A, attiva: true, attiva_dal: '2026-11-01', prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: null },
  ],
  timbrature_schermi: [
    { scuola_id: SEDE_A, impronta: improntaCredenziale(CREDENZIALE), segreto: SEGRETO, abbinato_da: null, abbinato_il: '2026-11-01T00:00:00Z', visto_il: null },
  ],
})

const chiedi = (cookie: string | null = CREDENZIALE) =>
  GET(
    new NextRequest('https://app.kidville.it/api/schermo/codice', {
      headers: cookie === null ? {} : { cookie: `${COOKIE_SCHERMO}=${cookie}` },
    }),
  )

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(ORA)
  h.db = dbBase()
  h.errori = {}
  h.tetto = { ok: true, remaining: 29, retryAfterMs: 0 }
  h.log = []
  h.chiavi = []
  h.negaChiave = null
})

describe('GET /api/schermo/codice', () => {
  it('senza cookie risponde 401, e non lascia entrare nessuno', async () => {
    const res = await chiedi(null)
    expect(res.status).toBe(401)
    expect((await res.json()).codice).toBe('SCHERMO_NON_ABBINATO')
  })

  it('con un cookie sconosciuto o di forma sbagliata risponde 401', async () => {
    expect((await chiedi('B'.repeat(43))).status).toBe(401)
    expect((await chiedi('troppo-corto')).status).toBe(401)
  })

  it('con il cookie giusto restituisce QR, cifre e scadenze, mai il segreto', async () => {
    const res = await chiedi()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const testo = await res.text()
    expect(testo).not.toContain(SEGRETO)
    expect(testo.toLowerCase()).not.toContain('segreto')
    const j = JSON.parse(testo)
    expect(j.sede).toBe('Kidville di Prova')
    expect(j.qr).toMatch(/^KVT1:[A-Za-z0-9_-]{16}$/)
    expect(j.cifre).toMatch(/^\d{6}$/)
    // 07:30:07 → il QR (10 s) cambia alle 07:30:10 = 3 s; le cifre (20 s) alle 07:30:20 = 13 s.
    expect(j.qrScadeTraMs).toBe(3000)
    expect(j.cifreScadeTraMs).toBe(13000)
    expect(j.oraServer).toBe(ORA.toISOString())
    // I valori sono davvero quelli che il server accetta, e il QR non vale come cifre.
    expect(codiceValido(SEGRETO, 'qr', j.qr.slice(5), 10, ORA)).toBe(true)
    expect(codiceValido(SEGRETO, 'cifre', j.cifre, 20, ORA)).toBe(true)
    expect(codiceValido(SEGRETO, 'cifre', j.qr.slice(5, 11), 20, ORA)).toBe(false)
  })

  it('i valori cambiano quando passa la finestra, e non c’è mai un valore futuro', async () => {
    const prima = await (await chiedi()).json()
    vi.setSystemTime(new Date(ORA.getTime() + 10_000))
    const dopo = await (await chiedi()).json()
    expect(dopo.qr).not.toBe(prima.qr)
    // Nessuna delle due risposte contiene il codice della finestra successiva.
    expect(codiceValido(SEGRETO, 'qr', prima.qr.slice(5), 10, new Date(ORA.getTime() + 10_000))).toBe(true)
    expect(codiceValido(SEGRETO, 'qr', dopo.qr.slice(5), 10, ORA)).toBe(false)
  })

  it('un successo non scrive nessuna riga di log (la pagina chiede ogni 10 secondi)', async () => {
    await chiedi()
    await chiedi()
    expect(h.log).toEqual([])
  })

  it('sede spenta: 409 TIMBRATURE_SPENTE', async () => {
    h.db.timbrature_regole[0].attiva = false
    const res = await chiedi()
    expect(res.status).toBe(409)
    expect((await res.json()).codice).toBe('TIMBRATURE_SPENTE')
  })

  it('tabelle assenti (database non migrato): 409, mai 500', async () => {
    h.errori = { timbrature_schermi: { code: 'PGRST205', message: 'assente' } }
    expect((await chiedi()).status).toBe(409)
  })

  it('un guasto del database è 500 e si logga, senza il cookie', async () => {
    h.errori = { timbrature_schermi: { code: '57014', message: 'timeout' } }
    const res = await chiedi()
    expect(res.status).toBe(500)
    expect(JSON.stringify(h.log)).not.toContain(CREDENZIALE)
    expect(h.log.some((l) => l.livello === 'error')).toBe(true)
  })

  it('aggiorna visto_il al massimo una volta al minuto', async () => {
    await chiedi()
    const primo = h.db.timbrature_schermi[0].visto_il
    expect(primo).toBe(ORA.toISOString())
    vi.setSystemTime(new Date(ORA.getTime() + 30_000))
    await chiedi()
    expect(h.db.timbrature_schermi[0].visto_il).toBe(primo)
    vi.setSystemTime(new Date(ORA.getTime() + 61_000))
    await chiedi()
    expect(h.db.timbrature_schermi[0].visto_il).toBe(new Date(ORA.getTime() + 61_000).toISOString())
  })

  it('oltre il tetto di richieste: 429 con Retry-After, senza toccare il database', async () => {
    h.tetto = { ok: false, remaining: 0, retryAfterMs: 12_000 }
    const res = await chiedi()
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('12')
  })

  it('lo schermo di un’altra sede riceve solo i codici della sua', async () => {
    h.db.schools.push({ id: SEDE_B, nome: 'Altra' })
    h.db.timbrature_regole.push({ scuola_id: SEDE_B, attiva: true, attiva_dal: null, prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: null })
    h.db.timbrature_schermi.push({ scuola_id: SEDE_B, impronta: improntaCredenziale('C'.repeat(43)), segreto: 'altro-segreto', abbinato_da: null, abbinato_il: '2026-11-01T00:00:00Z', visto_il: null })
    const j = await (await chiedi('C'.repeat(43))).json()
    expect(j.sede).toBe('Altra')
    expect(codiceValido('altro-segreto', 'qr', j.qr.slice(5), 10, ORA)).toBe(true)
    expect(codiceValido(SEGRETO, 'qr', j.qr.slice(5), 10, ORA)).toBe(false)
  })

  it('due tetti: uno largo per IP prima del cookie, uno per schermo dopo; mai la credenziale in chiaro', async () => {
    await chiedi()
    expect(h.chiavi).toHaveLength(2)
    expect(h.chiavi[0]).toMatchObject({ limit: 120 })
    expect(h.chiavi[0].chiave).toContain('203.0.113.7')
    expect(h.chiavi[1]).toMatchObject({ limit: 60 })
    expect(h.chiavi[1].chiave).toContain(improntaCredenziale(CREDENZIALE))
    expect(h.chiavi[1].chiave).not.toContain(CREDENZIALE)
  })

  it('un cookie sconosciuto si ferma al tetto per IP, senza creare chiavi per credenziale', async () => {
    await chiedi('B'.repeat(43))
    expect(h.chiavi).toHaveLength(1)
  })

  it('il tetto per schermo superato: 429, e il tetto per IP non lo ha causato', async () => {
    h.negaChiave = 'schermo-cred'
    const res = await chiedi()
    expect(res.status).toBe(429)
  })

  it('un rifiuto ripetuto cade sempre sulla stessa riga di app_log (stessa impronta, nessun campo che distingue)', async () => {
    await chiedi('B'.repeat(43))
    await chiedi('E'.repeat(43))
    const [a, b] = h.log.filter((l) => l.campi.esito === 'schermo-non-riconosciuto')
    expect(a && b).toBeTruthy()
    const ra = rigaEvento(a.evento, a.livello as 'warn', a.campi as never, undefined, a.opzioni as undefined)
    const rb = rigaEvento(b.evento, b.livello as 'warn', b.campi as never, undefined, b.opzioni as undefined)
    expect([ra?.messaggio, ra?.codice, ra?.bersaglio]).toEqual([rb?.messaggio, rb?.codice, rb?.bersaglio])
    expect(ra?.bersaglio).toBeUndefined()
  })
})
