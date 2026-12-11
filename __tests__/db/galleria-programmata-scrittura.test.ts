// @vitest-environment node

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, funzioneConPermessi, migrazione, senzaCommentiSql, sezione as sezioneDi } from '../lib/sql-da-migrazioni'

/**
 * GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 1 (database).
 *
 * Esegue su un Postgres vero (PGlite) la migrazione `*_galleria_programmata_schema.sql`, una SEZIONE alla
 * volta (le sezioni sono separate da righe `-- ═══ SEZIONE n ·`). Lo schema è MINIMO e scritto a mano: solo
 * le colonne che le funzioni leggono o scrivono. `gallery_publish_photo` è quella VERA
 * (`20260925180000_gallery_pubblicazione_idempotente.sql`): l'impronta dell'idempotenza è lo sha256 del
 * payload, quindi un orario diverso dà `UPLOAD_CONFLICT` da solo. `video_galleria_intent_apri` è finta
 * (la vera è un'altra storia): ha la firma vera a 14 parametri e registra l'intento.
 *
 * Solo uuid e nomi inventati: il repository è pubblico.
 */

const SUFFISSO = '_galleria_programmata_schema.sql'

const SEDE = '11111111-1111-4111-8111-111111111111'
const ALTRA_SEDE = '22222222-2222-4222-8222-222222222222'
const AUTORE = '33333333-3333-4333-8333-333333333333'
const VECCHIA = '44444444-4444-4444-8444-444444444444'

// Alunni di prova.
const CON_CONSENSO = 'aaaaaaaa-0000-4000-8000-000000000001'
const CON_CONSENSO_2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const SENZA_CONSENSO = 'aaaaaaaa-0000-4000-8000-000000000003'
const CONSENSO_NULL = 'aaaaaaaa-0000-4000-8000-000000000004'
const DI_ALTRA_SEDE = 'aaaaaaaa-0000-4000-8000-000000000005'
const INESISTENTE = 'aaaaaaaa-0000-4000-8000-000000000006'

const COLONNE_NUOVE = ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo']

let db: PGlite
let testo: string

/** La SEZIONE n del file della migrazione. */
const sezione = (n: number) => sezioneDi(testo, n)

const RUOLI = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
`

async function schema(): Promise<void> {
  await db.exec(`${RUOLI}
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

    CREATE TABLE public.alunni (id uuid PRIMARY KEY, scuola_id uuid, consenso_privacy boolean);

    -- Le colonne di produzione della galleria, SENZA le cinque nuove: le aggiunge la SEZIONE 1.
    CREATE TABLE public.galleria_media_v2 (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      uploaded_by uuid,
      scuola_id uuid,
      upload_id uuid,
      upload_payload_hash text,
      file_url text,
      file_type text,
      caption text,
      tag_students uuid[],
      is_broadcast boolean,
      target_classes text[],
      target_section_ids uuid[],
      giorno_competenza date,
      politica_operazione jsonb,
      eliminato_il timestamptz,
      eliminato_da uuid,
      file_rimosso_il timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX galleria_media_upload_unico_idx
      ON public.galleria_media_v2 (uploaded_by, scuola_id, upload_id);

    CREATE TABLE public.gallery_photo_uploads (
      owner_id uuid NOT NULL,
      scuola_id uuid NOT NULL,
      upload_id uuid NOT NULL,
      payload_hash text NOT NULL,
      media_id uuid NOT NULL,
      PRIMARY KEY (owner_id, scuola_id, upload_id)
    );

    -- video_intents: la colonna programmata_per la aggiunge la SEZIONE 1.
    CREATE TABLE public.video_intents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid,
      idempotency_key text,
      tag_alunni uuid[]
    );

    -- video_galleria_intent_apri FINTA, con la firma vera (14 parametri): apre l'intento o lo riconosce.
    CREATE FUNCTION public.video_galleria_intent_apri(
      p_owner_id uuid, p_scuola_id uuid, p_idempotency_key text, p_original_path text,
      p_byte bigint, p_mime text, p_durata_s numeric, p_tag_alunni uuid[], p_broadcast boolean,
      p_classi text[], p_trasporto text, p_sha256 bytea, p_token_hash bytea, p_token_scade_il timestamptz
    ) RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE v public.video_intents%ROWTYPE;
    BEGIN
      SELECT * INTO v FROM public.video_intents
        WHERE owner_id = p_owner_id AND idempotency_key = p_idempotency_key;
      IF FOUND THEN
        RETURN jsonb_build_object('ok', true, 'ripetuta', true, 'intent', jsonb_build_object('id', v.id));
      END IF;
      INSERT INTO public.video_intents (owner_id, idempotency_key, tag_alunni)
        VALUES (p_owner_id, p_idempotency_key, p_tag_alunni) RETURNING * INTO v;
      RETURN jsonb_build_object('ok', true, 'ripetuta', false, 'intent', jsonb_build_object('id', v.id));
    END $$;
  `)
  // La funzione vera della foto, dal suo file.
  await db.exec(funzioneConPermessi(migrazione('_gallery_pubblicazione_idempotente.sql'), 'gallery_publish_photo'))
}

interface Media {
  id?: string
  /** Frammento SQL (costante di test) per `programmata_per`, per esempio `now() - interval '2 hours'`. */
  programmata?: string | null
  tag?: string[] | null
  fileType?: string
  sede?: string
  uploadId?: string | null
  /** Un altro autore: la chiave di upload è (autore, sede, upload). */
  autore?: string
  eliminato?: boolean
  trattenuta?: 'liberatoria' | 'ripristino'
  pubblicata?: boolean
}

async function inserisci(m: Media = {}): Promise<string> {
  const id = m.id ?? randomUUID()
  const tag = m.tag === undefined ? '{}' : m.tag === null ? null : `{${m.tag.join(',')}}`
  await db.query(
    `INSERT INTO public.galleria_media_v2
       (id, uploaded_by, scuola_id, upload_id, file_url, file_type, tag_students,
        programmata_per, trattenuta_il, trattenuta_motivo, pubblicata_il, eliminato_il)
     VALUES ($1, $2, $3, $4, 'prova.jpg', $5, $6::uuid[],
        ${m.programmata ?? 'NULL'}, ${m.trattenuta ? 'now()' : 'NULL'}, $7,
        ${m.pubblicata ? 'now()' : 'NULL'}, ${m.eliminato ? 'now()' : 'NULL'})`,
    [id, m.autore ?? AUTORE, m.sede ?? SEDE, m.uploadId ?? null, m.fileType ?? 'foto', tag, m.trattenuta ?? null],
  )
  return id
}

interface Riga {
  id: string
  programmata_per: Date | null
  pubblicata_il: Date | null
  annuncio_il: Date | null
  trattenuta_il: Date | null
  trattenuta_motivo: string | null
}

async function riga(id: string): Promise<Riga> {
  const r = await db.query<Riga>(
    `SELECT id, programmata_per, pubblicata_il, annuncio_il, trattenuta_il, trattenuta_motivo
       FROM public.galleria_media_v2 WHERE id = $1`,
    [id],
  )
  expect(r.rows).toHaveLength(1)
  return r.rows[0]
}

interface Esito {
  media_id: string
  sede_id: string
  autore_id: string
  esito: string
}

async function rilascia(mediaId: string | null, subito: boolean | null, limite: number | null): Promise<Esito[]> {
  const r = await db.query<Esito>(
    'SELECT * FROM public.galleria_programmate_rilascia($1::uuid, $2::boolean, $3::integer)',
    [mediaId, subito, limite],
  )
  return r.rows
}

const messo = (v: Date | null) => v !== null && v !== undefined

const PAYLOAD_FOTO = {
  file_url: 'prova.jpg',
  file_type: 'foto',
  caption: 'Una didascalia di prova',
  tag_students: [] as string[],
  is_broadcast: false,
  target_classes: null,
  programmata_per: '2030-01-15T09:00:00Z',
}

async function pubblicaProgrammata(upload: string | null, payload: Record<string, unknown>) {
  const r = await db.query<{ r: Record<string, unknown> }>(
    'SELECT public.gallery_publish_photo_programmata($1::uuid, $2::uuid, $3::uuid, $4::jsonb) AS r',
    [AUTORE, SEDE, upload, JSON.stringify(payload)],
  )
  return r.rows[0].r as { ok: boolean; created?: boolean; code?: string; media?: Record<string, unknown> }
}

const APRI_VIDEO = `SELECT public.video_galleria_intent_apri_programmata(
  $1::uuid, $2::uuid, $3::text, 'originale/prova.mp4', 1000::bigint, 'video/mp4', 1.5::numeric,
  ARRAY[]::uuid[], false, NULL::text[], 'tus', NULL::bytea, NULL::bytea, now() + interval '1 day',
  $4::timestamptz) AS r`

async function apriVideo(chiave: string, quando: string | null) {
  const r = await db.query<{ r: Record<string, unknown> }>(APRI_VIDEO, [AUTORE, SEDE, chiave, quando])
  return r.rows[0].r as { ok: boolean; ripetuta?: boolean; code?: string; intent?: { id: string; programmata_per?: string } }
}

beforeAll(async () => {
  testo = migrazione(SUFFISSO)
  db = new PGlite()
  await schema()
  // Una riga che esiste PRIMA della migrazione: le colonne nuove devono nascere NULL.
  await db.query(
    `INSERT INTO public.galleria_media_v2 (id, uploaded_by, scuola_id, file_url, file_type)
     VALUES ($1, $2, $3, 'vecchia.jpg', 'foto')`,
    [VECCHIA, AUTORE, SEDE],
  )
  for (const n of [1, 2, 3, 4, 5]) await db.exec(sezione(n))
}, 60_000)

afterAll(async () => {
  await db?.close()
})

beforeEach(async () => {
  await db.exec(`
    DELETE FROM public.galleria_media_v2 WHERE id <> '${VECCHIA}';
    DELETE FROM public.gallery_photo_uploads;
    DELETE FROM public.video_intents;
    DELETE FROM public.app_log;
    DELETE FROM public.alunni;
  `)
  await db.query(
    `INSERT INTO public.alunni (id, scuola_id, consenso_privacy) VALUES
       ($1, $6, true), ($2, $6, true), ($3, $6, false), ($4, $6, NULL), ($5, $7, true)`,
    [CON_CONSENSO, CON_CONSENSO_2, SENZA_CONSENSO, CONSENSO_NULL, DI_ALTRA_SEDE, SEDE, ALTRA_SEDE],
  )
})

describe('galleria programmata · migrazione', () => {
  it('ha le cinque sezioni e la testata con i timeout', () => {
    for (const n of [1, 2, 3, 4, 5]) expect(sezione(n).length).toBeGreaterThan(40)
    expect(testo).toContain("SET LOCAL lock_timeout = '5s';")
    expect(testo).toContain("SET LOCAL statement_timeout = '60s';")
  })

  it('1 · la SEZIONE 1 applicata due volte non dà errore; le cinque colonne ci sono e sulle righe vecchie sono NULL', async () => {
    await db.exec(sezione(1))
    await db.exec(sezione(1))
    // Anche il file intero, riapplicato sopra se stesso, non dà errore.
    await db.exec(testo)
    await db.exec(testo)
    const colonne = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'galleria_media_v2' AND column_name = ANY($1::text[])`,
      [COLONNE_NUOVE],
    )
    expect(colonne.rows.map((r) => r.column_name).sort()).toEqual([...COLONNE_NUOVE].sort())
    const intenti = await db.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'video_intents' AND column_name = 'programmata_per'`,
    )
    expect(intenti.rows).toHaveLength(1)
    const vecchia = await riga(VECCHIA)
    for (const c of COLONNE_NUOVE) expect((vecchia as unknown as Record<string, unknown>)[c]).toBeNull()
    const indici = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'galleria_media_v2' AND indexname LIKE 'galleria_media_v2_%'`,
    )
    expect(indici.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining(['galleria_media_v2_programmate_idx', 'galleria_media_v2_uscite_da_annunciare_idx']),
    )
  })

  it('2 · i vincoli rifiutano le combinazioni incoerenti (23514) e lasciano passare quelle buone', async () => {
    const rifiuta = (campi: string, valori: string) =>
      expect(
        db.exec(`INSERT INTO public.galleria_media_v2 (id, uploaded_by, scuola_id, file_type, ${campi})
                 VALUES (gen_random_uuid(), '${AUTORE}', '${SEDE}', 'foto', ${valori})`),
      ).rejects.toMatchObject({ code: '23514' })

    // trattenuta_il senza programmata_per
    await rifiuta('trattenuta_il, trattenuta_motivo', "now(), 'liberatoria'")
    // motivo fuori elenco
    await rifiuta('programmata_per, trattenuta_il, trattenuta_motivo', "now(), now(), 'altro'")
    // trattenuta_il senza motivo
    await rifiuta('programmata_per, trattenuta_il', 'now(), now()')
    // motivo senza trattenuta_il
    await rifiuta('programmata_per, trattenuta_motivo', "now(), 'liberatoria'")
    // pubblicata_il insieme a programmata_per
    await rifiuta('programmata_per, pubblicata_il', 'now(), now()')
    // annuncio_il senza pubblicata_il
    await rifiuta('annuncio_il', 'now()')

    // Le combinazioni buone passano.
    await inserisci({ programmata: 'now()' })
    await inserisci({ programmata: 'now()', trattenuta: 'liberatoria' })
    await inserisci({ programmata: 'now()', trattenuta: 'ripristino' })
    await inserisci({ pubblicata: true })
    await db.exec(
      `UPDATE public.galleria_media_v2 SET annuncio_il = now() WHERE pubblicata_il IS NOT NULL AND id <> '${VECCHIA}'`,
    )
  })

  it('3 · gallery_publish_photo_programmata crea la riga con programmata_per del payload; senza upload o senza orario solleva 22023', async () => {
    const upload = randomUUID()
    const r = await pubblicaProgrammata(upload, PAYLOAD_FOTO)
    expect(r.ok).toBe(true)
    expect(r.created).toBe(true)
    expect(new Date(String(r.media!.programmata_per)).getTime()).toBe(new Date('2030-01-15T09:00:00Z').getTime())
    expect(r.media).not.toHaveProperty('upload_payload_hash')
    const salvata = await riga(String(r.media!.id))
    expect(salvata.programmata_per!.getTime()).toBe(new Date('2030-01-15T09:00:00Z').getTime())
    expect(salvata.pubblicata_il).toBeNull()

    await expect(pubblicaProgrammata(null, PAYLOAD_FOTO)).rejects.toMatchObject({ code: '22023' })
    const { programmata_per: _senza, ...senzaOrario } = PAYLOAD_FOTO
    void _senza
    await expect(pubblicaProgrammata(randomUUID(), senzaOrario)).rejects.toMatchObject({ code: '22023' })
  })

  it('4 · replay con lo stesso payload: created=false e la riga non cambia; dopo il rilascio non si ri-nasconde', async () => {
    const upload = randomUUID()
    const payload = { ...PAYLOAD_FOTO, programmata_per: '2020-01-01T00:00:00Z' }
    const prima = await pubblicaProgrammata(upload, payload)
    const id = String(prima.media!.id)

    const replay = await pubblicaProgrammata(upload, payload)
    expect(replay.ok).toBe(true)
    expect(replay.created).toBe(false)
    expect(String(replay.media!.id)).toBe(id)
    expect((await riga(id)).programmata_per!.getTime()).toBe(new Date('2020-01-01T00:00:00Z').getTime())

    // Esce (la data è nel passato).
    const usciti = await rilascia(null, false, 200)
    expect(usciti.map((u) => u.media_id)).toEqual([id])
    expect((await riga(id)).programmata_per).toBeNull()

    // Replay DOPO il rilascio: non si ri-nasconde.
    const dopo = await pubblicaProgrammata(upload, payload)
    expect(dopo.ok).toBe(true)
    expect(dopo.created).toBe(false)
    expect(dopo.media!.programmata_per).toBeNull()
    const finale = await riga(id)
    expect(finale.programmata_per).toBeNull()
    expect(messo(finale.pubblicata_il)).toBe(true)
  })

  it('5 · replay con un orario diverso: UPLOAD_CONFLICT', async () => {
    const upload = randomUUID()
    await pubblicaProgrammata(upload, PAYLOAD_FOTO)
    const r = await pubblicaProgrammata(upload, { ...PAYLOAD_FOTO, programmata_per: '2030-01-16T09:00:00Z' })
    expect(r).toEqual({ ok: false, code: 'UPLOAD_CONFLICT' })
  })
})

describe('galleria programmata · porta d’uscita', () => {
  it('6 · il giro fa uscire solo ciò che è scaduto, non tocca futuro, cestino e righe ferme', async () => {
    const vecchiaA = await inserisci({ programmata: "now() - interval '2 hours'" })
    const vecchiaB = await inserisci({ programmata: "now() - interval '1 hour'" })
    const futura = await inserisci({ programmata: "now() + interval '1 day'" })
    const nelCestino = await inserisci({ programmata: "now() - interval '1 hour'", eliminato: true })
    const ferma = await inserisci({ programmata: "now() - interval '1 hour'", trattenuta: 'ripristino' })

    const usciti = await rilascia(null, false, 200)
    expect(usciti.map((u) => [u.media_id, u.esito])).toEqual([
      [vecchiaA, 'uscita'],
      [vecchiaB, 'uscita'],
    ])
    expect(usciti[0].sede_id).toBe(SEDE)
    expect(usciti[0].autore_id).toBe(AUTORE)

    for (const id of [vecchiaA, vecchiaB]) {
      const r = await riga(id)
      expect(r.programmata_per).toBeNull()
      expect(messo(r.pubblicata_il)).toBe(true)
      expect(r.trattenuta_il).toBeNull()
      expect(r.trattenuta_motivo).toBeNull()
      expect(r.annuncio_il).toBeNull()
    }
    for (const id of [futura, nelCestino, ferma]) {
      const r = await riga(id)
      expect(messo(r.programmata_per)).toBe(true)
      expect(r.pubblicata_il).toBeNull()
    }
    expect((await riga(ferma)).trattenuta_motivo).toBe('ripristino')
  })

  it('7 · liberatoria: gruppi con un taggato senza consenso, di un’altra sede o ripetuto', async () => {
    const scaduta = "now() - interval '1 hour'"
    const unoSenzaConsenso = await inserisci({ programmata: scaduta, tag: [SENZA_CONSENSO] })
    const dueConsensi = await inserisci({ programmata: scaduta, tag: [CON_CONSENSO, CON_CONSENSO_2] })
    const unoFalse = await inserisci({ programmata: scaduta, tag: [CON_CONSENSO, SENZA_CONSENSO] })
    const unoNull = await inserisci({ programmata: scaduta, tag: [CON_CONSENSO, CONSENSO_NULL] })
    const altraSede = await inserisci({ programmata: scaduta, tag: [CON_CONSENSO, DI_ALTRA_SEDE] })
    const senzaRiga = await inserisci({ programmata: scaduta, tag: [CON_CONSENSO, INESISTENTE] })
    const ripetuto = await inserisci({ programmata: scaduta, tag: [SENZA_CONSENSO, SENZA_CONSENSO] })
    const tagNull = await inserisci({ programmata: scaduta, tag: null })

    const esiti = new Map((await rilascia(null, false, 200)).map((u) => [u.media_id, u.esito]))
    expect(esiti.get(unoSenzaConsenso)).toBe('uscita')
    expect(esiti.get(dueConsensi)).toBe('uscita')
    expect(esiti.get(ripetuto)).toBe('uscita')
    expect(esiti.get(tagNull)).toBe('uscita')
    for (const id of [unoFalse, unoNull, altraSede, senzaRiga]) expect(esiti.get(id)).toBe('trattenuta')

    for (const id of [unoFalse, unoNull, altraSede, senzaRiga]) {
      const r = await riga(id)
      expect(r.trattenuta_motivo).toBe('liberatoria')
      expect(messo(r.trattenuta_il)).toBe(true)
      expect(messo(r.programmata_per)).toBe(true)
      expect(r.pubblicata_il).toBeNull()
    }
    // Una riga trattenuta non rientra nel giro dopo.
    expect(await rilascia(null, false, 200)).toEqual([])
  })

  it('8 · verso immediato: fa uscire una riga futura e una ferma con la liberatoria tornata; il resto restituisce zero righe', async () => {
    const futura = await inserisci({ programmata: "now() + interval '1 day'" })
    const ferma = await inserisci({
      programmata: "now() + interval '1 day'",
      trattenuta: 'ripristino',
      tag: [CON_CONSENSO, CON_CONSENSO_2],
    })
    const fermaSenzaLiberatoria = await inserisci({
      programmata: "now() + interval '1 day'",
      trattenuta: 'ripristino',
      tag: [CON_CONSENSO, SENZA_CONSENSO],
    })
    const nelCestino = await inserisci({ programmata: "now() + interval '1 day'", eliminato: true })
    const giaUscita = await inserisci({ pubblicata: true })

    expect(await rilascia(futura, true, 1)).toEqual([
      { media_id: futura, sede_id: SEDE, autore_id: AUTORE, esito: 'uscita' },
    ])
    const uscita = await riga(futura)
    expect(uscita.programmata_per).toBeNull()
    expect(messo(uscita.pubblicata_il)).toBe(true)

    expect((await rilascia(ferma, true, 1)).map((u) => u.esito)).toEqual(['uscita'])
    const sbloccata = await riga(ferma)
    expect(sbloccata.programmata_per).toBeNull()
    expect(sbloccata.trattenuta_il).toBeNull()
    expect(sbloccata.trattenuta_motivo).toBeNull()

    // Ricontrollo della liberatoria: resta ferma, con il motivo che dice la verità.
    expect((await rilascia(fermaSenzaLiberatoria, true, 1)).map((u) => u.esito)).toEqual(['trattenuta'])
    const ancoraFerma = await riga(fermaSenzaLiberatoria)
    expect(ancoraFerma.trattenuta_motivo).toBe('liberatoria')
    expect(messo(ancoraFerma.programmata_per)).toBe(true)

    expect(await rilascia(nelCestino, true, 1)).toEqual([])
    expect(await rilascia(giaUscita, true, 1)).toEqual([])
    expect(messo((await riga(nelCestino)).programmata_per)).toBe(true)
  })

  it('8a · una riga ferma per LIBERATORIA, nel cestino e ripristinata (motivo `ripristino`), alla pubblicazione la liberatoria si RICONTROLLA lo stesso', async () => {
    // Come la route di ripristino scrive la riga: fuori dal cestino, ferma, motivo `ripristino` (il vincolo di coerenza lo accetta).
    const ripristinaDalCestino = (id: string) => db.query(
      `UPDATE public.galleria_media_v2
          SET eliminato_il = NULL, trattenuta_il = now(), trattenuta_motivo = 'ripristino' WHERE id = $1`,
      [id],
    )
    const aposto = await inserisci({ programmata: "now() + interval '1 day'", trattenuta: 'liberatoria', eliminato: true, tag: [CON_CONSENSO, CON_CONSENSO_2] })
    const ancoraSenza = await inserisci({ programmata: "now() + interval '1 day'", trattenuta: 'liberatoria', eliminato: true, tag: [CON_CONSENSO, SENZA_CONSENSO] })
    await ripristinaDalCestino(aposto)
    await ripristinaDalCestino(ancoraSenza)
    expect((await riga(aposto)).trattenuta_motivo).toBe('ripristino')
    expect((await riga(ancoraSenza)).trattenuta_motivo).toBe('ripristino')

    // Il giro non le guarda (sono ferme), la pubblicazione immediata sì, e ricontrolla la liberatoria.
    expect(await rilascia(null, false, 200)).toEqual([])
    expect((await rilascia(aposto, true, 1)).map((u) => u.esito)).toEqual(['uscita'])
    expect((await rilascia(ancoraSenza, true, 1)).map((u) => u.esito)).toEqual(['trattenuta'])
    expect((await riga(ancoraSenza)).trattenuta_motivo).toBe('liberatoria')
  })

  it('8b · i due soli versi: ogni altra combinazione solleva 22023', async () => {
    const id = await inserisci({ programmata: "now() - interval '1 hour'" })
    await expect(rilascia(id, false, 1)).rejects.toMatchObject({ code: '22023' })
    await expect(rilascia(null, true, 200)).rejects.toMatchObject({ code: '22023' })
    await expect(rilascia(id, null, 1)).rejects.toMatchObject({ code: '22023' })
    await expect(rilascia(null, null, 200)).rejects.toMatchObject({ code: '22023' })
    expect(messo((await riga(id)).programmata_per)).toBe(true)
  })

  it('8c · il verso immediato aspetta il lucchetto (FOR UPDATE semplice prima del ciclo), il giro no', () => {
    const corpo = senzaCommentiSql(funzione(testo, 'galleria_programmate_rilascia'))
    const ciclo = corpo.indexOf('FOR r IN')
    expect(ciclo).toBeGreaterThan(0)
    const prima = corpo.slice(0, ciclo)
    // Prima del ciclo: sul solo verso immediato, un lucchetto che aspetta (niente SKIP LOCKED).
    expect(prima).toMatch(/IF p_media_id IS NOT NULL THEN\s+PERFORM 1 FROM public\.galleria_media_v2 WHERE id = p_media_id FOR UPDATE;\s+END IF;/)
    expect(prima).not.toMatch(/SKIP LOCKED/)
    // Il cursore del giro salta le righe prese da un altro.
    expect(corpo.slice(ciclo)).toMatch(/FOR UPDATE SKIP LOCKED/)
  })

  it('9 · p_limite = 1 con due righe scadute: esce la più vecchia', async () => {
    const piuVecchia = await inserisci({ programmata: "now() - interval '3 hours'" })
    const piuRecente = await inserisci({ programmata: "now() - interval '1 hour'" })
    const usciti = await rilascia(null, false, 1)
    expect(usciti.map((u) => u.media_id)).toEqual([piuVecchia])
    expect(messo((await riga(piuRecente)).programmata_per)).toBe(true)
  })

  it('10 · una riga che fa fallire l’aggiornamento non ferma le altre e lascia una riga error in app_log', async () => {
    const guasta = await inserisci({ programmata: "now() - interval '3 hours'" })
    const sana = await inserisci({ programmata: "now() - interval '1 hour'" })
    await db.exec(`
      CREATE FUNCTION public.prova_fa_fallire() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF new.id = '${guasta}' THEN RAISE EXCEPTION 'guasto di prova' USING ERRCODE = 'XX000'; END IF;
        RETURN new;
      END $$;
      CREATE TRIGGER prova_fa_fallire BEFORE UPDATE ON public.galleria_media_v2
        FOR EACH ROW EXECUTE FUNCTION public.prova_fa_fallire();
    `)
    try {
      const usciti = await rilascia(null, false, 200)
      expect(usciti.map((u) => u.media_id)).toEqual([sana])
    } finally {
      await db.exec(`
        DROP TRIGGER prova_fa_fallire ON public.galleria_media_v2;
        DROP FUNCTION public.prova_fa_fallire();
      `)
    }
    expect(messo((await riga(guasta)).programmata_per)).toBe(true)
    expect((await riga(sana)).programmata_per).toBeNull()

    const log = await db.query<{ livello: string; fingerprint: string; contesto: Record<string, unknown> }>(
      'SELECT livello, fingerprint, contesto FROM public.app_log',
    )
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0].livello).toBe('error')
    expect(log.rows[0].fingerprint).toBe('galleria-programmate:rilascio-fallito')
    const campi = (log.rows[0].contesto as { campi: Record<string, unknown> }).campi
    expect(campi.entita_id).toBe(guasta)
    expect(campi.sqlstate).toBe('XX000')
    // Mai testo dell'errore o dati del bambino nel log.
    expect(JSON.stringify(log.rows[0].contesto)).not.toContain('guasto di prova')
  })
})

describe('galleria programmata · video, trigger, permessi, esenzioni', () => {
  it('11 · video_galleria_intent_apri_programmata scrive l’orario sull’intento; con un orario diverso: IDEMPOTENCY_CONFLICT', async () => {
    const orario = '2030-02-01T08:30:00Z'
    const prima = await apriVideo('chiave-1', orario)
    expect(prima.ok).toBe(true)
    expect(prima.ripetuta).toBe(false)
    const intento = await db.query<{ programmata_per: Date }>(
      'SELECT programmata_per FROM public.video_intents WHERE id = $1',
      [prima.intent!.id],
    )
    expect(intento.rows[0].programmata_per.getTime()).toBe(new Date(orario).getTime())
    expect(new Date(String(prima.intent!.programmata_per)).getTime()).toBe(new Date(orario).getTime())

    const ripetuta = await apriVideo('chiave-1', orario)
    expect(ripetuta.ok).toBe(true)
    expect(ripetuta.ripetuta).toBe(true)

    expect(await apriVideo('chiave-1', '2030-02-02T08:30:00Z')).toEqual({ ok: false, code: 'IDEMPOTENCY_CONFLICT' })
    await expect(apriVideo('chiave-2', null)).rejects.toMatchObject({ code: '22023' })
  })

  it('12 · il video nasce con l’orario dell’intento programmato; foto e video senza intento programmato nascono NULL', async () => {
    const programmato = randomUUID()
    const normale = randomUUID()
    await db.query(
      `INSERT INTO public.video_intents (id, owner_id, idempotency_key, programmata_per)
       VALUES ($1, $3, 'k1', '2030-03-01T10:00:00Z'), ($2, $3, 'k2', NULL)`,
      [programmato, normale, AUTORE],
    )
    const video = await inserisci({ fileType: 'video', uploadId: programmato })
    expect((await riga(video)).programmata_per!.getTime()).toBe(new Date('2030-03-01T10:00:00Z').getTime())

    const foto = await inserisci({ fileType: 'foto', uploadId: programmato, autore: randomUUID() })
    expect((await riga(foto)).programmata_per).toBeNull()
    const videoSenzaProgrammata = await inserisci({ fileType: 'video', uploadId: normale })
    expect((await riga(videoSenzaProgrammata)).programmata_per).toBeNull()
    const videoSenzaIntento = await inserisci({ fileType: 'video', uploadId: randomUUID() })
    expect((await riga(videoSenzaIntento)).programmata_per).toBeNull()
    const videoSenzaUpload = await inserisci({ fileType: 'video', uploadId: null })
    expect((await riga(videoSenzaUpload)).programmata_per).toBeNull()
  })

  it('13 · permessi: nessuno tranne service_role può eseguire le funzioni', async () => {
    const firme = [
      'public.gallery_publish_photo_programmata(uuid,uuid,uuid,jsonb)',
      'public.video_galleria_intent_apri_programmata(uuid,uuid,text,text,bigint,text,numeric,uuid[],boolean,text[],text,bytea,bytea,timestamptz,timestamptz)',
      'public.galleria_programmate_rilascia(uuid,boolean,integer)',
      'public.galleria_programmata_video_nasce_nascosta()',
    ]
    for (const firma of firme) {
      const r = await db.query<{ anon: boolean; auth: boolean; servizio: boolean }>(
        `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS auth,
                has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') AS servizio`,
        [firma],
      )
      expect(r.rows[0], firma).toEqual({ anon: false, auth: false, servizio: true })
    }
  })

  it('14 · anno_colonne_esenti: la galleria prende le cinque colonne nuove, tutte le altre tabelle restano identiche', async () => {
    const vecchioTesto = migrazione('_anno_passaggio_da_fare.sql')
    const vecchia = funzione(vecchioTesto, 'anno_colonne_esenti')
    const nuova = funzione(sezione(2), 'anno_colonne_esenti')
    // Ogni tabella nominata in un WHEN della funzione vecchia, più una che non c'è.
    const tabelle = [...vecchia.matchAll(/WHEN '([a-z_0-9]+)' THEN/g)].map((m) => m[1])
    expect(tabelle).toContain('galleria_media_v2')
    expect(tabelle.length).toBeGreaterThanOrEqual(12)
    tabelle.push('tabella_che_non_esiste')

    const prova = new PGlite()
    try {
      await prova.exec(RUOLI)
      const leggi = async () => {
        const out: Record<string, string[]> = {}
        for (const t of tabelle) {
          const r = await prova.query<{ c: string[] }>('SELECT public.anno_colonne_esenti($1) AS c', [t])
          out[t] = r.rows[0].c
        }
        return out
      }
      await prova.exec(vecchia)
      const prima = await leggi()
      await prova.exec(sezione(2))
      const dopo = await leggi()

      expect(prima.galleria_media_v2).toEqual(['target_classes', 'target_section_ids'])
      expect(dopo.galleria_media_v2).toEqual([...prima.galleria_media_v2, ...COLONNE_NUOVE])
      for (const t of tabelle.filter((x) => x !== 'galleria_media_v2')) expect(dopo[t], t).toEqual(prima[t])
      expect(nuova.length).toBeGreaterThan(100)
    } finally {
      await prova.close()
    }
  })
  it('15 · il rilascio passa su una riga di un anno CHIUSO, attraverso la guardia vera dell’anno (programmata a cavallo del cambio d’anno)', async () => {
    const ANNO = '77777777-7777-4777-8777-777777777777'
    const vecchio = migrazione('_anno_passaggio_da_fare.sql')
    // L'impalcatura minima per la guardia VERA (le due funzioni sono copiate dal file, non riscritte): le tre tabelle che legge,
    // la sede della riga (la sola funzione stub: la galleria porta `scuola_id`) e il trigger di `galleria_media_v2`.
    await db.exec(`
      ALTER TABLE public.galleria_media_v2 ADD COLUMN IF NOT EXISTS anno_id uuid;
      CREATE TABLE public.anno_regole (id boolean PRIMARY KEY DEFAULT true, controlli_rigidi boolean NOT NULL DEFAULT false,
        guardia_attiva boolean NOT NULL DEFAULT true, dichiarato_transitorio boolean NOT NULL DEFAULT false, guardia_osserva boolean NOT NULL DEFAULT false);
      INSERT INTO public.anno_regole DEFAULT VALUES;
      CREATE TABLE public.anno_tabelle (tabella text PRIMARY KEY, modo text NOT NULL, colonna_data text, colonna_data_riserva text, via_sede text,
        madre_tabella text, madre_colonna text, colonna_creazione text, rigida boolean NOT NULL DEFAULT false, segue_data boolean NOT NULL DEFAULT false,
        guardia text NOT NULL DEFAULT 'piena', riserva_permanente boolean NOT NULL DEFAULT false, sede_facoltativa boolean NOT NULL DEFAULT false);
      INSERT INTO public.anno_tabelle (tabella, modo, colonna_data, via_sede, colonna_creazione)
        VALUES ('galleria_media_v2', 'data', 'created_at', 'scuola_id', 'created_at');
      CREATE TABLE public.anni_sede (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scuola_id uuid NOT NULL, anno_id uuid NOT NULL, stato text NOT NULL, inizio date);
      INSERT INTO public.anni_sede (scuola_id, anno_id, stato, inizio) VALUES ('${SEDE}', '${ANNO}', 'chiuso', '2025-09-01');
      CREATE FUNCTION public.anno_guardia_sede(p_tabella text, p_riga jsonb, p_livello integer DEFAULT 0) RETURNS uuid
        LANGUAGE sql AS $f$ SELECT (p_riga ->> 'scuola_id')::uuid $f$;
    `)
    await db.exec(funzione(vecchio, 'anno_guardia_verifica'))
    await db.exec(funzione(vecchio, 'anno_assegna_e_verifica'))
    const id = await inserisci({ programmata: "now() - interval '2 hours'" })
    await db.query('UPDATE public.galleria_media_v2 SET anno_id = $2 WHERE id = $1', [id, ANNO])
    await db.exec(`CREATE TRIGGER trg_zz_anno_assegna_e_verifica BEFORE INSERT OR UPDATE OR DELETE ON public.galleria_media_v2
      FOR EACH ROW EXECUTE FUNCTION public.anno_assegna_e_verifica();`)
    try {
      // Controllo che la guardia sia VIVA: una correzione di contenuto sulla stessa riga è rifiutata.
      await expect(db.query('UPDATE public.galleria_media_v2 SET caption = $2 WHERE id = $1', [id, 'ritocco'])).rejects.toThrow(/ANNO_CHIUSO/)
      // Il rilascio, che tocca solo le colonne esenti, passa.
      const esiti = await rilascia(null, false, 10)
      expect(esiti.map((e) => e.esito)).toEqual(['uscita'])
      const r = await riga(id)
      expect(r.programmata_per).toBeNull()
      expect(messo(r.pubblicata_il)).toBe(true)
    } finally {
      await db.exec('DROP TRIGGER trg_zz_anno_assegna_e_verifica ON public.galleria_media_v2')
    }
  })
})
