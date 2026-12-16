// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione, normalizzato, senzaCommentiSql } from './sql-da-migrazioni'

/**
 * TIMBRATURE · IL GIRO SQL CHE CHIAMA IL SERVER SOLO SE C'È LAVORO (Task 7).
 *
 * Il job `timbrature-controllo` gira ogni 5 minuti: senza il filtro chiamerebbe `/api/timbrature/controllo/cron` 288 volte al
 * giorno, di notte e la domenica comprese. `timbrature_controllo_tick(p_adesso)` lo chiama solo se a Roma è un giorno da
 * lunedì a sabato, fra le 6:30 e le 19:30, e c'è una sede con le timbrature accese e non chiusa oggi. `p_adesso` esiste per
 * provarlo con l'orologio finto: il job lo chiama senza argomenti.
 *
 * Banco: copia di `galleria-programmate-tick-sql.test.ts`. Schema MINIMO (solo le colonne che la funzione legge);
 * `cron_http_post` è finto ma ha la firma vera, e `cron_config` è il Vault finto.
 */

const NUOVA = migrazione('_timbrature_cron.sql')
const SEDE_A = '11111111-1111-4111-8111-111111111111'
const SEDE_B = '22222222-2222-4222-8222-222222222222'

let db: PGlite

async function schema(): Promise<void> {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;

    CREATE TABLE public.app_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      creato_il timestamptz NOT NULL DEFAULT now(),
      giorno date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
      livello text NOT NULL CHECK (livello IN ('info','warn','error')),
      evento text NOT NULL,
      sorgente text NOT NULL DEFAULT 'server',
      messaggio text NOT NULL,
      fingerprint text NOT NULL,
      occorrenze int NOT NULL DEFAULT 1,
      visto_l_ultima timestamptz NOT NULL DEFAULT now(),
      contesto jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE UNIQUE INDEX app_log_impronta_giorno_key ON public.app_log (fingerprint, giorno);

    CREATE TABLE public.timbrature_regole (
      scuola_id uuid PRIMARY KEY,
      attiva boolean NOT NULL DEFAULT false,
      attiva_dal date
    );
    CREATE TABLE public.timbrature_chiusure (scuola_id uuid NOT NULL, dal date NOT NULL, al date NOT NULL, annullata_il timestamptz);

    CREATE TABLE public.chiamate_finte (job text, percorso text, timeout_ms integer, segreto text);
    CREATE TABLE public.guasto_finto (attivo boolean);
    CREATE FUNCTION public.cron_http_post(
      job text,
      url text,
      body jsonb DEFAULT '{}'::jsonb,
      params jsonb DEFAULT '{}'::jsonb,
      headers jsonb DEFAULT '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds integer DEFAULT 5000
    ) RETURNS bigint LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM public.guasto_finto) THEN
        RAISE EXCEPTION 'pg_net finto: coda piena' USING ERRCODE = 'XX000';
      END IF;
      INSERT INTO public.chiamate_finte VALUES (
        cron_http_post.job,
        substring(cron_http_post.url FROM '^https?://[^/]+(/[^?#]*)'),
        cron_http_post.timeout_milliseconds,
        cron_http_post.headers->>'x-cron-secret'
      );
      RETURN 1;
    END $$;
    CREATE FUNCTION public.cron_config(k text) RETURNS text LANGUAGE sql AS $$
      SELECT CASE k WHEN 'app.push_dispatch_url' THEN 'https://esempio.test/api/push/dispatch'
                    WHEN 'app.cron_secret' THEN 'segreto-finto' END
    $$;
  `)
}

/** `quando` è un istante UTC ISO; la funzione lo legge a Roma. */
async function tick(quando?: string): Promise<void> {
  if (quando === undefined) await db.exec('SELECT public.timbrature_controllo_tick()')
  else await db.query('SELECT public.timbrature_controllo_tick($1::timestamptz)', [quando])
}

async function chiamate(): Promise<{ job: string; percorso: string; timeout_ms: number }[]> {
  return (await db.query<{ job: string; percorso: string; timeout_ms: number }>(
    'SELECT job, percorso, timeout_ms FROM public.chiamate_finte',
  )).rows
}

async function sede(id: string, o: { attiva?: boolean; dal?: string | null } = {}): Promise<void> {
  await db.query('INSERT INTO public.timbrature_regole (scuola_id, attiva, attiva_dal) VALUES ($1, $2, $3)', [
    id, o.attiva ?? true, o.dal ?? null,
  ])
}
async function chiusa(id: string, dal: string, al: string): Promise<void> {
  await db.query('INSERT INTO public.timbrature_chiusure (scuola_id, dal, al) VALUES ($1, $2, $3)', [id, dal, al])
}

// Lunedì 14 dicembre 2026, ora solare: Roma = UTC+1. D'estate (CEST) Roma = UTC+2.
const LUNEDI_8 = '2026-12-14T07:00:00Z'
const ATTESA = [{ job: 'timbrature-controllo', percorso: '/api/timbrature/controllo/cron', timeout_ms: 300000 }]

beforeAll(async () => {
  db = new PGlite()
  await schema()
  await db.exec(NUOVA)
  await db.exec(NUOVA) // la seconda volta è la prova dell'idempotenza
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.exec('TRUNCATE public.chiamate_finte, public.guasto_finto, public.timbrature_regole, public.timbrature_chiusure, public.app_log')
})

describe('timbrature_controllo_tick: il giorno e l’ora di Roma', () => {
  it('lunedì alle 8 con una sede accesa: una chiamata, col percorso, il timeout e il segreto del Vault', async () => {
    await sede(SEDE_A)
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual(ATTESA)
    expect((await db.query('SELECT segreto FROM public.chiamate_finte')).rows).toEqual([{ segreto: 'segreto-finto' }])
  })

  it('i confini: 6:29 no, 6:30 sì, 19:30 sì, 19:31 no (ora di Roma, non UTC)', async () => {
    await sede(SEDE_A)
    const prova = async (quando: string) => {
      await db.exec('TRUNCATE public.chiamate_finte')
      await tick(quando)
      return (await chiamate()).length
    }
    expect(await prova('2026-12-14T05:29:00Z')).toBe(0)
    expect(await prova('2026-12-14T05:30:00Z')).toBe(1)
    expect(await prova('2026-12-14T18:30:00Z')).toBe(1)
    expect(await prova('2026-12-14T18:30:59.999Z')).toBe(1) // il giro delle 19:30 non salta per via dei secondi e dei millisecondi
    expect(await prova('2026-12-14T18:31:00Z')).toBe(0)
  })

  it('l’ora legale sposta il confine: in estate le 6:30 di Roma sono le 4:30 UTC', async () => {
    await sede(SEDE_A)
    await tick('2027-07-12T04:29:00Z') // lunedì, 6:29 a Roma
    expect(await chiamate()).toEqual([])
    await tick('2027-07-12T04:30:00Z')
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('di notte: nessuna chiamata', async () => {
    await sede(SEDE_A)
    await tick('2026-12-14T02:00:00Z')
    expect(await chiamate()).toEqual([])
  })

  it('il sabato sì, la domenica no', async () => {
    await sede(SEDE_A)
    await tick('2026-12-13T09:00:00Z') // domenica
    expect(await chiamate()).toEqual([])
    await tick('2026-12-12T09:00:00Z') // sabato
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('il giorno è quello di Roma: lunedì 00:30 a Roma è ancora domenica sera in UTC, ma comunque di notte', async () => {
    await sede(SEDE_A)
    await tick('2026-12-13T23:30:00Z')
    expect(await chiamate()).toEqual([])
  })

  it('senza argomento usa now(): non solleva (qualunque ora sia)', async () => {
    await sede(SEDE_A)
    await expect(tick()).resolves.toBeUndefined()
  })
})

describe('timbrature_controllo_tick: le sedi', () => {
  it('nessuna sede: nessuna chiamata', async () => {
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual([])
  })

  it('sede non accesa: nessuna chiamata', async () => {
    await sede(SEDE_A, { attiva: false })
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual([])
  })

  it('accesa da domani: nessuna chiamata; accesa da oggi: sì', async () => {
    await sede(SEDE_A, { dal: '2026-12-15' })
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual([])
    await db.exec(`UPDATE public.timbrature_regole SET attiva_dal = '2026-12-14'`)
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('chiusa oggi: nessuna chiamata; chiusa solo ieri: sì', async () => {
    await sede(SEDE_A)
    await chiusa(SEDE_A, '2026-12-14', '2026-12-14')
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual([])
    await db.exec('TRUNCATE public.timbrature_chiusure')
    await chiusa(SEDE_A, '2026-12-08', '2026-12-13')
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('una chiusura ANNULLATA non ferma il giro', async () => {
    await sede(SEDE_A)
    await db.query('INSERT INTO public.timbrature_chiusure (scuola_id, dal, al, annullata_il) VALUES ($1, $2, $3, now())', [SEDE_A, '2026-12-14', '2026-12-14'])
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('una sede chiusa e una aperta: una chiamata sola; tutte chiuse: nessuna', async () => {
    await sede(SEDE_A)
    await sede(SEDE_B)
    await chiusa(SEDE_A, '2026-12-14', '2026-12-18')
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual(ATTESA)
    await db.exec('TRUNCATE public.chiamate_finte')
    await chiusa(SEDE_B, '2026-12-10', '2026-12-14')
    await tick(LUNEDI_8)
    expect(await chiamate()).toEqual([])
  })
})

describe('timbrature_controllo_tick: i guasti', () => {
  it('configurazione assente: con lavoro nessuna chiamata e una riga error, senza lavoro niente', async () => {
    await sede(SEDE_A)
    await db.exec('BEGIN')
    try {
      await db.exec(`CREATE OR REPLACE FUNCTION public.cron_config(k text) RETURNS text LANGUAGE sql AS 'SELECT NULL::text'`)
      const righe = async () => (await db.query<{ livello: string; campi: Record<string, unknown> }>(
        `SELECT livello, contesto->'campi' AS campi FROM public.app_log WHERE fingerprint = 'timbrature-controllo-cron-config-assente'`,
      )).rows
      await tick('2026-12-13T09:00:00Z') // domenica: nessun lavoro
      expect(await righe()).toEqual([])
      await tick(LUNEDI_8)
      expect(await chiamate()).toEqual([])
      expect(await righe()).toEqual([{ livello: 'error', campi: { operazione: 'timbrature-controllo', esito: 'configurazione-assente' } }])
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it('la chiamata che fallisce non solleva fuori dalla funzione, e conta in app_log', async () => {
    await sede(SEDE_A)
    await db.exec('INSERT INTO public.guasto_finto VALUES (true)')
    await tick(LUNEDI_8)
    await tick(LUNEDI_8)
    const { rows } = await db.query<{ livello: string; occorrenze: number; campi: Record<string, unknown> }>(
      `SELECT livello, occorrenze, contesto->'campi' AS campi FROM public.app_log WHERE fingerprint = 'cron:timbrature-controllo:chiamata-fallita'`,
    )
    expect(rows).toEqual([{ livello: 'error', occorrenze: 2, campi: { operazione: 'timbrature-controllo', esito: 'chiamata-fallita', sqlstate: 'XX000' } }])
  })

  it('i log dell’SQL non usano chiavi che la redazione oscura (niente `job`)', () => {
    const corpo = senzaCommentiSql(funzione(NUOVA, 'timbrature_controllo_tick'))
    const chiavi = [...corpo.matchAll(/'([a-z_]+)'\s*,/g)].map((m) => m[1])
    expect(chiavi).toContain('operazione')
    expect(chiavi.filter((k) => k === 'job')).toEqual([])
  })
})

describe('permessi, job e salute', () => {
  it('la funzione è solo del service_role', async () => {
    const { rows } = await db.query<{ anon: boolean; auth: boolean; srv: boolean }>(
      `SELECT has_function_privilege('anon', 'public.timbrature_controllo_tick(timestamptz)', 'EXECUTE') AS anon,
              has_function_privilege('authenticated', 'public.timbrature_controllo_tick(timestamptz)', 'EXECUTE') AS auth,
              has_function_privilege('service_role', 'public.timbrature_controllo_tick(timestamptz)', 'EXECUTE') AS srv`,
    )
    expect(rows).toEqual([{ anon: false, auth: false, srv: true }])
  })

  it('i due job: il giro ogni 5 minuti e la pulizia di notte, direttamente da pg_cron', () => {
    const sql = senzaCommentiSql(NUOVA)
    expect(sql).toContain("cron.schedule('timbrature-controllo', '*/5 * * * *'")
    expect(sql).toContain('SELECT public.timbrature_controllo_tick();')
    expect(sql).toMatch(/cron\.schedule\('timbrature-pulizia', '\d+ \d+ \* \* \*', \$cron\$ SELECT public\.timbrature_pulizia\(\); \$cron\$\)/)
  })

  it('la salute: `timbrature-controllo` entra nell’elenco «a coda vuota», e il resto è la copia della versione di prima', () => {
    const nuova = normalizzato(funzione(NUOVA, 'salute_cron_esiti'))
    expect(nuova).toContain("ARRAY['storici-stampe','galleria-programmate','timbrature-controllo']::text[]")
    const prima = normalizzato(funzione(migrazione('_galleria_programmata_cron.sql'), 'salute_cron_esiti'))
    const tornata = nuova.replace("ARRAY['storici-stampe','galleria-programmate','timbrature-controllo']::text[]", "ARRAY['storici-stampe','galleria-programmate']::text[]")
    expect(tornata).toBe(prima)
  })
})
