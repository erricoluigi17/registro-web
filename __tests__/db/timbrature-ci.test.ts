// @vitest-environment node

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { migrazione } from '../lib/sql-da-migrazioni'

/**
 * La migrazione delle timbrature va al database della CI COSÌ COM'È (workflow «DB migrate (CI)»)? Qui si esegue, intera, su
 * un Postgres vero con la forma della CI: `schools` e `utenti` ci sono; NON ci sono `app_log` (la usa solo la pulizia dei 12
 * mesi, in un blocco che inghiotte l'errore, e che la CI non lancia: manca `pg_cron`) e nessuna estensione. Tutto in un colpo solo e DUE volte,
 * perché il workflow si può rilanciare.
 *
 * Esito (16/12/2026): la migrazione NON ha bisogno di una copia ridotta in `supabase/ci/`: ogni oggetto è creato con
 * `IF NOT EXISTS`, `OR REPLACE` o `DROP … IF EXISTS`, e i corpi delle funzioni che citano `app_log` si risolvono solo
 * quando girano. Se un giorno la migrazione cita un oggetto che la CI non ha FUORI dai corpi (una chiave esterna, un
 * indice su una tabella assente, un'estensione), questo test diventa rosso e allora serve `supabase/ci/timbrature_solo_ci.sql`
 * con un test di confronto come `galleria-programmata-ci.test.ts`.
 *
 * Solo uuid inventati: il repository è pubblico.
 */
const SEDE = '11111111-1111-4111-8111-111111111111'
const MARIA = 'aaaaaaaa-0000-4000-8000-000000000001'
const SQL = migrazione('_timbrature_insegnanti.sql')

const TABELLE = [
  'timbrature_regole', 'timbrature_orari_sede', 'timbrature_schermi', 'turni_personale', 'timbrature_personale',
  'variazioni_personale', 'ritardi_decisioni', 'timbrature_chiusure', 'informative_personale_viste',
]
const FUNZIONI = ['timbratura_registra', 'assenza_accorcia', 'timbrature_pulizia']

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.schools (id uuid PRIMARY KEY);
    CREATE TABLE public.utenti (id uuid PRIMARY KEY);
    INSERT INTO public.schools (id) VALUES ('${SEDE}');
    INSERT INTO public.utenti (id) VALUES ('${MARIA}');
  `)
})

afterAll(async () => {
  await db.close()
})

describe('la migrazione delle timbrature sul database della CI', () => {
  it('si applica a un database senza app_log né pg_cron, e si può rilanciare', async () => {
    await db.exec(SQL)
    await db.exec(SQL)
    const t = await db.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1)`, [TABELLE])
    expect(t.rows.map((r) => r.tablename).sort()).toEqual([...TABELLE].sort())
    const f = await db.query<{ proname: string }>(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = ANY($1)`, [FUNZIONI])
    expect(f.rows.map((r) => r.proname).sort()).toEqual([...FUNZIONI].sort())
  })

  it('la timbratura nasce davvero, e un doppio tocco ravvicinato dà una riga sola', async () => {
    const a = await db.query<{ id: string; gia_registrata: boolean }>('SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [MARIA, SEDE, 'entrata', 'cifre'])
    const b = await db.query<{ id: string; gia_registrata: boolean }>('SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [MARIA, SEDE, 'entrata', 'cifre'])
    expect(a.rows[0].gia_registrata).toBe(false)
    expect(b.rows[0]).toMatchObject({ id: a.rows[0].id, gia_registrata: true })
  })

  it('la pulizia dei 12 mesi gira anche senza app_log: la riga di log è in un blocco che inghiotte l’errore', async () => {
    const r = await db.query('SELECT public.timbrature_pulizia() AS esito')
    expect(r.rows).toHaveLength(1)
  })
})
