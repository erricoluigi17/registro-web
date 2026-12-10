// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { creaDbAnnoPr2, SCHEMA_GALLERIA_GENITORE, SCHEMA_LEGAMI_GENITORE } from '../helpers/schema-anno-pglite'
import { funzione, migrazione, normalizzato, permessi, sezione } from '../lib/sql-da-migrazioni'

/**
 * GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 2 (database) · chi VEDE.
 *
 * Una famiglia non vede un contenuto che ha ancora `programmata_per`; e il giorno in cui un contenuto «esiste» per
 * una famiglia è quello dell'uscita (`pubblicata_il`), non quello del caricamento. Si prova su Postgres vero (PGlite)
 * con il banco della galleria genitore: prima con le funzioni DI OGGI (controllo negativo: la riga programmata è
 * visibile), poi con le due funzioni ridefinite dalla SEZIONE 6 della migrazione. Solo uuid finti.
 */

const SUFFISSO = '_galleria_programmata_schema.sql'

const SEDE = '22222222-2222-4222-8222-222222222222'
const SEZ_A = '55555555-5555-4555-8555-555555555551'

const GEN_A = '99999999-9999-4999-8999-999999999991'
const GEN_NUOVO = '99999999-9999-4999-8999-999999999994'

const FIGLIO_A = '11111111-1111-4111-8111-111111111111'
const FIGLIO_NUOVO = '11111111-1111-4111-8111-111111111115'

const NATA_COL_RIEMPIMENTO = '2026-11-07T10:00:00+01:00'

let db: PGlite
let ANNO: string
let testo: string

const prova = (nome: string, fn: () => Promise<void>) => it(nome, fn, 30_000)

async function inRollback(fn: () => Promise<void>) {
  await db.exec('BEGIN')
  try { await fn() } finally { await db.exec('ROLLBACK') }
}

interface DatiFoto {
  tag?: string[]
  broadcast?: boolean
  /** `created_at` (il caricamento). */
  il?: string
  /** `programmata_per`: se c'è, la foto è nascosta. */
  programmata?: string | null
  /** `pubblicata_il`: l'istante dell'uscita. */
  pubblicata?: string | null
}

async function foto(d: DatiFoto = {}): Promise<string> {
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.galleria_media_v2
       (scuola_id, tag_students, is_broadcast, target_section_ids, created_at, programmata_per, pubblicata_il)
     VALUES ($1, $2, $3, NULL, $4, $5, $6) RETURNING id`,
    [SEDE, d.tag ?? [], d.broadcast ?? false, d.il ?? '2026-10-20T12:00:00+02:00', d.programmata ?? null, d.pubblicata ?? null])
  return r.rows[0].id
}

async function visibili(utente: string): Promise<string[]> {
  const r = await db.query<{ media_id: string }>(`SELECT media_id FROM public.media_visibili_genitore($1)`, [utente])
  return r.rows.map((x) => x.media_id)
}

type RigaPagina = { media_id: string | null; totale: string | number }

async function pagina(utente: string, alunno: string, o: { dal?: string; al?: string } = {}) {
  const r = await db.query<RigaPagina>(
    `SELECT media_id, totale FROM public.galleria_pagina_genitore($1, $2, $3, $4, 30, 0)`,
    [utente, alunno, o.dal ?? null, o.al ?? null])
  return { ids: r.rows.map((x) => x.media_id), totale: Number(r.rows[0]?.totale ?? -1) }
}

beforeAll(async () => {
  testo = migrazione(SUFFISSO)
  db = await creaDbAnnoPr2({ sedi: [SEDE], fino: 'M44g', codaPrima: SCHEMA_GALLERIA_GENITORE })
  await db.exec(SCHEMA_LEGAMI_GENITORE)
  // Le colonne nuove, dalla SEZIONE 1 della migrazione: le funzioni di oggi le ignorano. La SEZIONE 1 tocca anche
  // `video_intents`, che questo banco non ha: ne basta una tabella vuota.
  await db.exec('CREATE TABLE IF NOT EXISTS public.video_intents (id uuid PRIMARY KEY DEFAULT gen_random_uuid())')
  await db.exec(sezione(testo, 1))

  const anni = await db.query<{ id: string; anno_id: string }>(
    `SELECT s.id, s.anno_id FROM public.anni_sede s JOIN public.anni_scolastici y ON y.id = s.anno_id
      WHERE s.scuola_id = $1 AND y.anno_inizio = 2026`, [SEDE])
  ANNO = anni.rows[0].id
  await db.query(`INSERT INTO public.sections (id, scuola_id, name, anno_id) VALUES ($1, $2, 'Girasoli', $3)`,
    [SEZ_A, SEDE, anni.rows[0].anno_id])

  await db.exec(`UPDATE public.anno_regole SET specchio_alunni_attivo = false`)
  for (const id of [FIGLIO_A, FIGLIO_NUOVO]) {
    await db.query(`INSERT INTO public.alunni (id, scuola_id) VALUES ($1, $2)`, [id, SEDE])
  }
  await db.exec(`UPDATE public.anno_regole SET specchio_alunni_attivo = true`)
  for (const [g, a] of [[GEN_A, FIGLIO_A], [GEN_NUOVO, FIGLIO_NUOVO]]) {
    await db.query(`INSERT INTO public.legame_genitori_alunni (genitore_id, alunno_id) VALUES ($1, $2)`, [g, a])
  }

  const frequenza = (alunno: string, extra: { stato?: string; ingresso?: string; origine?: string; tipo?: string; nata?: string } = {}) =>
    db.query(
      `INSERT INTO public.frequenze (alunno_id, anno_sede_id, section_id, stato, data_ingresso, data_uscita, origine, tipo, creata_il)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8)`,
      [alunno, ANNO, SEZ_A, extra.stato ?? 'iscritto', extra.ingresso ?? '2026-09-01', extra.origine ?? 'recupero',
        extra.tipo ?? null, extra.nata ?? NATA_COL_RIEMPIMENTO])
  await frequenza(FIGLIO_A)
  // Una famiglia nuova: entra il 10/10/2026 (domanda vera, non recupero).
  await frequenza(FIGLIO_NUOVO, { stato: 'in_attesa', ingresso: '2026-10-10', origine: 'domanda', tipo: 'nuova', nata: 'now' })

  for (const a of [FIGLIO_A, FIGLIO_NUOVO]) {
    await db.query(
      `INSERT INTO public.alunni_classi_storico (alunno_id, scuola_id, section_id, dal, fonte) VALUES ($1, $2, $3, $4, 'attuale')`,
      [a, SEDE, SEZ_A, a === FIGLIO_A ? '2026-09-01' : '2026-10-10'])
  }
}, 120_000)
afterAll(async () => { await db?.close() })

describe('con le funzioni di OGGI (controllo negativo: senza la SEZIONE 6 il guaio c\'è)', () => {
  prova('4 · una foto programmata col figlio taggato è visibile alla famiglia, e un broadcast uscito dopo l\'ingresso non lo è', async () => {
    await inRollback(async () => {
      const programmata = await foto({ tag: [FIGLIO_A], programmata: '2030-01-01T09:00:00Z' })
      expect(await visibili(GEN_A)).toContain(programmata)

      // Il giorno conta il caricamento, non l'uscita: un broadcast caricato il 09/10 non arriva a chi entra il 10/10.
      await foto({ broadcast: true, il: '2026-10-09T12:00:00+02:00', pubblicata: '2026-10-11T12:00:00+02:00' })
      expect((await visibili(GEN_NUOVO)).length).toBe(0)
    })
  })
})

describe('con le funzioni della SEZIONE 6', () => {
  beforeAll(async () => {
    await db.exec(sezione(testo, 6))
  }, 60_000)

  prova('1 · la foto programmata non c\'è; quando esce (programmata_per NULL, pubblicata_il valorizzata) c\'è', async () => {
    await inRollback(async () => {
      const id = await foto({ tag: [FIGLIO_A], programmata: '2030-01-01T09:00:00Z' })
      expect(await visibili(GEN_A)).not.toContain(id)
      expect(await pagina(GEN_A, FIGLIO_A)).toEqual({ ids: [null], totale: 0 })

      await db.query(`UPDATE public.galleria_media_v2 SET programmata_per = NULL, pubblicata_il = '2026-10-21T10:00:00Z' WHERE id = $1`, [id])
      expect(await visibili(GEN_A)).toContain(id)
      expect(await pagina(GEN_A, FIGLIO_A)).toEqual({ ids: [id], totale: 1 })
    })
  })

  prova('1b · programmata e ferma (trattenuta) resta nascosta anche con il figlio taggato e un broadcast', async () => {
    await inRollback(async () => {
      const taggata = await foto({ tag: [FIGLIO_A], programmata: '2020-01-01T09:00:00Z' })
      const broadcast = await foto({ broadcast: true, programmata: '2020-01-01T09:00:00Z' })
      await db.query(`UPDATE public.galleria_media_v2 SET trattenuta_il = now(), trattenuta_motivo = 'liberatoria' WHERE id = ANY($1::uuid[])`,
        [[taggata, broadcast]])
      const visti = await visibili(GEN_A)
      expect(visti).not.toContain(taggata)
      expect(visti).not.toContain(broadcast)
    })
  })

  prova('2 · un broadcast caricato il giorno prima dell\'ingresso e uscito il giorno dopo è visibile al bambino; senza pubblicata_il no', async () => {
    await inRollback(async () => {
      const uscito = await foto({ broadcast: true, il: '2026-10-09T12:00:00+02:00', pubblicata: '2026-10-11T12:00:00+02:00' })
      const soloCaricato = await foto({ broadcast: true, il: '2026-10-09T12:00:00+02:00' })
      const visti = await visibili(GEN_NUOVO)
      expect(visti).toContain(uscito)
      // Controllo negativo: il giorno conta (senza uscita vale il caricamento, prima dell'ingresso).
      expect(visti).not.toContain(soloCaricato)
      // Chi era già dentro vede il broadcast, uscito o no.
      const vistiA = await visibili(GEN_A)
      expect(vistiA).toContain(uscito)
      expect(vistiA).toContain(soloCaricato)
    })
  })

  prova('3 · la pagina ordina e filtra per il momento dell\'uscita: la foto uscita adesso sta prima di quella caricata dopo', async () => {
    await inRollback(async () => {
      // X: caricata il 18/10, uscita il 21/10. Y: caricata il 20/10, mai programmata.
      const x = await foto({ tag: [FIGLIO_A], il: '2026-10-18T12:00:00Z', pubblicata: '2026-10-21T10:00:00Z' })
      const y = await foto({ tag: [FIGLIO_A], il: '2026-10-20T11:00:00Z' })
      expect(await pagina(GEN_A, FIGLIO_A)).toEqual({ ids: [x, y], totale: 2 })

      // Il filtro del giorno dell'uscita la trova; quello del giorno del caricamento no.
      expect(await pagina(GEN_A, FIGLIO_A, { dal: '2026-10-21T00:00:00Z', al: '2026-10-21T23:59:59Z' }))
        .toEqual({ ids: [x], totale: 1 })
      expect(await pagina(GEN_A, FIGLIO_A, { dal: '2026-10-18T00:00:00Z', al: '2026-10-18T23:59:59Z' }))
        .toEqual({ ids: [null], totale: 0 })
    })
  })

  prova('le foto senza programmazione né uscita si comportano come prima (caricamento)', async () => {
    await inRollback(async () => {
      const vecchia = await foto({ tag: [FIGLIO_A], il: '2026-10-18T12:00:00Z' })
      const nuova = await foto({ tag: [FIGLIO_A], il: '2026-10-20T12:00:00Z' })
      expect(await pagina(GEN_A, FIGLIO_A)).toEqual({ ids: [nuova, vecchia], totale: 2 })
    })
  })

  prova('i permessi restano quelli di oggi: authenticated e anon no, service_role sì', async () => {
    const firme = [
      'public.media_visibili_genitore(uuid)',
      'public.galleria_pagina_genitore(uuid,uuid,timestamptz,timestamptz,integer,integer)',
    ]
    for (const firma of firme) {
      const r = await db.query<{ anon: boolean; auth: boolean; servizio: boolean }>(
        `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS auth,
                has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') AS servizio`, [firma])
      expect(r.rows[0], firma).toEqual({ anon: false, auth: false, servizio: true })
    }
  })
})

describe('le due funzioni sono copie fedeli di quelle di oggi, tranne le righe cambiate apposta', () => {
  const FILE_VISIBILI = '_anno_visibilita_genitore_funzioni.sql'
  const FILE_PAGINA = '_anno_galleria_pagina_genitore.sql'

  it('media_visibili_genitore: solo il CTE foto cambia (una riga in più, due giorno_roma con coalesce)', () => {
    const vecchio = funzione(migrazione(FILE_VISIBILI), 'media_visibili_genitore')
    const nuovo = funzione(sezione(testo, 6), 'media_visibili_genitore')

    // Le sostituzioni previste sono esattamente due, e nel nuovo non ne resta nessuna fuori posto.
    expect(vecchio.split('public.giorno_roma(m.created_at)')).toHaveLength(3)
    expect(nuovo).not.toContain('public.giorno_roma(m.created_at)')
    expect(nuovo.split('public.giorno_roma(coalesce(m.pubblicata_il, m.created_at))')).toHaveLength(3)

    const righe = normalizzato(nuovo).split('\n')
    const aggiunte = righe.filter((r) => r.includes('programmata_per'))
    expect(aggiunte.map((r) => r.trim())).toEqual(['AND m.programmata_per IS NULL'])
    const tornato = righe.filter((r) => !r.includes('programmata_per')).join('\n')
      .replaceAll('public.giorno_roma(coalesce(m.pubblicata_il, m.created_at))', 'public.giorno_roma(m.created_at)')
    expect(tornato).toBe(normalizzato(vecchio))

    // E la riga aggiunta sta nel CTE foto, accanto agli altri filtri della foto.
    expect(nuovo).toMatch(/AND m\.eliminato_il IS NULL\s+AND m\.programmata_per IS NULL/)
  })

  it('media_visibili_genitore: stessi permessi', () => {
    const vecchi = permessi(migrazione(FILE_VISIBILI), 'media_visibili_genitore')
    expect(vecchi).toContain('service_role')
    expect(permessi(sezione(testo, 6), 'media_visibili_genitore')).toBe(vecchi)
  })

  it('galleria_pagina_genitore: created_at diventa coalesce(pubblicata_il, created_at) in select, filtri e ordine', () => {
    const vecchio = funzione(migrazione(FILE_PAGINA), 'galleria_pagina_genitore')
    const nuovo = funzione(sezione(testo, 6), 'galleria_pagina_genitore')

    expect(nuovo).not.toMatch(/\b[gfp]\.created_at\b(?!\))/)
    const tornato = normalizzato(nuovo)
      .replaceAll('coalesce(g.pubblicata_il, g.created_at) AS quando', 'g.created_at')
      .replaceAll('coalesce(g.pubblicata_il, g.created_at)', 'g.created_at')
      .replaceAll('.quando', '.created_at')
    expect(tornato).toBe(normalizzato(vecchio))
  })

  it('galleria_pagina_genitore: stessi permessi', () => {
    const vecchi = permessi(migrazione(FILE_PAGINA), 'galleria_pagina_genitore')
    expect(vecchi).toContain('service_role')
    expect(permessi(sezione(testo, 6), 'galleria_pagina_genitore')).toBe(vecchi)
  })
})
