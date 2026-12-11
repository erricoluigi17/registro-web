-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- SOLO PER IL DATABASE DELLA CI (`kidville-web-ci`). Sta fuori da `supabase/migrations/` apposta: l'integrazione
-- non la applica mai in produzione. Si lancia a mano con «DB migrate (CI)».
--
-- COSA È: le SEZIONI 1, 3 e 5 di `20261210185317_galleria_programmata_schema.sql`, copiate alla lettera (lo controlla
-- `__tests__/db/galleria-programmata-ci.test.ts`): colonne, foto programmata, porta d'uscita.
--
-- COSA NON C'È, E PERCHÉ:
--   · SEZIONI 6 e 7 (chi vede, chi viene avvisato): ridefiniscono funzioni che poggiano sull'anno scolastico e sugli
--     storici, che la CI non ha. Si creerebbero senza errore e si romperebbero quando qualcuno le chiama. Senza, la CI
--     usa il ripiego del server (`programmata_per IS NULL`) e la coda notifiche di sempre.
--   · SEZIONI 2 e 4 (esenzioni dell'anno, video programmato): la prova E2E carica una foto, non le usa.
--   · `20261210194105_galleria_programmata_cron.sql`: la CI non ha `pg_cron`.
--
-- `app_log` sulla CI NON c'è, e non è un presupposto: la sezione 5 la usa solo per annotare un rilascio fallito,
-- dentro un blocco che inghiotte l'errore. Senza tabella, quel rilascio lascia un `WARNING` e il giro prosegue.
--
-- Ri-eseguibile. Se manca un presupposto si ferma al primo blocco e la transazione non lascia niente.
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ═══ PRESUPPOSTI · solo lettura ═══
-- Gli avvisi (`NOTICE`) raccontano nel log com'è fatto il database della CI; l'errore ferma tutto prima di scrivere.
DO $$
DECLARE
  manca text[] := ARRAY[]::text[];
  c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['galleria_media_v2', 'gallery_photo_uploads', 'video_intents', 'alunni'] LOOP
    IF to_regclass('public.' || c) IS NULL THEN
      manca := manca || ('tabella ' || c);
    END IF;
  END LOOP;

  FOREACH c IN ARRAY ARRAY['galleria_media_v2.scuola_id', 'galleria_media_v2.uploaded_by', 'galleria_media_v2.upload_id',
                           'galleria_media_v2.upload_payload_hash', 'galleria_media_v2.tag_students',
                           'galleria_media_v2.eliminato_il', 'galleria_media_v2.file_rimosso_il',
                           'alunni.scuola_id', 'alunni.consenso_privacy'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = split_part(c, '.', 1) AND column_name = split_part(c, '.', 2)
    ) THEN
      manca := manca || ('colonna ' || c);
    END IF;
  END LOOP;

  IF to_regprocedure('public.gallery_publish_photo(uuid,uuid,uuid,jsonb)') IS NULL THEN
    manca := manca || 'funzione gallery_publish_photo'::text;
  END IF;

  -- Se la CI avesse la pagina del genitore in SQL, questa sarebbe la versione di PRIMA: mostrerebbe alle famiglie
  -- anche i contenuti programmati. Meglio fermarsi e guardare.
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'galleria_pagina_genitore') THEN
    manca := manca || 'assenza di galleria_pagina_genitore (c''è: servono anche le SEZIONI 6 e 7)'::text;
  END IF;

  RAISE NOTICE 'CI: galleria_media_v2.anno_id presente = %', EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'galleria_media_v2' AND column_name = 'anno_id');
  RAISE NOTICE 'CI: tabella anni_sede presente = %', to_regclass('public.anni_sede') IS NOT NULL;
  RAISE NOTICE 'CI: notifiche_galleria_accoda presente = %', EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'notifiche_galleria_accoda');
  RAISE NOTICE 'CI: tabella app_log presente = %', to_regclass('public.app_log') IS NOT NULL;

  IF cardinality(manca) > 0 THEN
    RAISE EXCEPTION 'Presupposti mancanti sul database della CI, niente applicato: %', array_to_string(manca, ', ');
  END IF;
END;
$$;

-- ═══ SEZIONE 1 · colonne, vincoli, indici ═══

ALTER TABLE public.galleria_media_v2
  ADD COLUMN IF NOT EXISTS programmata_per timestamptz,
  ADD COLUMN IF NOT EXISTS pubblicata_il timestamptz,
  ADD COLUMN IF NOT EXISTS annuncio_il timestamptz,
  ADD COLUMN IF NOT EXISTS trattenuta_il timestamptz,
  ADD COLUMN IF NOT EXISTS trattenuta_motivo text;

ALTER TABLE public.video_intents
  ADD COLUMN IF NOT EXISTS programmata_per timestamptz;

DO $$
BEGIN
  -- Un contenuto fermo ha sempre un motivo, e il motivo è uno dei due che conosciamo.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.galleria_media_v2'::regclass
      AND conname = 'galleria_media_v2_trattenuta_motivo_chk'
  ) THEN
    ALTER TABLE public.galleria_media_v2
      ADD CONSTRAINT galleria_media_v2_trattenuta_motivo_chk
      CHECK (trattenuta_motivo IN ('liberatoria', 'ripristino'));
  END IF;

  -- Fermo = ha un motivo; e si può fermare solo ciò che è ancora programmato.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.galleria_media_v2'::regclass
      AND conname = 'galleria_media_v2_trattenuta_coerente_chk'
  ) THEN
    ALTER TABLE public.galleria_media_v2
      ADD CONSTRAINT galleria_media_v2_trattenuta_coerente_chk
      CHECK ((trattenuta_il IS NULL) = (trattenuta_motivo IS NULL)
             AND (trattenuta_il IS NULL OR programmata_per IS NOT NULL));
  END IF;

  -- Uscito = non più programmato; e si annuncia solo ciò che è uscito.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.galleria_media_v2'::regclass
      AND conname = 'galleria_media_v2_uscita_coerente_chk'
  ) THEN
    ALTER TABLE public.galleria_media_v2
      ADD CONSTRAINT galleria_media_v2_uscita_coerente_chk
      CHECK ((pubblicata_il IS NULL OR programmata_per IS NULL)
             AND (annuncio_il IS NULL OR pubblicata_il IS NOT NULL));
  END IF;
END;
$$;

-- Il giro cerca solo ciò che è ancora programmato; l'avviso solo ciò che è uscito e non è stato annunciato.
CREATE INDEX IF NOT EXISTS galleria_media_v2_programmate_idx
  ON public.galleria_media_v2 (programmata_per)
  WHERE programmata_per IS NOT NULL;

CREATE INDEX IF NOT EXISTS galleria_media_v2_uscite_da_annunciare_idx
  ON public.galleria_media_v2 (pubblicata_il)
  WHERE pubblicata_il IS NOT NULL AND annuncio_il IS NULL;

-- ═══ SEZIONE 3 · foto programmata ═══

-- Chiama `gallery_publish_photo` con il payload INTERO: l'orario entra nell'impronta dell'idempotenza, quindi un
-- replay con un orario diverso dà UPLOAD_CONFLICT da solo. Solo se la riga è NUOVA scrive `programmata_per`
-- (nella stessa transazione: nessun altro la vede prima): un replay dopo il rilascio non la ri-nasconde.
CREATE OR REPLACE FUNCTION public.gallery_publish_photo_programmata(
  p_owner_id uuid, p_scuola_id uuid, p_upload_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  risultato jsonb;
  media public.galleria_media_v2%ROWTYPE;
BEGIN
  IF p_upload_id IS NULL OR nullif(p_payload->>'programmata_per', '') IS NULL THEN
    RAISE EXCEPTION 'Pubblicazione programmata non valida' USING ERRCODE = '22023';
  END IF;
  risultato := public.gallery_publish_photo(p_owner_id, p_scuola_id, p_upload_id, p_payload);
  IF coalesce((risultato->>'ok')::boolean, false) AND coalesce((risultato->>'created')::boolean, false) THEN
    UPDATE public.galleria_media_v2
       SET programmata_per = (p_payload->>'programmata_per')::timestamptz
     WHERE id = (risultato#>>'{media,id}')::uuid
    RETURNING * INTO STRICT media;
    risultato := jsonb_set(risultato, '{media}', to_jsonb(media) - 'upload_payload_hash');
  END IF;
  RETURN risultato;
END;
$$;

REVOKE ALL ON FUNCTION public.gallery_publish_photo_programmata(uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gallery_publish_photo_programmata(uuid, uuid, uuid, jsonb)
  TO service_role;

-- ═══ SEZIONE 5 · porta d'uscita ═══

-- L'UNICO punto in cui un contenuto programmato diventa visibile. Due versi, e nient'altro:
--   · giro        `p_media_id` NULL  e `p_subito` false: ciò che è scaduto (`programmata_per <= now()`) e non è fermo,
--                 dal più vecchio, al più `p_limite` righe (predefinito 200, tetto 500). `SKIP LOCKED`: due giri
--                 insieme non si pestano i piedi.
--   · immediato   `p_media_id` valorizzato e `p_subito` true: quella riga sola, anche se futura o già ferma
--                 («pubblica ora», «ripristina»). ASPETTA il lucchetto: prima del ciclo prende la riga con un
--                 `FOR UPDATE` semplice; se nel frattempo il giro l'ha fatta uscire, il cursore (che poi non la salta,
--                 perché il lucchetto è ormai di questa transazione) rilegge lo stato nuovo e non la trova più:
--                 zero righe, che a quel punto è la verità.
-- «Tutto subito» (`p_media_id` NULL con `p_subito` true) non esiste, e ogni altra combinazione solleva 22023.
-- Una riga nel cestino, già uscita o con il file rimosso non si tocca mai.
--
-- Esce solo se la liberatoria regge: con due o più id DISTINTI in `tag_students`, ognuno deve avere in `alunni` una
-- riga della sede del media con `consenso_privacy` vero (NULL e falso valgono no); `tag_students` NULL è un elenco
-- vuoto. Altrimenti `trattenuta_il = now()` e motivo `liberatoria` (anche se era ferma per `ripristino`), e
-- `programmata_per` non cambia. Una riga che esce: `programmata_per` NULL, `pubblicata_il = now()`, fermo azzerato;
-- `annuncio_il` non si tocca qui (lo scrive chi avvisa le famiglie).
--
-- Ogni riga è un blocco a sé: se il suo UPDATE fallisce, si scrive un `error` in `app_log` (solo uuid e sqlstate,
-- mai il testo dell'errore) e si passa alla successiva, come fa `storici_tick`. Un log che non si scrive non ferma niente.
CREATE OR REPLACE FUNCTION public.galleria_programmate_rilascia(
  p_media_id uuid, p_subito boolean, p_limite integer
) RETURNS TABLE (media_id uuid, sede_id uuid, autore_id uuid, esito text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tetto integer := least(greatest(coalesce(p_limite, 200), 1), 500);
  r record;
  v_distinti integer;
  v_ferma boolean;
BEGIN
  IF NOT ((p_media_id IS NULL AND p_subito IS NOT DISTINCT FROM false)
          OR (p_media_id IS NOT NULL AND p_subito IS NOT DISTINCT FROM true)) THEN
    RAISE EXCEPTION 'Rilascio non valido: o il giro (nessun media, non subito) o un media solo (subito)'
      USING ERRCODE = '22023';
  END IF;

  -- Verso immediato: aspetta il lucchetto invece di saltare la riga (il cursore sotto usa SKIP LOCKED).
  IF p_media_id IS NOT NULL THEN
    PERFORM 1 FROM public.galleria_media_v2 WHERE id = p_media_id FOR UPDATE;
  END IF;

  FOR r IN
    SELECT m.id, m.scuola_id, m.uploaded_by, m.tag_students
      FROM public.galleria_media_v2 m
     WHERE m.programmata_per IS NOT NULL
       AND m.eliminato_il IS NULL
       AND m.file_rimosso_il IS NULL
       AND CASE WHEN p_media_id IS NULL
                THEN m.programmata_per <= now() AND m.trattenuta_il IS NULL
                ELSE m.id = p_media_id END
     ORDER BY m.programmata_per, m.id
     LIMIT v_tetto
       FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      SELECT count(DISTINCT t.id) INTO v_distinti
        FROM unnest(coalesce(r.tag_students, ARRAY[]::uuid[])) AS t(id)
       WHERE t.id IS NOT NULL;
      v_ferma := v_distinti >= 2 AND EXISTS (
        SELECT 1
          FROM (SELECT DISTINCT u.id FROM unnest(r.tag_students) AS u(id) WHERE u.id IS NOT NULL) d
         WHERE NOT EXISTS (
           SELECT 1 FROM public.alunni a
            WHERE a.id = d.id AND a.scuola_id = r.scuola_id AND a.consenso_privacy IS TRUE
         )
      );

      IF v_ferma THEN
        UPDATE public.galleria_media_v2
           SET trattenuta_il = now(), trattenuta_motivo = 'liberatoria'
         WHERE id = r.id;
        media_id := r.id; sede_id := r.scuola_id; autore_id := r.uploaded_by; esito := 'trattenuta';
      ELSE
        UPDATE public.galleria_media_v2
           SET programmata_per = NULL, pubblicata_il = now(), trattenuta_il = NULL, trattenuta_motivo = NULL
         WHERE id = r.id;
        media_id := r.id; sede_id := r.scuola_id; autore_id := r.uploaded_by; esito := 'uscita';
      END IF;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.app_log (livello, evento, sorgente, messaggio, fingerprint, contesto)
        VALUES ('error', 'cron', 'server', 'galleria: rilascio di un contenuto programmato non riuscito',
                'galleria-programmate:rilascio-fallito',
                jsonb_build_object('campi', jsonb_build_object(
                  'operazione', 'galleria-programmate', 'esito', 'rilascio-fallito',
                  'entita_id', r.id, 'sqlstate', SQLSTATE)))
        ON CONFLICT (fingerprint, giorno) DO UPDATE
          SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'galleria: rilascio fallito, log non scritto [%]', SQLSTATE;
      END;
    END;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.galleria_programmate_rilascia(uuid, boolean, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.galleria_programmate_rilascia(uuid, boolean, integer)
  TO service_role;

-- PostgREST deve rileggere lo schema, o le colonne e le funzioni nuove restano invisibili all'API.
NOTIFY pgrst, 'reload schema';
