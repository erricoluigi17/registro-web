// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { migrazione } from '../lib/sql-da-migrazioni'

/**
 * TIMBRATURE DELLE INSEGNANTI · Task 2 (database).
 *
 * Esegue su un Postgres vero (PGlite) la migrazione `*_timbrature_insegnanti.sql`, intera. Lo schema attorno è
 * MINIMO e scritto a mano: `schools`, `utenti` e `app_log` con le sole colonne che la migrazione tocca.
 * Solo uuid inventati: il repository è pubblico.
 */

const SUFFISSO = '_timbrature_insegnanti.sql'

const SEDE = '11111111-1111-4111-8111-111111111111'
const SEDE_PROVA = 'e2e00000-0000-4000-8000-000000000001'
const MARIA = 'aaaaaaaa-0000-4000-8000-000000000001'
const ANNA = 'aaaaaaaa-0000-4000-8000-000000000002'
const SEGRETERIA = 'aaaaaaaa-0000-4000-8000-000000000009'

const TABELLE = [
  'timbrature_regole', 'timbrature_orari_sede', 'timbrature_schermi', 'turni_personale', 'timbrature_personale',
  'variazioni_personale', 'ritardi_decisioni', 'timbrature_chiusure', 'informative_personale_viste',
]

let db: PGlite

async function schema(): Promise<void> {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.schools (id uuid PRIMARY KEY);
    CREATE TABLE public.utenti (id uuid PRIMARY KEY);
    CREATE TABLE public.app_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      giorno date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
      livello text NOT NULL,
      evento text NOT NULL,
      sorgente text NOT NULL DEFAULT 'server',
      messaggio text NOT NULL,
      fingerprint text NOT NULL,
      occorrenze int NOT NULL DEFAULT 1,
      visto_l_ultima timestamptz NOT NULL DEFAULT now(),
      contesto jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE UNIQUE INDEX app_log_impronta_giorno_key ON public.app_log (fingerprint, giorno);
  `)
  await db.exec(migrazione(SUFFISSO))
}

async function righe<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}

const registra = (utente: string, verso: string, metodo = 'qr', sede = SEDE) =>
  righe<{ id: string, avvenuta_il: string, gia_registrata: boolean }>(
    'SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [utente, sede, verso, metodo])

/** Una timbratura già nel registro, `minuti` minuti fa (può essere anche molto indietro). */
async function inserisci(utente: string, verso: string, minutiFa: number, extra: { annulla?: string, soloAnnulla?: boolean, sede?: string } = {}): Promise<string> {
  const r = await righe<{ id: string }>(
    `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, avvenuta_il, metodo, registrata_da, motivo, annulla_id, solo_annulla)
     VALUES ($1, $2, $3, now() - make_interval(mins => $4), 'manuale', $5, 'dimenticata', $6, $7) RETURNING id`,
    [utente, extra.sede ?? SEDE, verso, minutiFa, SEGRETERIA, extra.annulla ?? null, extra.soloAnnulla ?? false])
  return r[0].id
}

/** Minuti trascorsi dalla mezzanotte di Roma: i test che tornano indietro di qualche minuto restano dentro lo stesso giorno. */
async function minutiDaMezzanotte(): Promise<number> {
  const r = await righe<{ m: number }>(
    `SELECT (extract(hour FROM now() AT TIME ZONE 'Europe/Rome') * 60 + extract(minute FROM now() AT TIME ZONE 'Europe/Rome'))::int AS m`)
  return r[0].m
}

async function errore(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

beforeAll(async () => {
  db = new PGlite()
  await schema()
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.exec(`
    DELETE FROM public.app_log;
    ALTER TABLE public.timbrature_personale DISABLE TRIGGER USER;
    ALTER TABLE public.ritardi_decisioni DISABLE TRIGGER USER;
    DELETE FROM public.timbrature_personale WHERE annulla_id IS NOT NULL;
    DELETE FROM public.timbrature_personale;
    DELETE FROM public.ritardi_decisioni;
    ALTER TABLE public.timbrature_personale ENABLE TRIGGER USER;
    ALTER TABLE public.ritardi_decisioni ENABLE TRIGGER USER;
    DELETE FROM public.variazioni_personale;
    DELETE FROM public.utenti;
    DELETE FROM public.schools;
    INSERT INTO public.schools (id) VALUES ('${SEDE}'), ('${SEDE_PROVA}');
    INSERT INTO public.utenti (id) VALUES ('${MARIA}'), ('${ANNA}'), ('${SEGRETERIA}');
  `)
})

describe('timbratura_registra', () => {
  it('una doppia chiamata ravvicinata dà una riga sola', async () => {
    const a = await registra(MARIA, 'entrata')
    const b = await registra(MARIA, 'entrata')
    expect(a[0].gia_registrata).toBe(false)
    expect(b[0].gia_registrata).toBe(true)
    expect(b[0].id).toBe(a[0].id)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(1)
  })

  it('entrata, uscita, rientro sono tre righe', async () => {
    await registra(MARIA, 'entrata')
    await registra(MARIA, 'uscita')
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(3)
  })

  it('lo stesso verso dopo 5 minuti è GIA_TIMBRATO', async () => {
    if ((await minutiDaMezzanotte()) < 10) return // a ridosso della mezzanotte di Roma «5 minuti fa» sarebbe ieri
    await inserisci(MARIA, 'entrata', 5)
    expect(await errore(registra(MARIA, 'entrata'))).toContain('GIA_TIMBRATO')
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(1)
  })

  it('un\'entrata ieri senza uscita non impedisce di entrare oggi', async () => {
    await inserisci(MARIA, 'entrata', 24 * 60)
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(2)
  })

  it('le persone non si pestano i piedi', async () => {
    await registra(MARIA, 'entrata')
    const r = await registra(ANNA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('con una catena di correzioni vale solo l\'ultima riga', async () => {
    if ((await minutiDaMezzanotte()) < 40) return
    const a = await inserisci(MARIA, 'entrata', 30)
    const b = await inserisci(MARIA, 'uscita', 20, { annulla: a })
    await inserisci(MARIA, 'entrata', 10, { annulla: b })
    // l'ultima valida è l'entrata C: un'altra entrata è GIA_TIMBRATO, un'uscita è ammessa
    expect(await errore(registra(MARIA, 'entrata'))).toContain('GIA_TIMBRATO')
    const u = await registra(MARIA, 'uscita')
    expect(u[0].gia_registrata).toBe(false)
  })

  it('una timbratura solo annullata non conta più', async () => {
    if ((await minutiDaMezzanotte()) < 40) return
    const a = await inserisci(MARIA, 'entrata', 30)
    await inserisci(MARIA, 'entrata', 20, { annulla: a, soloAnnulla: true })
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('rifiuta verso e metodo non ammessi (anche «manuale»)', async () => {
    expect(await errore(registra(MARIA, 'pausa'))).toContain('TIMBRATURA_NON_VALIDA')
    expect(await errore(registra(MARIA, 'entrata', 'manuale'))).toContain('TIMBRATURA_NON_VALIDA')
  })
})

describe('il registro non si modifica', () => {
  it('una modifica di riga è rifiutata', async () => {
    const id = await inserisci(MARIA, 'entrata', 1)
    expect(await errore(db.query('UPDATE public.timbrature_personale SET verso = $1 WHERE id = $2', ['uscita', id])))
      .toContain('TIMBRATURA_NON_MODIFICABILE')
  })

  it('una decisione non si modifica e non si cancella se recente', async () => {
    await db.query(
      `INSERT INTO public.ritardi_decisioni (utente_id, scuola_id, giorno, esito, decisa_da)
       VALUES ($1, $2, current_date, 'comunicato', $3)`, [MARIA, SEDE, SEGRETERIA])
    expect(await errore(db.query(`UPDATE public.ritardi_decisioni SET esito = 'non_comunicato'`)))
      .toContain('TIMBRATURA_NON_MODIFICABILE')
    expect(await errore(db.query('DELETE FROM public.ritardi_decisioni'))).toContain('TIMBRATURA_NON_CANCELLABILE')
  })

  it('la cancellazione di una riga recente è rifiutata', async () => {
    await inserisci(MARIA, 'entrata', 1)
    expect(await errore(db.query('DELETE FROM public.timbrature_personale'))).toContain('TIMBRATURA_NON_CANCELLABILE')
  })

  it('la sede di prova si cancella anche se recente; una riga vecchia anche', async () => {
    await inserisci(MARIA, 'entrata', 1, { sede: SEDE_PROVA })
    await inserisci(ANNA, 'entrata', 13 * 31 * 24 * 60)
    await db.query('DELETE FROM public.timbrature_personale')
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(0)
  })

  it('la correzione lascia leggibile l\'originale', async () => {
    const a = await inserisci(MARIA, 'entrata', 10)
    await inserisci(MARIA, 'entrata', 5, { annulla: a })
    const r = await righe<{ id: string }>('SELECT id FROM public.timbrature_personale WHERE id = $1', [a])
    expect(r).toHaveLength(1)
  })

  it('una seconda correzione della stessa riga è rifiutata', async () => {
    const a = await inserisci(MARIA, 'entrata', 10)
    await inserisci(MARIA, 'entrata', 5, { annulla: a })
    expect(await errore(inserisci(MARIA, 'entrata', 4, { annulla: a }))).toMatch(/unique|duplicate/i)
  })

  it('una timbratura manuale senza motivo è rifiutata, e un motivo senza «manuale» pure', async () => {
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da) VALUES ($1, $2, 'entrata', 'manuale', $3)`,
      [MARIA, SEDE, SEGRETERIA]))).toContain('timbrature_personale_manuale_chk')
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, motivo) VALUES ($1, $2, 'entrata', 'qr', 'dimenticata')`,
      [MARIA, SEDE]))).toContain('timbrature_personale_manuale_chk')
  })

  it('solo_annulla richiede annulla_id', async () => {
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, solo_annulla) VALUES ($1, $2, 'entrata', 'qr', true)`,
      [MARIA, SEDE]))).toContain('timbrature_personale_solo_annulla_chk')
  })
})

describe('chiusura ai ruoli del client', () => {
  it('anon e authenticated non hanno privilegi su nessuna delle nove tabelle, RLS attiva', async () => {
    for (const t of TABELLE) {
      for (const ruolo of ['anon', 'authenticated']) {
        for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          const r = await righe<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', [ruolo, `public.${t}`, p])
          expect(r[0].ok, `${ruolo} ${p} su ${t}`).toBe(false)
        }
      }
      const rls = await righe<{ relrowsecurity: boolean }>('SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass', [`public.${t}`])
      expect(rls[0].relrowsecurity, `RLS su ${t}`).toBe(true)
    }
    const pol = await righe('SELECT 1 FROM pg_policies WHERE schemaname = $1', ['public'])
    expect(pol).toHaveLength(0)
  })

  it('le funzioni le esegue solo il server', async () => {
    for (const f of ['timbratura_registra(uuid, uuid, text, text)', 'timbrature_pulizia()']) {
      for (const ruolo of ['anon', 'authenticated']) {
        const r = await righe<{ ok: boolean }>('SELECT has_function_privilege($1, $2::regprocedure, $3) AS ok', [ruolo, `public.${f}`, 'EXECUTE'])
        expect(r[0].ok, `${ruolo} su ${f}`).toBe(false)
      }
      const s = await righe<{ ok: boolean }>('SELECT has_function_privilege($1, $2::regprocedure, $3) AS ok', ['service_role', `public.${f}`, 'EXECUTE'])
      expect(s[0].ok).toBe(true)
    }
  })
})

describe('timbrature_pulizia', () => {
  it('toglie ciò che ha 13 mesi e lascia ciò che ne ha 11', async () => {
    const mesi = (n: number) => n * 31 * 24 * 60
    await inserisci(MARIA, 'entrata', mesi(13))
    await inserisci(ANNA, 'entrata', mesi(11))
    await db.query(
      `INSERT INTO public.ritardi_decisioni (utente_id, scuola_id, giorno, esito, decisa_da) VALUES
         ($1, $2, current_date - 400, 'comunicato', $3), ($1, $2, current_date - 330, 'comunicato', $3)`,
      [MARIA, SEDE, SEGRETERIA])
    await db.query(
      `INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, registrata_da) VALUES
         ($1, $2, 'assenza', current_date - 405, current_date - 400, $3), ($1, $2, 'assenza', current_date - 405, current_date - 330, $3)`,
      [MARIA, SEDE, SEGRETERIA])

    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia).toEqual({ timbrature: 1, decisioni: 1, variazioni: 1 })
    const resta = await righe<{ utente_id: string }>('SELECT utente_id FROM public.timbrature_personale')
    expect(resta.map((r) => r.utente_id)).toEqual([ANNA])
    expect(await righe('SELECT 1 FROM public.ritardi_decisioni')).toHaveLength(1)
    expect(await righe('SELECT 1 FROM public.variazioni_personale')).toHaveLength(1)

    const log = await righe<{ contesto: { campi: Record<string, unknown> } }>(
      `SELECT contesto FROM public.app_log WHERE fingerprint = 'timbrature-pulizia'`)
    expect(log).toHaveLength(1)
    expect(log[0].contesto.campi).toMatchObject({ timbrature: 1, decisioni: 1, variazioni: 1 })
  })

  it('rispetta il legame annulla_id: una riga vecchia indicata da una recente resta', async () => {
    const vecchia = await inserisci(MARIA, 'entrata', 13 * 31 * 24 * 60)
    const mezzana = await inserisci(MARIA, 'uscita', 13 * 31 * 24 * 60 - 5, { annulla: vecchia })
    await inserisci(MARIA, 'entrata', 11 * 31 * 24 * 60, { annulla: mezzana })
    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia.timbrature).toBe(0)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(3)
  })

  it('una catena tutta vecchia sparisce insieme', async () => {
    const a = await inserisci(MARIA, 'entrata', 13 * 31 * 24 * 60)
    await inserisci(MARIA, 'uscita', 13 * 31 * 24 * 60 - 5, { annulla: a })
    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia.timbrature).toBe(2)
  })
})
