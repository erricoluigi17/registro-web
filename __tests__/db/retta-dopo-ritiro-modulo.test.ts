// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Il modulo `@/lib/anno/retta-dopo-ritiro` contro il SQL VERO della migrazione: chi accende, chi viene rifiutato, cosa resta registrato.
 */
const h = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logScrittura: vi.fn(async () => {}) }))
vi.mock('@/lib/logging/logger', () => ({ logEvento: h.logEvento, logErrore: h.logErrore, logOk: vi.fn() }))
vi.mock('@/lib/audit/scrittura', () => ({ logScrittura: h.logScrittura }))

import { cambiaRettaDopoRitiro, leggiRettaDopoRitiro, registraSpegnimentoDaRientro, rettaDopoRitiroAccesa } from '@/lib/anno/retta-dopo-ritiro'
import {
  creaAlunno, creaBancoRette, creaFrequenza, inRollback, listino, righe, SEDE_A, UTENTE, uuidFinto, type MappaAnni, type OpzioniFrequenza,
} from '../helpers/banco-rette-pglite'
import { clienteSuPglite } from '../helpers/supabase-su-pglite'

const CARTELLA = join(process.cwd(), 'supabase/migrations')
const FILE = readdirSync(CARTELLA).filter((f) => f.endsWith('_retta_dopo_ritiro.sql'))

let db: PGlite
let anni: MappaAnni
let client: SupabaseClient
const ATTORE = { id: UTENTE, role: 'segreteria', scuola_id: SEDE_A } as unknown as Parameters<typeof cambiaRettaDopoRitiro>[1]['attore']
const A26 = () => anni[`${SEDE_A}:2026`]
const prova = (nome: string, fn: () => Promise<void>) => it(nome, () => inRollback(db, fn), 30_000)

beforeAll(async () => {
  ;({ db, anni } = await creaBancoRette())
  await db.exec(`ALTER TABLE public.alunni ADD COLUMN IF NOT EXISTS archiviato_section_id uuid`)
  await db.exec(readFileSync(join(CARTELLA, FILE[0]), 'utf8'))
  client = clienteSuPglite(db) as unknown as SupabaseClient
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => vi.clearAllMocks())

async function bambino(f: OpzioniFrequenza = {}): Promise<{ id: string; f: string }> {
  const id = await creaAlunno(db, uuidFinto('1'), {})
  return { id, f: await creaFrequenza(db, anni, id, f) }
}
async function ritirato(f: OpzioniFrequenza = {}): Promise<{ id: string; f: string }> {
  const b = await bambino(f)
  await db.query(`UPDATE public.alunni SET stato = 'ritirato', section_id = NULL WHERE id = $1`, [b.id])
  await db.query(`UPDATE public.frequenze SET stato = 'ritirato', data_uscita = '2026-11-10', section_id = NULL WHERE id = $1`, [b.f])
  return b
}
const cambia = (alunnoId: string, attivo: boolean) => cambiaRettaDopoRitiro(client, { alunnoId, scuolaId: SEDE_A, attivo, attore: ATTORE })
const leggi = (alunnoId: string) => leggiRettaDopoRitiro(client, { alunnoId, scuolaId: SEDE_A })
const riga = async (f: string) => (await righe<Record<string, unknown>>(db, `SELECT * FROM public.frequenze WHERE id = $1`, [f]))[0]

describe('accendere e spegnere', () => {
  prova('nasce spento; acceso si legge acceso, con chi e quando, e il registro porta prima e dopo', async () => {
    const b = await ritirato()
    expect(await leggi(b.id)).toMatchObject({ disponibile: true, ritirato: true, attivo: false, cambiato_il: null, anno: '2026/27', impedimento: null })

    const esito = await cambia(b.id, true)
    expect(esito).toMatchObject({ ok: true, cambiato: true, stato: { attivo: true } })
    const r = await riga(b.f)
    expect(r.retta_dopo_ritiro).toBe(true)
    expect(r.retta_dopo_ritiro_da).toBe(UTENTE)
    expect(r.retta_dopo_ritiro_il).not.toBeNull()
    expect(r.stato, 'resta ritirato: la didattica non se ne accorge').toBe('ritirato')
    expect(h.logScrittura).toHaveBeenCalledTimes(1)
    expect(h.logScrittura).toHaveBeenCalledWith(client, expect.objectContaining({
      attore: ATTORE, entitaTipo: 'retta_dopo_ritiro', entitaId: b.id, scuolaId: SEDE_A,
      valorePrima: { retta_dopo_ritiro: false }, valoreDopo: expect.objectContaining({ retta_dopo_ritiro: true, causa: 'scelta' }),
    }))
    expect(h.logEvento).toHaveBeenCalledWith('pagamento', 'info', expect.objectContaining({ esito: 'accesa', alunno: b.id }))

    expect(await cambia(b.id, false)).toMatchObject({ ok: true, cambiato: true, stato: { attivo: false } })
    expect((await riga(b.f)).retta_dopo_ritiro).toBe(false)
    expect(h.logScrittura).toHaveBeenCalledTimes(2)
  })

  prova('ripetere la stessa scelta non scrive e non riempie il registro', async () => {
    const b = await ritirato()
    expect(await cambia(b.id, false)).toMatchObject({ ok: true, cambiato: false })
    expect(h.logScrittura).not.toHaveBeenCalled()
  })

  prova('acceso in ritardo dice quali mesi passati mancano, e non i futuri', async () => {
    await listino(db, anni, 2026, 200)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T10:00:00Z') })
    try {
      const b = await ritirato()
      const esito = await cambia(b.id, true)
      expect(esito.ok && esito.stato.disponibile && esito.stato.mesi_da_generare)
        .toEqual(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'])
      expect(esito.ok && esito.stato.disponibile && esito.stato.senza_importo).toBe(false)
    } finally { vi.useRealTimers() }
  })

  prova('senza un importo da nessuna parte lo dice, invece di tacere', async () => {
    const b = await ritirato()
    expect(await cambia(b.id, true)).toMatchObject({ ok: true, stato: { attivo: true, senza_importo: true, mesi_da_generare: [] } })
  })
})

describe('i rifiuti, ognuno col suo codice e senza scrivere', () => {
  const rifiutato = async (b: { id: string; f: string }, codice: string) => {
    expect(await cambia(b.id, true)).toEqual({ ok: false, codice })
    expect((await riga(b.f)).retta_dopo_ritiro).toBe(false)
    expect(h.logScrittura).not.toHaveBeenCalled()
    expect(h.logEvento).toHaveBeenCalledWith('pagamento', expect.any(String), expect.objectContaining({ error_code: codice }))
  }
  prova('bambino ancora iscritto', async () => rifiutato(await bambino(), 'RETTA_DOPO_RITIRO_NON_RITIRATO'))
  prova('esente dalla retta', async () => rifiutato(await ritirato({ esente: true }), 'RETTA_DOPO_RITIRO_ESENTE'))
  prova('retta a carico di un fratello', async () => {
    const chiPaga = await bambino()
    await rifiutato(await ritirato({ aCaricoDi: chiPaga.id }), 'RETTA_DOPO_RITIRO_A_CARICO')
  })
  prova('anno chiuso', async () => {
    const b = await ritirato()
    await db.query(`UPDATE public.anni_sede SET stato = 'chiuso' WHERE id = $1`, [A26()])
    expect(await leggi(b.id)).toEqual({ disponibile: false, motivo: 'anno_chiuso' })
    await rifiutato(b, 'RETTA_DOPO_RITIRO_ANNO_CHIUSO')
  })
  prova('una conferma ritirata per l’anno prossimo non è un ritiro di quest’anno', async () => {
    const id = await creaAlunno(db, uuidFinto('1'), {})
    const f = await creaFrequenza(db, anni, id, { anno: 2027 })
    await db.query(`UPDATE public.frequenze SET stato = 'ritirato' WHERE id = $1`, [f])
    expect(await leggi(id)).toEqual({ disponibile: false, motivo: 'senza_frequenza' })
    await rifiutato({ id, f }, 'RETTA_DOPO_RITIRO_NON_RITIRATO')
  })
  prova('spegnere si può anche se nel frattempo è diventato esente', async () => {
    const b = await ritirato(); await cambia(b.id, true)
    await db.query(`UPDATE public.frequenze SET retta_esente = true WHERE id = $1`, [b.f])
    expect(await cambia(b.id, false)).toMatchObject({ ok: true, cambiato: true })
  })
})

describe('il rientro', () => {
  prova('lo spegne il database, e resta scritto chi ha riportato il bambino', async () => {
    const b = await ritirato(); await cambia(b.id, true)
    const accesa = await rettaDopoRitiroAccesa(client, { alunnoId: b.id, annoSedeId: A26() })
    expect(accesa).toEqual({ id: b.f, scuola_id: SEDE_A })
    await db.query(`UPDATE public.alunni SET stato = 'iscritto' WHERE id = $1`, [b.id])
    await db.query(`UPDATE public.frequenze SET stato = 'iscritto', data_uscita = NULL WHERE id = $1`, [b.f])
    expect((await riga(b.f)).retta_dopo_ritiro).toBe(false)
    h.logScrittura.mockClear()
    await registraSpegnimentoDaRientro(client, { alunnoId: b.id, frequenza: accesa!, attore: ATTORE })
    expect(h.logScrittura).toHaveBeenCalledWith(client, expect.objectContaining({
      attore: ATTORE, valorePrima: { retta_dopo_ritiro: true }, valoreDopo: expect.objectContaining({ retta_dopo_ritiro: false, causa: 'rientro' }),
    }))
  })
})

describe('database senza le colonne nuove (la CI)', () => {
  prova('si legge «non disponibile», si rifiuta con un codice, e il rientro non se ne accorge', async () => {
    const b = await ritirato()
    await db.exec(`ALTER TABLE public.frequenze RENAME COLUMN retta_dopo_ritiro_da TO x_da`)
    await db.exec(`ALTER TABLE public.frequenze RENAME COLUMN retta_dopo_ritiro TO x_acceso`)
    expect(await leggi(b.id)).toEqual({ disponibile: false, motivo: 'schema' })
    expect(await cambia(b.id, true)).toEqual({ ok: false, codice: 'RETTA_DOPO_RITIRO_NON_DISPONIBILE' })
    expect(await rettaDopoRitiroAccesa(client, { alunnoId: b.id, annoSedeId: A26() })).toBeNull()
    expect(h.logErrore, 'non è un guasto').not.toHaveBeenCalled()
  })
})
