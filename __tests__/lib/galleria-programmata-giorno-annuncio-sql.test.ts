// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione } from './sql-da-migrazioni'

/**
 * GALLERIA · PUBBLICAZIONE PROGRAMMATA · il GIORNO dell'annuncio è il giorno dell'USCITA (giro reale + database vero).
 *
 * `annunciaUscite` è quella vera; l'unica finzione è il client: `rpc('notifiche_galleria_accoda')` esegue la funzione SQL
 * VERA (copiata dalla migrazione della galleria programmata) dentro PGlite, e il timbro `annuncio_il` può essere fatto
 * fallire. Il caso che si prova: l'uscita è alle 23:59 di Roma, l'accodamento riesce, il timbro no, e il ritentativo del
 * minuto dopo cade nel giorno successivo. L'avviso alla famiglia deve restare UNO. Solo uuid inventati.
 */

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => ({ ...log, EVENTI_PERSISTITI: new Set(['galleria', 'notifica', 'cron']) }))
const dest = vi.hoisted(() => ({
  genitoriDiAlunni: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
  genitoriDiClassi: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
  genitoriDiScuola: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
}))
vi.mock('@/lib/notifiche/destinatari', () => dest)
vi.mock('@/lib/notifiche/config', () => ({ isNotificaAbilitata: vi.fn(async () => true) }))
vi.mock('@/lib/notifiche/triggers', () => ({ notificaEvento: vi.fn(async () => undefined) }))

import { annunciaUscite } from '@/lib/gallery/programmate'

const SEDE = 'a0000000-0000-4000-8000-000000000001'
const AUTORE = 'b0000000-0000-4000-8000-000000000001'
const GENITORE = 'c0000000-0000-4000-8000-000000000001'
const MEDIA = 'd0000000-0000-4000-8000-000000000001'

let db: PGlite
let timbriDaFallire = 0
let timbriRiusciti = 0
let rigaDaAnnunciare: Record<string, unknown>

/** Il client minimo: la lettura delle righe da annunciare, il timbro, e la funzione SQL vera per l'accodamento. */
function client() {
  return {
    async rpc(nome: string, args: Record<string, unknown>) {
      expect(nome).toBe('notifiche_galleria_accoda')
      try {
        const r = await db.query<{ n: number }>('select notifiche_galleria_accoda($1,$2,$3,$4,$5,$6) as n', [
          args.p_scuola_id, args.p_uploaded_by, args.p_media_id, args.p_utente_ids, args.p_politica_operazione, args.p_buffer_min,
        ])
        return { data: r.rows[0].n, error: null }
      } catch (e) {
        return { data: null, error: { code: 'XX000', message: e instanceof Error ? e.message : 'errore' } }
      }
    },
    from(tabella: string) {
      expect(tabella).toBe('galleria_media_v2')
      let timbro = false
      const b: Record<string, unknown> = {}
      for (const op of ['is', 'not', 'gte', 'eq', 'order', 'limit', 'select']) b[op] = () => b
      b.update = () => { timbro = true; return b }
      b.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => {
        if (timbro) {
          if (timbriDaFallire > 0) { timbriDaFallire--; return Promise.resolve({ data: null, error: { code: 'XX000', message: 'timbro non riuscito' } }).then(onF, onR) }
          timbriRiusciti++
          return Promise.resolve({ data: null, error: null }).then(onF, onR)
        }
        return Promise.resolve({ data: [rigaDaAnnunciare], error: null }).then(onF, onR)
      }
      return b
    },
  }
}

const nNotifiche = async () => Number((await db.query<{ n: string }>('select count(*) as n from notifiche')).rows[0].n)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create table galleria_media_v2(id uuid primary key,scuola_id uuid,uploaded_by uuid,eliminato_il timestamptz,
      politica_operazione jsonb,giorno_competenza date,programmata_per timestamptz);
    create table notifiche(id uuid primary key default gen_random_uuid(),utente_id uuid,tipo text,titolo text,corpo text,link text,
      entita_tipo text,entita_id uuid,creato_il timestamptz default now(),letta_il timestamptz,push_inviata_il timestamptz,
      invio_programmato_il timestamptz,giorno_competenza date,politica_operazione jsonb,push_presa_scade_il timestamptz);
    create table app_log(id uuid primary key default gen_random_uuid(),creato_il timestamptz not null default now(),
      giorno date not null default (now() at time zone 'UTC')::date,livello text,evento text,sorgente text,messaggio text,
      fingerprint text,occorrenze int not null default 1,visto_l_ultima timestamptz not null default now(),contesto jsonb);
    create unique index app_log_impronta_giorno_key on app_log(fingerprint,giorno);
    create role service_role bypassrls;
  `)
  await db.exec(funzione(migrazione('_galleria_programmata_schema.sql'), 'notifiche_galleria_accoda'))
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('truncate notifiche,galleria_media_v2,app_log')
  await db.query('insert into galleria_media_v2(id,scuola_id,uploaded_by) values($1,$2,$3)', [MEDIA, SEDE, AUTORE])
  dest.genitoriDiClassi.mockReset().mockResolvedValue([GENITORE])
  log.logEvento.mockReset()
  timbriDaFallire = 0; timbriRiusciti = 0
  rigaDaAnnunciare = { id: MEDIA, scuola_id: SEDE, uploaded_by: AUTORE, tag_students: [], target_classes: ['3A'], pubblicata_il: '2026-12-10T22:59:30Z' }
})
afterEach(() => { vi.useRealTimers() })

describe('il giorno dell\'annuncio è quello dell\'uscita (database vero)', () => {
  it('uscita alle 23:59 di Roma, timbro mancato, ritentativo alle 00:01: UNA sola notifica per la famiglia', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    timbriDaFallire = 1

    vi.setSystemTime(new Date('2026-12-10T22:59:40Z')) // 23:59:40 a Roma, il 10
    expect(await annunciaUscite(client() as never, 'giro-prova')).toEqual({ annunciati: 0, falliti: 1 })
    expect(await nNotifiche()).toBe(1)

    vi.setSystemTime(new Date('2026-12-10T23:01:00Z')) // 00:01 a Roma, l'11: il ritentativo cade nel giorno dopo
    expect(await annunciaUscite(client() as never, 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(timbriRiusciti).toBe(1)

    expect(await nNotifiche()).toBe(1)
    const r = await db.query<{ giorno: string }>('select giorno_competenza::text as giorno from notifiche')
    expect(r.rows[0].giorno).toBe('2026-12-10')
  })

  it('il ritentativo NON è una rettifica storica: l\'avviso del giorno dell\'uscita non è soppresso', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:01:00Z')) // già il giorno dopo l'uscita
    expect(await annunciaUscite(client() as never, 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    const r = await db.query<{ n: string; sopprime: string | null }>(
      `select count(*) as n, max(politica_operazione->>'sopprimiGenitori') as sopprime from notifiche`)
    expect(Number(r.rows[0].n)).toBe(1)
    expect(r.rows[0].sopprime).toBe('false')
  })

  it('un\'uscita normale dà un avviso (non zero), con il giorno dell\'uscita', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:00:00Z'))
    rigaDaAnnunciare = { ...rigaDaAnnunciare, pubblicata_il: '2026-12-10T10:00:00Z' }
    expect(await annunciaUscite(client() as never, 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(await nNotifiche()).toBe(1)
    const r = await db.query<{ giorno: string }>('select giorno_competenza::text as giorno from notifiche')
    expect(r.rows[0].giorno).toBe('2026-12-10')
  })
})
