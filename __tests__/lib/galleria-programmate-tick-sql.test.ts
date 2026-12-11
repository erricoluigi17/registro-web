// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione, senzaCommentiSql } from './sql-da-migrazioni'

/**
 * GALLERIA PROGRAMMATA · IL GIRO SQL CHE CHIAMA IL SERVER SOLO SE C'È LAVORO (Task 8).
 *
 * Il job `galleria-programmate` gira ogni minuto: senza il filtro chiamerebbe `/api/gallery/programmate/cron`
 * ~1.440 volte al giorno, quasi tutte a vuoto. `galleria_programmate_tick()` chiama il server solo se c'è
 * una di due cose: un contenuto scaduto che il rilascio farebbe uscire, o un contenuto uscito da meno di 24 ore
 * di cui nessuno ha ancora avvisato le famiglie.
 *
 * Banco: copia di `storici-tick-solo-con-lavoro-sql.test.ts`. Schema MINIMO (solo le colonne che la funzione
 * legge); `cron_http_post` è finto ma ha la firma vera (`(job, url, body, params, headers, timeout_milliseconds)`)
 * e registra job, percorso, timeout e segreto invece di chiamare; `cron_config` è il Vault finto.
 */

const NUOVA = migrazione('_galleria_programmata_cron.sql')
const SCHEMA_DELLO_SCHEMA = migrazione('_galleria_programmata_schema.sql')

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

    CREATE TABLE public.galleria_media_v2 (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      programmata_per timestamptz,
      pubblicata_il timestamptz,
      annuncio_il timestamptz,
      trattenuta_il timestamptz,
      trattenuta_motivo text,
      eliminato_il timestamptz,
      file_rimosso_il timestamptz
    );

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

async function tick(): Promise<void> {
  await db.exec('SELECT public.galleria_programmate_tick()')
}

async function chiamate(): Promise<{ job: string; percorso: string; timeout_ms: number }[]> {
  return (await db.query<{ job: string; percorso: string; timeout_ms: number }>(
    'SELECT job, percorso, timeout_ms FROM public.chiamate_finte',
  )).rows
}

/** Una riga della galleria; gli istanti sono in secondi rispetto a adesso (negativo = nel passato). */
async function riga(c: {
  programmataFra?: number
  pubblicataFra?: number
  annunciataFra?: number
  trattenuta?: boolean
  eliminata?: boolean
  fileRimosso?: boolean
}): Promise<void> {
  const istante = (s: number | undefined) => (s === undefined ? null : s)
  await db.query(
    `INSERT INTO public.galleria_media_v2
       (programmata_per, pubblicata_il, annuncio_il, trattenuta_il, trattenuta_motivo, eliminato_il, file_rimosso_il)
     VALUES (
       CASE WHEN $1::int IS NULL THEN NULL ELSE now() + make_interval(secs => $1::int) END,
       CASE WHEN $2::int IS NULL THEN NULL ELSE now() + make_interval(secs => $2::int) END,
       CASE WHEN $3::int IS NULL THEN NULL ELSE now() + make_interval(secs => $3::int) END,
       CASE WHEN $4::boolean THEN now() ELSE NULL END,
       CASE WHEN $4::boolean THEN 'liberatoria' ELSE NULL END,
       CASE WHEN $5::boolean THEN now() ELSE NULL END,
       CASE WHEN $6::boolean THEN now() ELSE NULL END)`,
    [
      istante(c.programmataFra), istante(c.pubblicataFra), istante(c.annunciataFra),
      c.trattenuta ?? false, c.eliminata ?? false, c.fileRimosso ?? false,
    ],
  )
}

const ORA = 3600
const ATTESA = [{ job: 'galleria-programmate', percorso: '/api/gallery/programmate/cron', timeout_ms: 60000 }]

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
  await db.exec('TRUNCATE public.chiamate_finte, public.guasto_finto, public.galleria_media_v2, public.app_log')
})

describe('galleria_programmate_tick chiama il server solo se c’è lavoro', () => {
  it('niente da rilasciare e niente da annunciare: nessuna chiamata', async () => {
    await riga({ programmataFra: ORA }) // programmata, ma nel futuro
    await riga({}) // una riga normale, mai programmata
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga scaduta: una chiamata, col percorso, il timeout e il segreto del Vault', async () => {
    await riga({ programmataFra: -60 })
    await tick()
    expect(await chiamate()).toEqual(ATTESA)
    const { rows } = await db.query<{ segreto: string | null }>('SELECT segreto FROM public.chiamate_finte')
    expect(rows).toEqual([{ segreto: 'segreto-finto' }])
  })

  it('più righe scadute: sempre una chiamata sola', async () => {
    await riga({ programmataFra: -60 })
    await riga({ programmataFra: -3600 })
    await riga({ pubblicataFra: -600 })
    await tick()
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('una riga scaduta ma ferma: nessuna chiamata (il rilascio non la prenderebbe)', async () => {
    await riga({ programmataFra: -60, trattenuta: true })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga scaduta nel cestino: nessuna chiamata', async () => {
    await riga({ programmataFra: -60, eliminata: true })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga scaduta con il file rimosso: nessuna chiamata (il rilascio non la vede, il giro non deve vederla)', async () => {
    await riga({ programmataFra: -60, fileRimosso: true })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga uscita da un’ora senza annuncio: una chiamata', async () => {
    await riga({ pubblicataFra: -ORA })
    await tick()
    expect(await chiamate()).toEqual(ATTESA)
  })

  it('una riga uscita da 25 ore senza annuncio: nessuna chiamata (fuori dalla finestra delle 24 ore)', async () => {
    await riga({ pubblicataFra: -25 * ORA })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga uscita e già annunciata: nessuna chiamata', async () => {
    await riga({ pubblicataFra: -ORA, annunciataFra: -ORA + 120 })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('una riga uscita e poi finita nel cestino: nessuna chiamata (non si annuncia ciò che non c’è più)', async () => {
    await riga({ pubblicataFra: -ORA, eliminata: true })
    await tick()
    expect(await chiamate()).toEqual([])
  })

  it('configurazione assente: niente senza lavoro; con lavoro nessuna chiamata e una riga error', async () => {
    await db.exec('BEGIN')
    try {
      await db.exec(`CREATE OR REPLACE FUNCTION public.cron_config(k text) RETURNS text
                       LANGUAGE sql AS 'SELECT NULL::text'`)
      const configurazione = async () => (await db.query<{ livello: string; campi: Record<string, unknown> }>(
        `SELECT livello, contesto->'campi' AS campi FROM public.app_log
          WHERE fingerprint = 'galleria-programmate-cron-config-assente'`,
      )).rows
      await tick()
      expect(await configurazione()).toEqual([])
      await riga({ programmataFra: -60 })
      await tick()
      expect(await chiamate()).toEqual([])
      expect(await configurazione()).toEqual([{
        livello: 'error',
        campi: { operazione: 'galleria-programmate', esito: 'configurazione-assente' },
      }])
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it('la chiamata che fallisce non solleva fuori dalla funzione, e conta in app_log', async () => {
    await db.exec('INSERT INTO public.guasto_finto VALUES (true)')
    await riga({ programmataFra: -60 })
    await tick()
    await tick()
    const { rows } = await db.query<{ livello: string; occorrenze: number; campi: Record<string, unknown> }>(
      `SELECT livello, occorrenze, contesto->'campi' AS campi FROM public.app_log
        WHERE fingerprint = 'cron:galleria-programmate:chiamata-fallita'`,
    )
    expect(rows).toEqual([{
      livello: 'error',
      occorrenze: 2,
      campi: { operazione: 'galleria-programmate', esito: 'chiamata-fallita', sqlstate: 'XX000' },
    }])
  })

  it('i log dell’SQL non usano chiavi che la redazione oscura (niente `media`, niente `job`)', () => {
    const corpo = senzaCommentiSql(funzione(NUOVA, 'galleria_programmate_tick'))
    const chiavi = [...corpo.matchAll(/'([a-z_]+)'\s*,/g)].map((m) => m[1])
    expect(chiavi).toContain('operazione')
    expect(chiavi.filter((k) => k.includes('media') || k === 'job')).toEqual([])
  })
})

describe('la condizione di lavoro del giro è la stessa della porta d’uscita', () => {
  /** Il WHERE del verso del giro nel cursore di `galleria_programmate_rilascia` (schema, SEZIONE 5). */
  function whereDelRilascio(): string {
    const corpo = funzione(SCHEMA_DELLO_SCHEMA, 'galleria_programmate_rilascia')
    const inizio = corpo.indexOf('FOR r IN')
    const dopo = corpo.slice(inizio)
    const where = dopo.slice(dopo.indexOf('WHERE'), dopo.indexOf('ORDER BY'))
    return senzaCommentiSql(where)
  }

  /** La prima condizione di lavoro del tick: le righe scadute da rilasciare. */
  function scadutoDelTick(): string {
    const corpo = senzaCommentiSql(funzione(NUOVA, 'galleria_programmate_tick'))
    const inizio = corpo.indexOf('from public.galleria_media_v2')
    const fine = corpo.indexOf('from public.galleria_media_v2', inizio + 1)
    expect(inizio).toBeGreaterThan(-1)
    expect(fine).toBeGreaterThan(inizio)
    return corpo.slice(inizio, fine)
  }

  it('ogni colonna del WHERE del verso del giro compare anche nella condizione del tick', () => {
    const colonne = [...new Set([...whereDelRilascio().matchAll(/\bm\.([a-z_]+)/g)].map((m) => m[1]))]
      .filter((c) => c !== 'id') // `m.id = p_media_id` è il verso immediato, non quello del giro
    expect(colonne.sort()).toEqual(['eliminato_il', 'file_rimosso_il', 'programmata_per', 'trattenuta_il'])
    const tick = scadutoDelTick()
    for (const c of colonne) expect(tick, c).toMatch(new RegExp(`\\.${c}\\b`))
  })

  it('la riga scaduta del tick e quella del rilascio sono le stesse, provate su un database vero', async () => {
    // Una riga per ogni modo di non essere da rilasciare, più una da rilasciare: il tick chiama se e solo se
    // il rilascio ne ha trovata una. Il rilascio qui è la sola condizione del suo cursore, ricopiata dalla funzione.
    const where = whereDelRilascio()
      .replace(/CASE WHEN p_media_id IS NULL[\s\S]*END/i, 'm.programmata_per <= now() AND m.trattenuta_il IS NULL')
    const rilascio = async () => (await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM public.galleria_media_v2 m ${where}`)).rows[0].n
    const casi = [
      { c: { programmataFra: -60 }, lavoro: true },
      { c: { programmataFra: -60, trattenuta: true }, lavoro: false },
      { c: { programmataFra: -60, eliminata: true }, lavoro: false },
      { c: { programmataFra: -60, fileRimosso: true }, lavoro: false },
      { c: { programmataFra: ORA }, lavoro: false },
    ]
    for (const { c, lavoro } of casi) {
      await db.exec('TRUNCATE public.chiamate_finte, public.galleria_media_v2')
      await riga(c)
      await tick()
      expect(Number(await rilascio()) > 0, JSON.stringify(c)).toBe(lavoro)
      expect((await chiamate()).length > 0, JSON.stringify(c)).toBe(lavoro)
    }
  })
})

describe('il job, i permessi', () => {
  it('la funzione è SECURITY DEFINER con search_path fisso, eseguibile solo da service_role', async () => {
    const { rows } = await db.query<{ prosecdef: boolean; proconfig: string[] | null }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'galleria_programmate_tick'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].prosecdef).toBe(true)
    expect(rows[0].proconfig?.join(';')).toBe('search_path=public, pg_temp')
    const permessi = await db.query(`
      SELECT r AS ruolo, has_function_privilege(r, 'public.galleria_programmate_tick()', 'EXECUTE') AS esegue
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r ORDER BY r`)
    expect(permessi.rows).toEqual([
      { ruolo: 'anon', esegue: false },
      { ruolo: 'authenticated', esegue: false },
      { ruolo: 'service_role', esegue: true },
    ])
  })

  it('con pg_cron il job `galleria-programmate` è programmato ogni minuto, una volta sola anche riapplicando', async () => {
    const b = new PGlite()
    await b.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE SCHEMA cron;
      CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text, command text, active boolean DEFAULT true);
      CREATE FUNCTION cron.schedule(nome text, orario text, comando text) RETURNS bigint LANGUAGE sql AS $$
        INSERT INTO cron.job (jobname, schedule, command) VALUES (nome, orario, comando) RETURNING jobid $$;
      CREATE FUNCTION cron.unschedule(id bigint) RETURNS boolean LANGUAGE sql AS $$
        DELETE FROM cron.job WHERE jobid = id RETURNING true $$;
      CREATE TABLE public.app_log (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), creato_il timestamptz NOT NULL DEFAULT now(),
        giorno date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date, livello text NOT NULL, evento text NOT NULL,
        sorgente text NOT NULL DEFAULT 'server', messaggio text NOT NULL, fingerprint text NOT NULL,
        occorrenze int NOT NULL DEFAULT 1, visto_l_ultima timestamptz NOT NULL DEFAULT now(),
        contesto jsonb NOT NULL DEFAULT '{}'::jsonb);
      CREATE UNIQUE INDEX ON public.app_log (fingerprint, giorno);
    `)
    await b.exec(NUOVA)
    await b.exec(NUOVA)
    const { rows } = await b.query<{ jobname: string; schedule: string; command: string }>(
      `SELECT jobname, schedule, command FROM cron.job WHERE jobname = 'galleria-programmate'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].schedule).toBe('* * * * *')
    expect(rows[0].command).toContain('galleria_programmate_tick()')
    await b.close()
  })

  it('senza pg_cron (il DB della CI) la migrazione si applica lo stesso', async () => {
    // È il caso del `beforeAll`: nessuno schema `cron`, e la migrazione è passata due volte.
    const { rows } = await db.query(`SELECT to_regnamespace('cron') AS cron`)
    expect(rows).toEqual([{ cron: null }])
  })
})
