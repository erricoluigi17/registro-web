// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione, senzaCommentiSql } from '../lib/sql-da-migrazioni'

/**
 * TIMBRATURE DELLE INSEGNANTI · Compito 9A · `demo_ripristina_timbrature`.
 *
 * Esegue su PGlite la migrazione delle timbrature e quella che riporta la sede di prova alla partenza. La guardia
 * `demo_i_guardia` è quella VERA, ritagliata dalla sua migrazione. Solo uuid inventati: il repository è pubblico.
 */

const SUFFISSO_TIMBRATURE = '_timbrature_insegnanti.sql'
const SUFFISSO_DEMO = '_demo_ripristina_timbrature.sql'
const SUFFISSO_GUARDIA = '_demo_funzioni_ripristino.sql'

const PROVA = 'e2e00000-0000-4000-8000-000000000001'
const ALTRA_PROVA = 'e2e00000-0000-4000-8000-000000000002'
const VERA = '11111111-1111-4111-8111-111111111111'

const U_PROVA = 'aaaaaaaa-0000-4000-8000-000000000001'
const U_PROVA2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const U_ALTRA = 'aaaaaaaa-0000-4000-8000-000000000003'
const U_VERA = 'aaaaaaaa-0000-4000-8000-000000000004'
const SEGRETERIA = 'aaaaaaaa-0000-4000-8000-000000000009'

const TABELLE_CON_SEDE = [
  'timbrature_regole', 'timbrature_orari_sede', 'timbrature_schermi', 'turni_personale', 'timbrature_personale',
  'variazioni_personale', 'ritardi_decisioni', 'timbrature_chiusure',
]

let db: PGlite

async function righe<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
const conta = async (tabella: string, dove = 'true', params: unknown[] = []) =>
  Number((await righe<{ n: string }>(`SELECT count(*)::int AS n FROM public.${tabella} WHERE ${dove}`, params))[0].n)

/** Una riga in ognuna delle nove tabelle per la sede `s` e la persona `u` (con una correzione e una decisione). */
async function popola(s: string, u: string, imp: string): Promise<void> {
  await db.exec(`
    INSERT INTO public.timbrature_regole (scuola_id, attiva, attiva_dal) VALUES ('${s}', true, current_date);
    INSERT INTO public.timbrature_orari_sede (scuola_id, dal) VALUES ('${s}', current_date);
    INSERT INTO public.timbrature_schermi (scuola_id, impronta, segreto) VALUES ('${s}', '${imp}', 'segreto-finto');
    INSERT INTO public.turni_personale (utente_id, scuola_id, giorno_settimana, inizio, fine, dal)
      VALUES ('${u}', '${s}', 1, '09:00', '17:00', current_date);
    INSERT INTO public.timbrature_personale (id, utente_id, scuola_id, verso, metodo)
      VALUES ('00000000-0000-4000-8000-0000000000a${imp}', '${u}', '${s}', 'entrata', 'qr');
    INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, ora)
      VALUES ('${u}', '${s}', 'entrata_concordata', current_date, current_date, '09:00');
    INSERT INTO public.ritardi_decisioni (utente_id, scuola_id, giorno, esito, decisa_da)
      VALUES ('${u}', '${s}', current_date, 'comunicato', '${SEGRETERIA}');
    INSERT INTO public.timbrature_chiusure (scuola_id, dal, al) VALUES ('${s}', current_date, current_date);
    INSERT INTO public.informative_personale_viste (utente_id, versione) VALUES ('${u}', '2026-12');
    INSERT INTO public.notifiche (utente_id, tipo, titolo, entita_tipo, entita_id) VALUES
      ('${u}', 'timbrature_promemoria', 'x', 'timbrature', '${s}'),
      ('${u}', 'timbrature_nessuna', 'x', 'timbrature', '${s}'),
      ('${u}', 'avviso_generico', 'x', 'timbrature', '${s}'),
      ('${u}', 'timbratureXpromemoria', 'x', 'timbrature', '${s}');
  `)
  // La correzione punta alla riga di prima: la catena `annulla_id` è ciò che rende la cancellazione delicata.
  await db.exec(`
    INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da, motivo, annulla_id)
      VALUES ('${u}', '${s}', 'entrata', 'manuale', '${SEGRETERIA}', 'dimenticata',
              '00000000-0000-4000-8000-0000000000a${imp}');
  `)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE TABLE public.schools (id uuid PRIMARY KEY);
    CREATE TABLE public.utenti (id uuid PRIMARY KEY, scuola_id uuid);
    CREATE TABLE public.app_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      giorno date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
      scuola_id uuid, livello text NOT NULL, evento text NOT NULL, sorgente text NOT NULL DEFAULT 'server',
      messaggio text NOT NULL, fingerprint text NOT NULL, occorrenze int NOT NULL DEFAULT 1,
      visto_l_ultima timestamptz NOT NULL DEFAULT now(), contesto jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE UNIQUE INDEX app_log_impronta_giorno_key ON public.app_log (fingerprint, giorno);
    -- notifiche non ha scuola_id: la sede di un avviso delle timbrature sta in entita_id.
    CREATE TABLE public.notifiche (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), utente_id uuid NOT NULL, tipo text NOT NULL, titolo text NOT NULL,
      entita_tipo text, entita_id uuid, creato_il timestamptz DEFAULT now()
    );
  `)
  await db.exec(migrazione(SUFFISSO_TIMBRATURE))
  await db.exec(funzione(migrazione(SUFFISSO_GUARDIA), 'demo_i_guardia'))
  await db.exec(migrazione(SUFFISSO_DEMO))
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  // I trigger del registro lasciano cancellare le righe delle sedi di prova; per la sede vera si toglie il trigger
  // solo in questo database di prova, per poterla ripulire fra un caso e l'altro.
  await db.exec(`
    ALTER TABLE public.timbrature_personale DISABLE TRIGGER timbrature_personale_cancella_solo_vecchie;
    ALTER TABLE public.ritardi_decisioni DISABLE TRIGGER ritardi_decisioni_cancella_solo_vecchie;
    DELETE FROM public.timbrature_personale WHERE annulla_id IS NOT NULL;
    DELETE FROM public.timbrature_personale;
    DELETE FROM public.ritardi_decisioni; DELETE FROM public.variazioni_personale;
    DELETE FROM public.timbrature_chiusure; DELETE FROM public.turni_personale;
    DELETE FROM public.timbrature_orari_sede; DELETE FROM public.timbrature_schermi;
    DELETE FROM public.timbrature_regole; DELETE FROM public.informative_personale_viste;
    ALTER TABLE public.timbrature_personale ENABLE TRIGGER timbrature_personale_cancella_solo_vecchie;
    ALTER TABLE public.ritardi_decisioni ENABLE TRIGGER ritardi_decisioni_cancella_solo_vecchie;
    DELETE FROM public.notifiche; DELETE FROM public.app_log; DELETE FROM public.utenti; DELETE FROM public.schools;
    INSERT INTO public.schools (id) VALUES ('${PROVA}'), ('${ALTRA_PROVA}'), ('${VERA}');
    INSERT INTO public.utenti (id, scuola_id) VALUES
      ('${U_PROVA}', '${PROVA}'), ('${U_PROVA2}', '${PROVA}'), ('${U_ALTRA}', '${ALTRA_PROVA}'),
      ('${U_VERA}', '${VERA}'), ('${SEGRETERIA}', '${PROVA}');
  `)
  await popola(PROVA, U_PROVA, '1')
  await popola(ALTRA_PROVA, U_ALTRA, '2')
  await popola(VERA, U_VERA, '3')
})

const chiama = (sede: string, secco?: boolean) =>
  secco === undefined
    ? db.query<{ r: Record<string, number> }>('SELECT public.demo_ripristina_timbrature($1::uuid) AS r', [sede])
    : db.query<{ r: Record<string, number> }>('SELECT public.demo_ripristina_timbrature($1::uuid, $2) AS r', [sede, secco])

describe('demo_ripristina_timbrature', () => {
  it('sede di prova: toglie le righe di tutte le tabelle, correzioni e decisioni comprese', async () => {
    const { rows } = await chiama(PROVA, false)
    for (const t of TABELLE_CON_SEDE) expect(await conta(t, 'scuola_id = $1', [PROVA]), t).toBe(0)
    expect(await conta('informative_personale_viste', 'utente_id = $1', [U_PROVA])).toBe(0)
    // Il conteggio per tabella: 2 timbrature (la riga e la sua correzione), 1 per ogni altra.
    expect(rows[0].r).toMatchObject({
      timbrature_personale: 2, ritardi_decisioni: 1, variazioni_personale: 1, timbrature_regole: 1,
      timbrature_schermi: 1, turni_personale: 1, timbrature_chiusure: 1, timbrature_orari_sede: 1,
      informative_personale_viste: 1, notifiche: 2,
    })
  })

  it('sede vera: rifiutata, e le sue righe restano tutte', async () => {
    await expect(chiama(VERA, false)).rejects.toThrow(/DEMO_SEDE_NON_DI_PROVA/)
    for (const t of TABELLE_CON_SEDE) expect(await conta(t, 'scuola_id = $1', [VERA]), t).toBeGreaterThan(0)
    expect(await conta('timbrature_personale', 'scuola_id = $1', [VERA])).toBe(2)
    expect(await conta('informative_personale_viste', 'utente_id = $1', [U_VERA])).toBe(1)
    await expect(chiama(PROVA.replace('e2e00000', 'e2e0000f'), false)).rejects.toThrow(/DEMO_SEDE_NON_DI_PROVA/)
    await expect(db.query('SELECT public.demo_ripristina_timbrature(NULL, false)')).rejects.toThrow(/DEMO_SEDE_NON_DI_PROVA/)
  })

  it('un\'altra sede di prova resta intatta', async () => {
    await chiama(PROVA, false)
    for (const t of TABELLE_CON_SEDE) expect(await conta(t, 'scuola_id = $1', [ALTRA_PROVA]), t).toBeGreaterThan(0)
    expect(await conta('timbrature_personale', 'scuola_id = $1', [ALTRA_PROVA])).toBe(2)
    expect(await conta('informative_personale_viste', 'utente_id = $1', [U_ALTRA])).toBe(1)
  })

  it('a secco (è il default) non cambia niente e alza DEMO_PROVA_A_SECCO col riassunto', async () => {
    const prima = await conta('timbrature_personale')
    await expect(chiama(PROVA)).rejects.toThrow(/DEMO_PROVA_A_SECCO/)
    await expect(chiama(PROVA, true)).rejects.toThrow(/timbrature_personale/)
    expect(await conta('timbrature_personale')).toBe(prima)
    for (const t of TABELLE_CON_SEDE) expect(await conta(t, 'scuola_id = $1', [PROVA]), t).toBeGreaterThan(0)
    expect(await conta('informative_personale_viste', 'utente_id = $1', [U_PROVA])).toBe(1)
  })

  it('le presa visione si tolgono solo alle persone della sede di prova', async () => {
    await db.exec(`INSERT INTO public.informative_personale_viste (utente_id, versione) VALUES ('${U_PROVA2}', '2026-12')`)
    await chiama(PROVA, false)
    expect(await conta('informative_personale_viste', 'utente_id IN ($1, $2)', [U_PROVA, U_PROVA2])).toBe(0)
    expect(await conta('informative_personale_viste')).toBe(2) // altra prova + sede vera
  })

  it('un errore non resta muto: una riga di un\'altra sede che punta a una da togliere ferma tutto', async () => {
    // La stessa persona timbra in un'altra sede e corregge una timbratura della sede di prova: la chiave esterna
    // impedisce di togliere l'originale. L'errore esce intero e la funzione non toglie niente.
    const [orig] = await righe<{ id: string }>(
      'SELECT id FROM public.timbrature_personale WHERE scuola_id = $1 AND annulla_id IS NULL', [PROVA])
    await db.exec(`DELETE FROM public.timbrature_personale WHERE scuola_id = '${PROVA}' AND annulla_id IS NOT NULL`)
    await db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da, motivo, annulla_id)
       VALUES ($1, $2, 'entrata', 'manuale', $3, 'dimenticata', $4)`, [U_PROVA, VERA, SEGRETERIA, orig.id])
    await expect(chiama(PROVA, false)).rejects.toThrow(/violates foreign key|23503/)
    expect(await conta('timbrature_personale', 'scuola_id = $1', [PROVA])).toBe(1)
    expect(await conta('timbrature_regole', 'scuola_id = $1', [PROVA])).toBe(1)
    // Anche ciò che la funzione aveva già tolto PRIMA dell'errore (decisioni, variazioni) è tornato: tutto o niente.
    expect(await conta('ritardi_decisioni', 'scuola_id = $1', [PROVA])).toBe(1)
    expect(await conta('variazioni_personale', 'scuola_id = $1', [PROVA])).toBe(1)
    expect(await conta('notifiche', 'entita_id = $1', [PROVA])).toBe(4)
    expect(await conta('app_log')).toBe(0)
  })

  it('le notifiche: toglie solo i tipi timbrature_* della sede di prova, mai quelle di un\'altra sede o di un altro tipo', async () => {
    await chiama(PROVA, false)
    expect(await conta('notifiche', "entita_id = $1 AND tipo LIKE 'timbrature\\_%'", [PROVA])).toBe(0)
    // Restano: l'altro tipo e il tipo con la lettera al posto del trattino basso (il `_` del LIKE non è un carattere qualsiasi).
    expect(await conta('notifiche', 'entita_id = $1', [PROVA])).toBe(2)
    expect(await conta('notifiche', 'entita_id = $1', [ALTRA_PROVA])).toBe(4)
    expect(await conta('notifiche', 'entita_id = $1', [VERA])).toBe(4)
  })

  it('un avviso di una sede vera con lo stesso tipo non rientra mai, nemmeno se punta alla sede di prova per un altro tipo di entita', async () => {
    await db.exec(`INSERT INTO public.notifiche (utente_id, tipo, titolo, entita_tipo, entita_id)
                   VALUES ('${U_VERA}', 'timbrature_promemoria', 'x', 'altro', '${PROVA}')`)
    await chiama(PROVA, false)
    expect(await conta('notifiche', "entita_tipo = 'altro'")).toBe(1)
    await expect(chiama(VERA, false)).rejects.toThrow(/DEMO_SEDE_NON_DI_PROVA/)
    expect(await conta('notifiche', 'entita_id = $1', [VERA])).toBe(4)
  })

  it('il successo scrive una riga di log con sede, operazione ed esito; a secco e rifiuti no', async () => {
    await expect(chiama(PROVA)).rejects.toThrow(/DEMO_PROVA_A_SECCO/)
    await expect(chiama(VERA, false)).rejects.toThrow(/DEMO_SEDE_NON_DI_PROVA/)
    expect(await conta('app_log')).toBe(0)
    await chiama(PROVA, false)
    const [riga] = await righe<{ scuola_id: string, contesto: { campi: Record<string, unknown> } }>('SELECT scuola_id, contesto FROM public.app_log')
    expect(riga.scuola_id).toBe(PROVA)
    expect(riga.contesto.campi).toMatchObject({ operazione: 'demo-ripristina-timbrature', esito: 'ok', timbrature_personale: 2, notifiche: 2 })
    expect(JSON.stringify(riga.contesto)).not.toContain(U_PROVA)
  })

  it('p_prova_a_secco nullo vale a secco', async () => {
    await expect(chiama(PROVA, null as unknown as boolean)).rejects.toThrow(/DEMO_PROVA_A_SECCO/)
    expect(await conta('timbrature_personale', 'scuola_id = $1', [PROVA])).toBe(2)
    expect(await conta('notifiche', 'entita_id = $1', [PROVA])).toBe(4)
  })

  it('la sede vera resta intatta dopo una chiamata riuscita sulla sede di prova (conteggio per conteggio)', async () => {
    const prima: number[] = []
    for (const t of TABELLE_CON_SEDE) prima.push(await conta(t, 'scuola_id = $1', [VERA]))
    const notifichePrima = await conta('notifiche', 'entita_id = $1', [VERA])
    await chiama(PROVA, false)
    const dopo: number[] = []
    for (const t of TABELLE_CON_SEDE) dopo.push(await conta(t, 'scuola_id = $1', [VERA]))
    expect(dopo).toEqual(prima)
    expect(await conta('notifiche', 'entita_id = $1', [VERA])).toBe(notifichePrima)
    expect(await conta('informative_personale_viste', 'utente_id = $1', [U_VERA])).toBe(1)
  })

  it('anon e authenticated non la possono chiamare; solo service_role', async () => {
    for (const ruolo of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${ruolo}`)
      const esito = await chiama(PROVA, false).then(() => 'ok', (e: Error) => e.message)
      await db.exec('RESET ROLE')
      expect(esito, ruolo).toMatch(/permission denied/i)
    }
    await db.exec('SET ROLE service_role')
    const esito = await chiama(PROVA, true).then(() => 'ok', (e: Error) => e.message)
    await db.exec('RESET ROLE')
    expect(esito).toMatch(/DEMO_PROVA_A_SECCO/)
  })

  it('lo SQL: SECURITY DEFINER, search_path fisso, guardia alla prima istruzione, filtri per sede, nessun TRUNCATE', () => {
    const sql = senzaCommentiSql(migrazione(SUFFISSO_DEMO))
    const corpo = funzione(sql, 'demo_ripristina_timbrature')
    expect(corpo).toMatch(/SECURITY DEFINER/)
    expect(corpo).toMatch(/SET search_path = public, pg_temp/)
    expect(corpo.replace(/\s+/g, ' ')).toMatch(/BEGIN PERFORM public\.demo_i_guardia\(p_scuola\);/)
    expect(sql).not.toMatch(/TRUNCATE/i)
    expect(sql).not.toMatch(/DELETE FROM public\.\w+;/i)
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.demo_ripristina_timbrature\(uuid, boolean\) FROM PUBLIC, anon, authenticated/)
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.demo_ripristina_timbrature\(uuid, boolean\) TO service_role/)
  })
})
