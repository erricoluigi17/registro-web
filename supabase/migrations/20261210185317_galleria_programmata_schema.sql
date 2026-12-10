-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 1 · colonne, scrittura programmata, porta d'uscita
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
--
-- COSA FA:
--   · SEZIONE 1: cinque colonne su `galleria_media_v2` (`programmata_per`, `pubblicata_il`, `annuncio_il`,
--     `trattenuta_il`, `trattenuta_motivo`) e `video_intents.programmata_per`, con tre vincoli di coerenza e due
--     indici parziali. Le righe che ci sono già restano come sono: tutte le colonne nuove nascono NULL.
--   · SEZIONE 2: `anno_colonne_esenti` ridefinita (copia dell'ultima, 20261112181554) con le cinque colonne nuove
--     fra le esenti della galleria: il rilascio di un contenuto caricato in un anno poi chiuso tocca solo queste.
--   · SEZIONE 3: `gallery_publish_photo_programmata`, la foto che nasce nascosta fino a `programmata_per`.
--   · SEZIONE 4: `video_galleria_intent_apri_programmata` e il trigger `galleria_programmata_video_nasce_nascosta`:
--     il video, quando l'elaborazione lo pubblica, nasce con l'orario dell'intento.
--   · SEZIONE 5: `galleria_programmate_rilascia`, la PORTA D'USCITA: l'unico punto in cui un contenuto
--     programmato diventa visibile. Due versi soli: il giro (`p_media_id` NULL, `p_subito` false: tutto ciò che
--     è scaduto) e l'immediato (`p_media_id` + `p_subito` true: una riga sola, anche se futura o ferma).
--     La liberatoria si ricontrolla qui, all'uscita (stessa regola di `studentiSenzaConsenso`,
--     `src/lib/gallery/privacy.ts`): con due o più bambini distinti, tutti della sede del media e con
--     `consenso_privacy` vero. Se manca, la riga resta ferma (`trattenuta_il`, motivo `liberatoria`).
--
-- Non cambia niente per chi non programma: senza `programmata_per` nessuna riga è nascosta, e
-- `pubblicata_il` serve solo a chi poi avvisa le famiglie. Il codice che nomina le colonne nuove degrada
-- su 42703 / PGRST204 / PGRST202 / 42883 finché la migrazione non è applicata (la CI non le ha).
--
-- Mai l'uuid di una sede. Ogni funzione: search_path fisso, REVOKE da PUBLIC/anon/authenticated, solo service_role.
-- Idempotente: ADD COLUMN IF NOT EXISTS, vincoli creati solo se mancano, CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
--
-- COME SI VERIFICA, dopo il merge
--   Le colonne ci sono (atteso: 6 righe):
--     SELECT table_name, column_name FROM information_schema.columns
--      WHERE table_schema = 'public'
--        AND ((table_name = 'galleria_media_v2' AND column_name IN
--              ('programmata_per','pubblicata_il','annuncio_il','trattenuta_il','trattenuta_motivo'))
--          OR (table_name = 'video_intents' AND column_name = 'programmata_per'));
--   Le tre funzioni e il trigger (atteso: 4 funzioni, 1 trigger):
--     SELECT proname FROM pg_proc WHERE proname IN ('gallery_publish_photo_programmata',
--       'video_galleria_intent_apri_programmata','galleria_programmate_rilascia',
--       'galleria_programmata_video_nasce_nascosta');
--     SELECT tgname FROM pg_trigger WHERE tgname = 'galleria_programmata_video_nasce_nascosta';
--   Nessuna riga programmata e già visibile (atteso: 0):
--     SELECT count(*) FROM public.galleria_media_v2 WHERE programmata_per IS NOT NULL AND pubblicata_il IS NOT NULL;
--   Nel repo: __tests__/db/galleria-programmata-scrittura.test.ts (PGlite).
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   Le tre funzioni e il trigger si tolgono; `anno_colonne_esenti` torna alla definizione di
--   20261112181554_anno_passaggio_da_fare.sql; le colonne restano (sono tutte NULL se nessuno ha programmato,
--   e togliere una colonna con dati è una scelta del titolare, non di un revert).
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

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

-- ═══ SEZIONE 2 · esenzioni dell'anno ═══

-- Le colonne esenti: l'elenco di `20261112181554_anno_passaggio_da_fare.sql`, con un solo cambio: la riga della galleria
-- prende le cinque colonne della pubblicazione programmata. Un contenuto caricato in un anno poi chiuso deve poter
-- uscire (e un'uscita ferma per liberatoria deve poter essere riscritta): il rilascio tocca solo queste colonne.
CREATE OR REPLACE FUNCTION public.anno_colonne_esenti(p_tabella text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_tabella
           WHEN 'pagamenti' THEN ARRAY['stato', 'importo_pagato', 'data_incasso', 'ultimo_sollecito_il', 'aggiornato_il',
                                       'fattura_aruba_id', 'fattura_stato', 'fattura_pdf_path', 'fattura_emessa_il',
                                       'fattura_causale']
           WHEN 'frequenze' THEN ARRAY['moduli_completi', 'quota_saldata']
           WHEN 'chat_messages' THEN ARRAY['read_at', 'delivered_at']
           WHEN 'sections' THEN ARRAY['name']
           WHEN 'registro_orario' THEN ARRAY['classe_sezione', 'storico_versione']
           WHEN 'avvisi' THEN ARRAY['target_classes', 'target_section_ids']
           WHEN 'galleria_media_v2' THEN ARRAY['target_classes', 'target_section_ids', 'programmata_per', 'pubblicata_il',
                                               'annuncio_il', 'trattenuta_il', 'trattenuta_motivo']
           WHEN 'firme_docenti' THEN ARRAY['storico_versione']
           WHEN 'note_disciplinari' THEN ARRAY['storico_versione']
           WHEN 'valutazioni' THEN ARRAY['storico_versione', 'periodo_id']
           WHEN 'giustifiche_didattiche' THEN ARRAY['periodo_id']
           WHEN 'armadietto_richieste' THEN ARRAY['promemoria_inviato_il']
           ELSE ARRAY[]::text[]
         END
$$;

REVOKE ALL ON FUNCTION public.anno_colonne_esenti(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anno_colonne_esenti(text) TO service_role;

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

-- ═══ SEZIONE 4 · video programmato ═══

-- Apertura e orario diventano visibili insieme: l'elaborazione non può trovare un intento privo del suo orario e
-- pubblicare il video subito. L'orario fa parte dell'identità dell'intento: ripetuto con un altro, è un conflitto.
CREATE OR REPLACE FUNCTION public.video_galleria_intent_apri_programmata(
  p_owner_id uuid,
  p_scuola_id uuid,
  p_idempotency_key text,
  p_original_path text,
  p_byte bigint,
  p_mime text,
  p_durata_s numeric,
  p_tag_alunni uuid[],
  p_broadcast boolean,
  p_classi text[],
  p_trasporto text,
  p_sha256 bytea,
  p_token_hash bytea,
  p_token_scade_il timestamptz,
  p_programmata_per timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  risultato jsonb;
  intento public.video_intents%ROWTYPE;
BEGIN
  IF p_programmata_per IS NULL THEN
    RAISE EXCEPTION 'Orario di pubblicazione video non valido' USING ERRCODE = '22023';
  END IF;
  risultato := public.video_galleria_intent_apri(p_owner_id, p_scuola_id, p_idempotency_key, p_original_path,
    p_byte, p_mime, p_durata_s, p_tag_alunni, p_broadcast, p_classi, p_trasporto, p_sha256, p_token_hash,
    p_token_scade_il);
  IF coalesce((risultato->>'ok')::boolean, false) THEN
    SELECT * INTO STRICT intento FROM public.video_intents
      WHERE id = (risultato#>>'{intent,id}')::uuid FOR UPDATE;
    IF coalesce((risultato->>'ripetuta')::boolean, false) THEN
      IF intento.programmata_per IS DISTINCT FROM p_programmata_per THEN
        RETURN jsonb_build_object('ok', false, 'code', 'IDEMPOTENCY_CONFLICT');
      END IF;
    ELSE
      UPDATE public.video_intents SET programmata_per = p_programmata_per
        WHERE id = intento.id RETURNING * INTO intento;
    END IF;
    risultato := jsonb_set(risultato, '{intent}', to_jsonb(intento) - 'tag_alunni');
  END IF;
  RETURN risultato;
END;
$$;

REVOKE ALL ON FUNCTION public.video_galleria_intent_apri_programmata(uuid, uuid, text, text, bigint, text, numeric, uuid[], boolean, text[], text, bytea, bytea, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.video_galleria_intent_apri_programmata(uuid, uuid, text, text, bigint, text, numeric, uuid[], boolean, text[], text, bytea, bytea, timestamptz, timestamptz)
  TO service_role;

-- `video_galleria_pubblica` inserisce la riga della galleria con `upload_id` = id dell'intento: da lì il trigger
-- copia l'orario. Il video nasce già nascosto, senza una finestra in cui sarebbe visibile. SECURITY DEFINER perché
-- legge `video_intents`, che chi inserisce potrebbe non poter leggere.
CREATE OR REPLACE FUNCTION public.galleria_programmata_video_nasce_nascosta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF new.file_type = 'video' AND new.upload_id IS NOT NULL AND new.programmata_per IS NULL THEN
    SELECT vi.programmata_per INTO new.programmata_per
      FROM public.video_intents vi WHERE vi.id = new.upload_id;
  END IF;
  RETURN new;
END;
$$;

REVOKE ALL ON FUNCTION public.galleria_programmata_video_nasce_nascosta() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.galleria_programmata_video_nasce_nascosta() TO service_role;

DROP TRIGGER IF EXISTS galleria_programmata_video_nasce_nascosta ON public.galleria_media_v2;
CREATE TRIGGER galleria_programmata_video_nasce_nascosta
  BEFORE INSERT ON public.galleria_media_v2
  FOR EACH ROW EXECUTE FUNCTION public.galleria_programmata_video_nasce_nascosta();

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
