// @vitest-environment node

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { funzioneConPermessi, migrazione, sezione } from '../lib/sql-da-migrazioni'

/**
 * `supabase/ci/galleria_programmata_solo_ci.sql` è ciò che il database della CI riceve della pubblicazione programmata.
 * Qui si esegue su un Postgres vero (PGlite) con la forma della CI: la galleria SENZA le colonne dell'anno scolastico,
 * senza `app_log`, senza storici, senza la pagina del genitore in SQL. Come in `psql --single-transaction`: tutto o niente.
 *
 * Solo uuid e nomi inventati: il repository è pubblico.
 */

const SQL_CI = readFileSync(join(process.cwd(), 'supabase/ci/galleria_programmata_solo_ci.sql'), 'utf8')

const SEDE = '11111111-1111-4111-8111-111111111111'
const AUTORE = '33333333-3333-4333-8333-333333333333'

async function databaseComeInCi({ senzaFunzioneFoto = false } = {}): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.alunni (id uuid PRIMARY KEY, scuola_id uuid, consenso_privacy boolean);
    CREATE TABLE public.galleria_media_v2 (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      uploaded_by uuid, scuola_id uuid, upload_id uuid, upload_payload_hash text,
      file_url text, file_type text, caption text, tag_students uuid[], is_broadcast boolean,
      target_classes text[], eliminato_il timestamptz, file_rimosso_il timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX galleria_media_upload_unico_idx ON public.galleria_media_v2 (uploaded_by, scuola_id, upload_id);
    CREATE TABLE public.gallery_photo_uploads (
      owner_id uuid NOT NULL, scuola_id uuid NOT NULL, upload_id uuid NOT NULL,
      payload_hash text NOT NULL, media_id uuid NOT NULL, PRIMARY KEY (owner_id, scuola_id, upload_id)
    );
    CREATE TABLE public.video_intents (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  `)
  if (!senzaFunzioneFoto) {
    await db.exec(funzioneConPermessi(migrazione('_gallery_pubblicazione_idempotente.sql'), 'gallery_publish_photo'))
  }
  return db
}

const applica = (db: PGlite) => db.exec(`BEGIN;\n${SQL_CI}\nCOMMIT;`)

async function applicaERifiuta(db: PGlite): Promise<string> {
  try {
    await applica(db)
  } catch (e) {
    await db.exec('ROLLBACK;')
    return e instanceof Error ? e.message : String(e)
  }
  throw new Error('il file è passato: doveva fermarsi')
}

async function colonnaProgrammata(db: PGlite): Promise<number> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'galleria_media_v2' AND column_name = 'programmata_per'`,
  )
  return r.rows[0].n
}

describe('galleria programmata · il file per il database della CI', () => {
  it('le SEZIONI 1, 3 e 5 sono quelle della migrazione, alla lettera; le altre non ci sono', () => {
    const originale = migrazione('_galleria_programmata_schema.sql')
    for (const n of [1, 3, 5]) expect(SQL_CI).toContain(sezione(originale, n).trimEnd())
    for (const n of [2, 4, 6, 7]) expect(SQL_CI).not.toContain(sezione(originale, n).trimEnd())
    for (const nome of ['media_visibili_genitore', 'galleria_pagina_genitore', 'notifiche_galleria_accoda']) {
      expect(SQL_CI).not.toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${nome}\\(`, 'i'))
    }
  })

  it('si applica due volte, e poi una foto programmata nasce nascosta ed esce con «Pubblica subito»', async () => {
    const db = await databaseComeInCi()
    await applica(db)
    await applica(db)

    const payload = {
      file_url: 'prova.jpg',
      file_type: 'foto',
      caption: null,
      tag_students: [],
      is_broadcast: false,
      target_classes: null,
      programmata_per: '2030-01-15T09:00:00Z',
    }
    const pubblicata = await db.query<{ r: { ok: boolean; media: { id: string; programmata_per: string | null } } }>(
      'SELECT public.gallery_publish_photo_programmata($1::uuid, $2::uuid, $3::uuid, $4::jsonb) AS r',
      [AUTORE, SEDE, '55555555-5555-4555-8555-555555555555', JSON.stringify(payload)],
    )
    expect(pubblicata.rows[0].r.ok).toBe(true)
    expect(pubblicata.rows[0].r.media.programmata_per).not.toBeNull()
    const id = pubblicata.rows[0].r.media.id

    const rilascio = await db.query<{ media_id: string; esito: string }>(
      'SELECT media_id, esito FROM public.galleria_programmate_rilascia($1::uuid, true, 1)',
      [id],
    )
    expect(rilascio.rows).toEqual([{ media_id: id, esito: 'uscita' }])
    const dopo = await db.query<{ programmata_per: string | null; pubblicata_il: string | null }>(
      'SELECT programmata_per, pubblicata_il FROM public.galleria_media_v2 WHERE id = $1',
      [id],
    )
    expect(dopo.rows[0].programmata_per).toBeNull()
    expect(dopo.rows[0].pubblicata_il).not.toBeNull()
    await db.close()
  }, 60_000)

  it('senza `app_log` un rilascio che fallisce salta quella riga e non fa cadere la funzione', async () => {
    const db = await databaseComeInCi()
    await applica(db)
    // Un UPDATE che fallisce apposta: è l'unica strada che nella sezione 5 nomina `app_log`.
    await db.exec(`
      CREATE FUNCTION public.rompi() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN RAISE EXCEPTION 'rotto'; END $x$;
      INSERT INTO public.galleria_media_v2 (id, uploaded_by, scuola_id, programmata_per)
        VALUES ('66666666-6666-4666-8666-666666666666', '${AUTORE}', '${SEDE}', now() + interval '1 day');
      CREATE TRIGGER rompi BEFORE UPDATE ON public.galleria_media_v2 FOR EACH ROW EXECUTE FUNCTION public.rompi();
    `)
    const rilascio = await db.query(
      "SELECT media_id, esito FROM public.galleria_programmate_rilascia('66666666-6666-4666-8666-666666666666'::uuid, true, 1)",
    )
    expect(rilascio.rows).toEqual([])
    await db.close()
  }, 60_000)

  it('senza `gallery_publish_photo` si ferma e non lascia niente', async () => {
    const db = await databaseComeInCi({ senzaFunzioneFoto: true })
    expect(await applicaERifiuta(db)).toContain('gallery_publish_photo')
    expect(await colonnaProgrammata(db)).toBe(0)
    await db.close()
  }, 60_000)

  it('se la CI avesse già la pagina del genitore in SQL si ferma: mostrerebbe le programmate', async () => {
    const db = await databaseComeInCi()
    await db.exec(`CREATE FUNCTION public.galleria_pagina_genitore() RETURNS void LANGUAGE sql AS 'SELECT';`)
    expect(await applicaERifiuta(db)).toContain('galleria_pagina_genitore')
    expect(await colonnaProgrammata(db)).toBe(0)
    await db.close()
  }, 60_000)
})
