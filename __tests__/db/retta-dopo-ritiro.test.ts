// @vitest-environment node

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import {
  CAT_RETTA, creaAlunno, creaBancoRette, creaFrequenza, creaSezione, errore, inRollback, listino, righe as righeSu, SEDE_A, SEDE_B, UTENTE, uuidFinto, una,
  type MappaAnni, type OpzioniAlunno, type OpzioniFrequenza,
} from '../helpers/banco-rette-pglite'

/**
 * RETTA DOPO IL RITIRO, in PGlite vero: la migrazione è letta dal disco e applicata DUE volte sopra la catena delle rette.
 * Calendario di prova: 2025/26 chiuso, 2026/27 corrente (01/09/2026-31/08/2027), 2027/28 in preparazione. Solo uuid finti.
 */

const CARTELLA = join(process.cwd(), 'supabase/migrations')
const FILE = readdirSync(CARTELLA).filter((f) => f.endsWith('_retta_dopo_ritiro.sql'))
const MIGRAZIONE = readFileSync(join(CARTELLA, FILE[0]), 'utf8')

let db: PGlite
let anni: MappaAnni
const righe = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => righeSu<T>(db, sql, params)
const prova = (nome: string, fn: () => Promise<void>) => it(nome, () => inRollback(db, fn), 30_000)
const A26 = () => anni[`${SEDE_A}:2026`]
const A27 = () => anni[`${SEDE_A}:2027`]

beforeAll(async () => {
  ;({ db, anni } = await creaBancoRette())
  await db.exec(`ALTER TABLE public.alunni ADD COLUMN IF NOT EXISTS archiviato_section_id uuid`)
  await db.exec(MIGRAZIONE)
  await db.exec(MIGRAZIONE)
}, 120_000)
afterAll(async () => { await db?.close() })

async function bambino(o: OpzioniAlunno & { f?: OpzioniFrequenza } = {}): Promise<{ id: string; f: string }> {
  const id = await creaAlunno(db, uuidFinto('1'), o)
  return { id, f: await creaFrequenza(db, anni, id, { sede: o.sede, ...o.f }) }
}
/** Il ritiro com'è in produzione: frequenza chiusa con la data, classe tolta da entrambe, ricordata solo sulla scheda. */
async function ritira(b: { id: string; f: string }, giorno = '2026-11-10'): Promise<void> {
  await db.query(`UPDATE public.alunni SET archiviato_section_id = section_id, section_id = NULL, classe_sezione = NULL, stato = 'ritirato' WHERE id = $1`, [b.id])
  await db.query(`UPDATE public.frequenze SET stato = 'ritirato', data_uscita = $2, section_id = NULL WHERE id = $1`, [b.f, giorno])
}
const accendi = (f: string) => db.query(`UPDATE public.frequenze SET retta_dopo_ritiro = true, retta_dopo_ritiro_da = $2 WHERE id = $1`, [f, UTENTE])
const spegni = (f: string) => db.query(`UPDATE public.frequenze SET retta_dopo_ritiro = false, retta_dopo_ritiro_da = $2 WHERE id = $1`, [f, UTENTE])
const frequenza = async (f: string) => (await righe<Record<string, unknown>>(`SELECT * FROM public.frequenze WHERE id = $1`, [f]))[0]
const genera = (periodo: string, sede = SEDE_A) => una<number>(db, `SELECT public.genera_rette_mensili($1::date, $2::uuid)`, [periodo, sede])
const generaAnno = (anno = 2026, sede = SEDE_A) => una<number>(db, `SELECT public.genera_rette_anno($1::int, $2::uuid)`, [anno, sede])
const voci = (alunno: string) => righe<{ periodo: string; importo: string; sconto: string; scadenza: string }>(
  `SELECT periodo_competenza::text periodo, importo::text, sconto::text, scadenza::text FROM public.pagamenti WHERE alunno_id = $1 ORDER BY periodo_competenza`, [alunno])
const bloccati = (...ids: string[]) => righe<{ alunno_id: string; rette_aperte: number; continua_a_pagare: boolean }>(
  `SELECT * FROM public.alunni_con_rette_da_incassare($1::uuid[]) ORDER BY alunno_id`, [ids])
async function fratelli(...ids: string[]): Promise<void> {
  const g = uuidFinto('7')
  for (const id of ids) await db.query(`INSERT INTO public.legame_genitori_alunni (genitore_id, alunno_id) VALUES ($1, $2)`, [g, id])
}

it('la migrazione è una sola', () => { expect(FILE).toHaveLength(1) })

describe('interruttore spento: tutto come oggi', () => {
  prova('il ritirato non genera più rette; chi è iscritto sì', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino(); const resta = await bambino()
    await ritira(via)
    expect(await genera('2027-01-01')).toBe(1)
    expect(await voci(via.id)).toEqual([])
    expect(await voci(resta.id)).toHaveLength(1)
    expect((await frequenza(via.f)).retta_dopo_ritiro).toBe(false)
  })
})

describe('interruttore acceso: le rette continuano, uguali a quelle di chi è rimasto', () => {
  prova('stesso importo, stessa scadenza, fino a giugno e non oltre', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino(); const resta = await bambino()
    await ritira(via); await accendi(via.f)
    await generaAnno()
    const v = await voci(via.id)
    expect(v).toEqual(await voci(resta.id))
    expect(v).toHaveLength(10)
    expect(v[0].periodo).toBe('2026-09-01')
    expect(v.at(-1)!.periodo).toBe('2027-06-01')
    expect(v.at(-1)!.scadenza).toBe('2027-06-05')
  })

  prova('la retta propria della frequenza vince sul listino, come per tutti', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino({ f: { retta: 175 } })
    await ritira(via); await accendi(via.f)
    await genera('2027-02-01')
    expect((await voci(via.id))[0].importo).toBe('175.00')
  })

  prova('la fascia è quella della classe che aveva, anche se poi la scheda la dimentica', async () => {
    const sez = await creaSezione(db, anni, 'Girasoli', 'infanzia')
    await listino(db, anni, 2026, 200)
    await listino(db, anni, 2026, 320, { fascia: 'infanzia' })
    const via = await bambino({ sezione: sez, f: { sezione: sez } })
    await ritira(via); await accendi(via.f)
    // la riscrizione per l'anno dopo svuota la memoria della scheda
    await db.query(`UPDATE public.alunni SET archiviato_section_id = NULL WHERE id = $1`, [via.id])
    await genera('2027-02-01')
    expect((await voci(via.id))[0].importo).toBe('320.00')
    expect((await frequenza(via.f)).retta_dopo_ritiro_section_id).toBe(sez)
  })

  prova('i mesi saltati fra il ritiro e l’accensione nascono rigenerandoli, senza doppioni', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino()
    await genera('2026-10-01')
    await ritira(via, '2026-10-20')
    await genera('2026-11-01')
    expect(await voci(via.id)).toHaveLength(1)
    await accendi(via.f)
    await genera('2026-10-01'); await genera('2026-11-01'); await genera('2026-11-01')
    expect((await voci(via.id)).map((x) => x.periodo)).toEqual(['2026-10-01', '2026-11-01'])
  })

  prova('i servizi mensili restano fermi: continua solo la retta', async () => {
    const via = await bambino()
    await ritira(via); await accendi(via.f)
    expect(await righe(`SELECT * FROM public.servizi_da_generare('2027-01-01'::date, $1::uuid)`, [SEDE_A])).toEqual([])
  })

  prova('l’anno dopo non si porta dietro niente', async () => {
    await listino(db, anni, 2026, 200); await listino(db, anni, 2027, 200)
    const via = await bambino()
    await ritira(via); await accendi(via.f)
    await db.query(`UPDATE public.anni_sede SET stato = 'iscrizioni_aperte' WHERE id = $1`, [A27()])
    expect(await righe(`SELECT * FROM public.rette_da_generare($1::uuid)`, [A27()])).toEqual([])
    await db.query(`UPDATE public.anni_sede SET stato = 'corrente' WHERE id = $1`, [A26()])
    expect(await righe(`SELECT * FROM public.rette_da_generare($1::uuid)`, [A26()])).toHaveLength(10)
  })
})

describe('i fratelli', () => {
  prova('il ritirato pagante tiene il posto: il fratello più piccolo conserva lo sconto; spento lo perde', async () => {
    await listino(db, anni, 2026, 200)
    await db.query(`UPDATE public.admin_settings SET rette_config = $1::jsonb WHERE scuola_id = $2`,
      [JSON.stringify({ sconto_fratelli: { enabled: true, modo: 'percentuale', scaglioni: [{ posizione: 2, valore: 10 }] } }), SEDE_A])
    const grande = await bambino({ nascita: '2020-01-01' }); const piccolo = await bambino({ nascita: '2023-01-01' })
    await fratelli(grande.id, piccolo.id)
    await ritira(grande); await accendi(grande.f)
    await genera('2027-01-01')
    expect((await voci(piccolo.id))[0].sconto).toBe('20.00')
    expect((await voci(grande.id))[0].sconto).toBe('0.00')
    await spegni(grande.f)
    await genera('2027-02-01')
    expect((await voci(piccolo.id))[1].sconto).toBe('0.00')
  })

  prova('il ritirato che paga per un fratello resta un pagante valido', async () => {
    await listino(db, anni, 2026, 200)
    const paga = await bambino(); const aCarico = await bambino({ f: { aCaricoDi: paga.id } })
    await ritira(paga)
    const esiti = () => righe<{ alunno_id: string; esito: string }>(`SELECT alunno_id, esito FROM public.rette_da_generare($1::uuid, '2027-01-01')`, [A26()])
    expect(await esiti()).toEqual([{ alunno_id: aCarico.id, esito: 'pagante_assente' }])
    await accendi(paga.f)
    expect(await esiti()).toEqual([{ alunno_id: paga.id, esito: 'da_generare' }])
  })
})

describe('spegnere, tornare, cambiare sede', () => {
  prova('se si spegne, le rette emesse restano e le nuove smettono', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino()
    await ritira(via); await accendi(via.f)
    await genera('2027-01-01'); await spegni(via.f); await genera('2027-02-01')
    expect((await voci(via.id)).map((x) => x.periodo)).toEqual(['2027-01-01'])
    const f = await frequenza(via.f)
    expect(f.retta_dopo_ritiro).toBe(false)
    expect(f.retta_dopo_ritiro_da).toBe(UTENTE)
    expect(f.retta_dopo_ritiro_il).not.toBeNull()
  })

  prova('se torna fra gli iscritti si spegne da solo, lascia un log e non nascono doppioni', async () => {
    await listino(db, anni, 2026, 200)
    const via = await bambino()
    await ritira(via); await accendi(via.f)
    await genera('2027-01-01')
    await db.query(`UPDATE public.alunni SET stato = 'iscritto', classe_sezione = 'A' WHERE id = $1`, [via.id])
    await db.query(`UPDATE public.frequenze SET stato = 'iscritto', data_uscita = NULL WHERE id = $1`, [via.f])
    const f = await frequenza(via.f)
    expect(f).toMatchObject({ stato: 'iscritto', retta_dopo_ritiro: false, retta_dopo_ritiro_da: null, retta_dopo_ritiro_section_id: null })
    await genera('2027-01-01'); await genera('2027-02-01')
    expect((await voci(via.id)).map((x) => x.periodo)).toEqual(['2027-01-01', '2027-02-01'])
    expect(await righe(`SELECT livello, contesto->>'esito' esito FROM public.app_log WHERE evento = 'pagamento'`)).toEqual([{ livello: 'info', esito: 'spento_da_rientro' }])
  })

  prova('se torna in un’altra sede nello stesso anno, la frequenza ritirata si spegne', async () => {
    const via = await bambino()
    await ritira(via); await accendi(via.f)
    await creaFrequenza(db, anni, via.id, { sede: SEDE_B })
    expect((await frequenza(via.f)).retta_dopo_ritiro).toBe(false)
  })

  prova('non si accende per chi frequenta: né sulla sua frequenza né avendone un’altra viva', async () => {
    const dentro = await bambino()
    expect(await errore(db, `UPDATE public.frequenze SET retta_dopo_ritiro = true WHERE id = $1`, [dentro.f])).toMatch(/RETTA_DOPO_RITIRO_ALUNNO_ISCRITTO|frequenze_retta_dopo_ritiro_check/)
    const via = await bambino(); await ritira(via)
    await creaFrequenza(db, anni, via.id, { sede: SEDE_B })
    expect(await errore(db, `UPDATE public.frequenze SET retta_dopo_ritiro = true WHERE id = $1`, [via.f])).toBe('RETTA_DOPO_RITIRO_ALUNNO_ISCRITTO')
  })
})

describe('alunni_con_rette_da_incassare: la regola unica del blocco', () => {
  const voce = (alunno: string, stato: string, o: { importo?: number; sconto?: number; pagato?: number; cat?: string | null } = {}) => db.query(
    `INSERT INTO public.pagamenti (alunno_id, scuola_id, categoria_id, descrizione, importo, sconto, importo_pagato, scadenza, stato, periodo_competenza)
     VALUES ($1, $2, $3, 'Voce di prova', $4, $5, $6, '2026-10-05', $7, '2026-10-01')`,
    [alunno, SEDE_A, o.cat === undefined ? CAT_RETTA : o.cat, o.importo ?? 200, o.sconto ?? 0, o.pagato ?? 0, stato])

  prova('un ritirato con una retta non saldata è bloccato, anche a interruttore spento', async () => {
    for (const stato of ['da_pagare', 'parziale', 'scaduto']) {
      const via = await bambino(); await ritira(via); await voce(via.id, stato, { pagato: stato === 'parziale' ? 50 : 0 })
      expect(await bloccati(via.id)).toEqual([{ alunno_id: via.id, rette_aperte: 1, continua_a_pagare: false }])
    }
  })

  prova('non blocca: retta pagata, sconto totale, voce che non è una retta, bambino iscritto', async () => {
    const a = await bambino(); await ritira(a); await voce(a.id, 'pagato', { pagato: 200 })
    const b = await bambino(); await ritira(b); await voce(b.id, 'da_pagare', { sconto: 200 })
    const c = await bambino(); await ritira(c); await voce(c.id, 'scaduto', { cat: null })
    const d = await bambino(); await voce(d.id, 'scaduto')
    expect(await bloccati(a.id, b.id, c.id, d.id)).toEqual([])
  })

  prova('l’interruttore acceso blocca da solo, finché l’anno non è chiuso', async () => {
    const via = await bambino(); await ritira(via); await accendi(via.f)
    expect(await bloccati(via.id)).toEqual([{ alunno_id: via.id, rette_aperte: 0, continua_a_pagare: true }])
    await db.query(`UPDATE public.anni_sede SET stato = 'chiuso' WHERE id = $1`, [A26()])
    expect(await bloccati(via.id)).toEqual([])
  })
})

it('le funzioni nuove le chiama solo il server', async () => {
  const r = await righe<{ f: string }>(
    `SELECT p.proname f FROM pg_proc p, (VALUES ('anon'), ('authenticated')) AS g(ruolo)
      WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege(g.ruolo, p.oid, 'EXECUTE')
        AND (p.proname LIKE '%retta_dopo_ritiro%' OR p.proname IN ('alunni_con_rette_da_incassare', 'rette_da_generare'))`)
  expect(r).toEqual([])
})
