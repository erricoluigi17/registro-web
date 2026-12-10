-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 1-2 · colonne, scrittura programmata, porta d'uscita, visibilità, avvisi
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
--   · SEZIONE 6: CHI VEDE. `media_visibili_genitore` e `galleria_pagina_genitore` ridefinite (copie delle ultime):
--     un contenuto con `programmata_per` non lo vede nessuna famiglia; il giorno di un contenuto, per chi lo vede,
--     è quello dell'uscita (`coalesce(pubblicata_il, created_at)`), e la pagina ordina e filtra per quel momento.
--   · SEZIONE 7: CHI VIENE AVVISATO. `notifiche_galleria_accoda` torna 0 per un contenuto con `programmata_per`;
--     `storici_galleria_ritira_alla_modifica` calcola il giorno dell'avviso da ritirare dall'uscita, non dal caricamento.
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
--   Le funzioni della visibilità e degli avvisi nominano le colonne nuove (atteso: 4 righe, tutte vere):
--     SELECT proname, pg_get_functiondef(oid) LIKE '%programmata_per%' OR pg_get_functiondef(oid) LIKE '%pubblicata_il%'
--       FROM pg_proc WHERE proname IN ('media_visibili_genitore','galleria_pagina_genitore',
--       'notifiche_galleria_accoda','storici_galleria_ritira_alla_modifica');
--     Il corpo di `media_visibili_genitore` in produzione nomina `programmata_per` (atteso: true):
--     SELECT pg_get_functiondef('public.media_visibili_genitore(uuid)'::regprocedure) LIKE '%m.programmata_per IS NULL%';
--   Nel repo: __tests__/db/galleria-programmata-scrittura.test.ts, galleria-programmata-visibilita.test.ts e
--   __tests__/lib/galleria-programmata-avvisi-sql.test.ts (PGlite).
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   Le tre funzioni e il trigger si tolgono; `anno_colonne_esenti` torna alla definizione di
--   20261112181554_anno_passaggio_da_fare.sql; le quattro funzioni delle SEZIONI 6 e 7 tornano alle definizioni di
--   20261108170148_anno_visibilita_genitore_funzioni.sql, 20261108221856_anno_galleria_pagina_genitore.sql,
--   20261019223123_battiti_app_log_che_contano.sql e 20261015183000_storici_stampe_rettifiche.sql; le colonne restano (sono tutte NULL se nessuno ha programmato,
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

-- ═══ SEZIONE 6 · visibilità ═══

-- CHI VEDE. Due funzioni ridefinite, copie delle ultime (`20261108170148_anno_visibilita_genitore_funzioni.sql` e
-- `20261108221856_anno_galleria_pagina_genitore.sql`; il 10/12/2026 coincidono con la produzione), con questi soli cambi:
--   · `media_visibili_genitore`, nel CTE `foto`: `AND m.programmata_per IS NULL` (un contenuto programmato, fermo o no,
--     non lo vede nessuna famiglia) e il giorno di un contenuto senza `giorno_competenza` diventa quello dell'USCITA,
--     `coalesce(m.pubblicata_il, m.created_at)`, in entrambi i punti dove oggi c'è `m.created_at`: un broadcast caricato
--     il giorno prima dell'ingresso di un bambino e uscito il giorno dopo è suo, e non lo era per un giorno solo.
--   · `galleria_pagina_genitore`: il momento che ordina e filtra la pagina è `coalesce(pubblicata_il, created_at)`
--     (chiamato `quando`): una foto uscita adesso sta in cima, anche se caricata ieri.
-- La policy RLS del genitore chiama già `media_visibili_genitore`: non si tocca. Le firme e i permessi restano quelli di oggi.

CREATE OR REPLACE FUNCTION public.media_visibili_genitore(p_utente uuid)
RETURNS TABLE (media_id uuid, alunno_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_storico_completo   CONSTANT date := DATE '2026-10-15';
  c_giorno_riempimento CONSTANT date := DATE '2026-11-07';
  v_figlio  record;
  v_confine date;
  v_fr_sez  uuid[];
  v_fr_dal  date[];
  v_fr_al   date[];
  v_st_sez  uuid[];
  v_st_dal  date[];
  v_st_al   date[];
  v_sezioni uuid[];
BEGIN
  IF to_regclass('public.galleria_media_v2') IS NULL THEN
    RETURN;
  END IF;

  FOR v_figlio IN
    SELECT a.alunno_id, a.frequenza_id, a.scuola_id FROM public.figli_attivi(p_utente) a
  LOOP
    WITH RECURSIVE catena (id, continua_da) AS (
      SELECT f.id, f.continua_da
        FROM public.frequenze f
       WHERE f.id = v_figlio.frequenza_id
      UNION
      SELECT p.id, p.continua_da
        FROM catena c
        JOIN public.frequenze p ON p.id = c.continua_da
       WHERE p.alunno_id = v_figlio.alunno_id
         AND p.scuola_id = v_figlio.scuola_id
         AND p.stato IN ('in_attesa', 'iscritto')
    ),
    anelli AS (
      SELECT f.section_id,
             CASE WHEN f.origine = 'recupero' AND public.giorno_roma(f.creata_il) <= c_giorno_riempimento
                  THEN s.inizio
                  ELSE f.data_ingresso
             END AS dal,
             CASE WHEN f.id = v_figlio.frequenza_id
                  THEN f.data_uscita
                  ELSE coalesce(f.data_uscita, s.fine)
             END AS al
        FROM catena c
        JOIN public.frequenze f ON f.id = c.id
        JOIN public.anni_sede s ON s.id = f.anno_sede_id
    )
    SELECT min(a.dal), array_agg(a.section_id), array_agg(a.dal), array_agg(a.al)
      INTO v_confine, v_fr_sez, v_fr_dal, v_fr_al
      FROM anelli a;

    IF to_regclass('public.alunni_classi_storico') IS NOT NULL THEN
      SELECT array_agg(h.section_id), array_agg(h.dal), array_agg(h.al)
        INTO v_st_sez, v_st_dal, v_st_al
        FROM public.alunni_classi_storico h
       WHERE h.alunno_id = v_figlio.alunno_id
         AND h.scuola_id = v_figlio.scuola_id;
    END IF;
    v_sezioni := array_remove(v_st_sez || v_fr_sez, NULL);

    RETURN QUERY
      WITH foto AS NOT MATERIALIZED (
        SELECT m.id, m.tag_students, m.is_broadcast, m.target_section_ids, m.target_classes,
               coalesce(m.giorno_competenza, public.giorno_roma(coalesce(m.pubblicata_il, m.created_at))) AS giorno
          FROM public.galleria_media_v2 m
         WHERE m.scuola_id = v_figlio.scuola_id
           AND m.eliminato_il IS NULL
           AND m.programmata_per IS NULL
           AND coalesce(m.giorno_competenza, public.giorno_roma(coalesce(m.pubblicata_il, m.created_at))) >= v_confine
      )
      SELECT t.id, v_figlio.alunno_id
        FROM foto t
       WHERE t.tag_students @> ARRAY[v_figlio.alunno_id]
      UNION
      SELECT b.id, v_figlio.alunno_id
        FROM foto b
       WHERE b.is_broadcast = true
         AND coalesce(cardinality(b.target_section_ids), 0) = 0
         AND coalesce(cardinality(b.target_classes), 0) = 0
         AND EXISTS (
           SELECT 1 FROM unnest(v_fr_dal, v_fr_al) AS p(dal, al)
            WHERE b.giorno >= p.dal AND (p.al IS NULL OR b.giorno <= p.al)
         )
      UNION
      SELECT d.id, v_figlio.alunno_id
        FROM foto d
       WHERE d.target_section_ids && v_sezioni
         AND (
           EXISTS (
             SELECT 1 FROM unnest(v_st_sez, v_st_dal, v_st_al) AS h(section_id, dal, al)
              WHERE h.section_id = ANY (d.target_section_ids)
                AND h.dal <= d.giorno AND (h.al IS NULL OR d.giorno < h.al)
           )
           OR (
             d.giorno < c_storico_completo
             AND NOT EXISTS (
               SELECT 1 FROM unnest(v_st_dal, v_st_al) AS h(dal, al)
                WHERE h.dal <= d.giorno AND (h.al IS NULL OR d.giorno < h.al)
             )
             AND EXISTS (
               SELECT 1 FROM unnest(v_fr_sez, v_fr_dal, v_fr_al) AS p(section_id, dal, al)
                WHERE p.section_id = ANY (d.target_section_ids)
                  AND d.giorno >= p.dal AND (p.al IS NULL OR d.giorno <= p.al)
             )
           )
         );
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION public.media_visibili_genitore(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.media_visibili_genitore(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.galleria_pagina_genitore(
  p_utente uuid,
  p_alunno uuid,
  p_dal timestamptz DEFAULT NULL,
  p_al timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (media_id uuid, totale bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
    WITH foto AS (
      SELECT DISTINCT g.id, coalesce(g.pubblicata_il, g.created_at) AS quando
        FROM public.media_visibili_genitore(p_utente) v
        JOIN public.galleria_media_v2 g ON g.id = v.media_id
       WHERE v.alunno_id = p_alunno
         AND (p_dal IS NULL OR coalesce(g.pubblicata_il, g.created_at) >= p_dal)
         AND (p_al IS NULL OR coalesce(g.pubblicata_il, g.created_at) <= p_al)
    ),
    pagina AS (
      SELECT f.id, f.quando
        FROM foto f
       ORDER BY f.quando DESC, f.id DESC
       LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
      OFFSET greatest(coalesce(p_offset, 0), 0)
    )
    SELECT p.id, t.n
      FROM (SELECT count(*) AS n FROM foto) t
      LEFT JOIN pagina p ON true
     ORDER BY p.quando DESC, p.id DESC;
END
$$;
REVOKE ALL ON FUNCTION public.galleria_pagina_genitore(uuid, uuid, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.galleria_pagina_genitore(uuid, uuid, timestamptz, timestamptz, integer, integer) TO service_role;

-- ═══ SEZIONE 7 · avvisi ═══

-- CHI VIENE AVVISATO. Due funzioni ridefinite, copie delle ultime (`20261019223123_battiti_app_log_che_contano.sql` e
-- `20261015183000_storici_stampe_rettifiche.sql`; il 10/12/2026 coincidono con la produzione), con questi soli cambi:
--   · `notifiche_galleria_accoda`: dopo la lettura `FOR SHARE` della riga, dove oggi torna 0 per il cestino, torna 0
--     anche se `programmata_per` non è NULL. Nessuna famiglia riceve un avviso per ciò che non può ancora vedere.
--   · `storici_galleria_ritira_alla_modifica`: l'ultimo termine del `coalesce` che calcola il giorno diventa
--     `coalesce(old.pubblicata_il, old.created_at)`. Un contenuto caricato tre giorni fa e uscito oggi, messo nel
--     cestino oggi, ha come giorno oggi: l'avviso non è ancora partito, non c'è niente da ritirare in un giorno passato.
-- Il trigger `storici_galleria_ritira_alla_modifica` esiste già e non si ricrea. Firme e permessi restano quelli di oggi.

CREATE OR REPLACE FUNCTION public.notifiche_galleria_accoda(p_scuola_id uuid, p_uploaded_by uuid, p_media_id uuid, p_utente_ids uuid[], p_politica_operazione jsonb, p_buffer_min integer DEFAULT 30)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $$
declare giorno date; utente uuid; r record; origine jsonb; ids uuid[]; origini text[]; politica jsonb;
  accodate integer:=0;
begin
  if p_scuola_id is null or p_uploaded_by is null or p_media_id is null
    or jsonb_typeof(p_politica_operazione) is distinct from 'object'
    or jsonb_typeof(p_politica_operazione->'sopprimiGenitori') is distinct from 'boolean'
    or nullif(p_politica_operazione->>'giornoCompetenza','') is null
    or p_buffer_min is null or p_buffer_min<0 or p_buffer_min>1440 then
    raise exception 'Contesto annuncio galleria non valido' using errcode='22023';
  end if;
  if (p_politica_operazione->>'sopprimiGenitori')::boolean then return 0; end if;
  giorno:=(p_politica_operazione->>'giornoCompetenza')::date;
  -- SHARE si coordina anche con il cestino/PATCH: dopo la rettifica un replay
  -- del vecchio intento non ricrea l'annuncio. Nessun dato personale nei log.
  select to_jsonb(g) into origine from public.galleria_media_v2 g
    where g.id=p_media_id and g.scuola_id=p_scuola_id and g.uploaded_by=p_uploaded_by for share;
  if not found then raise exception 'Contenuto galleria fuori perimetro' using errcode='22023'; end if;
  if origine->>'eliminato_il' is not null or origine#>>'{politica_operazione,sopprimiGenitori}'='true' then return 0; end if;
  -- Un contenuto ancora programmato (o fermo) non è uscito: nessun avviso, nemmeno in coda. Quando esce lo
  -- annuncia chi lo fa uscire. Letto dalla riga stessa (to_jsonb): dove la colonna non c'è ancora, la chiave manca e vale NULL.
  if origine->>'programmata_per' is not null then return 0; end if;
  for utente in select distinct u from unnest(coalesce(p_utente_ids,'{}'::uuid[])) u where u is not null order by u loop
    perform pg_advisory_xact_lock(hashtextextended('gallery-notifiche|'||p_uploaded_by||'|'||p_scuola_id||'|'||utente||'|'||giorno,0));
    -- Anche una presa del dispatcher è una registrazione già esistente. Un
    -- replay non duplica l'annuncio né riscrive la decisione originale.
    if exists(select 1 from public.notifiche n where n.tipo='galleria' and n.entita_tipo='galleria'
      and n.entita_id=p_uploaded_by and n.utente_id=utente and n.giorno_competenza=giorno
      and n.politica_operazione#>>'{galleria,scuolaId}'=p_scuola_id::text
      and n.politica_operazione#>'{galleria,mediaIds}' @> to_jsonb(array[p_media_id])) then continue; end if;
    ids:='{}'::uuid[]; origini:='{}'::text[]; politica:=p_politica_operazione;
    for r in select n.id,n.politica_operazione from public.notifiche n
      where n.tipo='galleria' and n.entita_tipo='galleria' and n.entita_id=p_uploaded_by
        and n.utente_id=utente and n.push_inviata_il is null and n.giorno_competenza=giorno
        and n.politica_operazione#>>'{galleria,scuolaId}'=p_scuola_id::text
        and jsonb_typeof(n.politica_operazione#>'{galleria,mediaIds}')='array'
      order by n.creato_il,n.id for update loop
      if cardinality(ids)=0 then politica:=r.politica_operazione; end if;
      ids:=array_append(ids,r.id);
      origini:=origini||array(select jsonb_array_elements_text(r.politica_operazione#>'{galleria,mediaIds}'));
    end loop;
    origini:=array(select distinct o from unnest(origini||array[p_media_id::text]) o order by o);
    politica:=jsonb_set(politica,'{galleria}',jsonb_build_object('scuolaId',p_scuola_id,'mediaIds',to_jsonb(origini)));
    -- Un nuovo id impedisce al CAS di un dispatcher che aveva già letto la
    -- vecchia riga di inviare in anticipo il nuovo batch, ancora nel buffer.
    insert into public.notifiche(utente_id,tipo,titolo,corpo,link,entita_tipo,entita_id,
      invio_programmato_il,giorno_competenza,politica_operazione)
    values(utente,'galleria','Nuovi contenuti in galleria','Ci sono nuovi contenuti nella galleria.',
      '/parent/gallery','galleria',p_uploaded_by,now()+make_interval(mins=>p_buffer_min),giorno,politica);
    delete from public.notifiche where id=any(ids);
    accodate:=accodate+1;
  end loop;
  begin
    insert into public.app_log(livello,evento,sorgente,messaggio,fingerprint,contesto)
    values('info','notifica','server','Annuncio galleria con provenienza accodato','gallery-notifiche-accoda',
      jsonb_build_object('sede_id',p_scuola_id,'entita_id',p_media_id,'n',accodate))
      on conflict (fingerprint, giorno) do update
        set occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
  exception when others then raise log 'galleria: logging accodamento non riuscito [%]',SQLSTATE; end;
  return accodate;
end $$;
REVOKE ALL ON FUNCTION public.notifiche_galleria_accoda(uuid,uuid,uuid,uuid[],jsonb,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notifiche_galleria_accoda(uuid,uuid,uuid,uuid[],jsonb,integer) TO service_role;

create or replace function public.storici_galleria_ritira_alla_modifica() returns trigger
language plpgsql security invoker set search_path to 'public','pg_temp' as $$
declare giorno date;
begin
  giorno:=coalesce(old.giorno_competenza,(old.politica_operazione->>'giornoCompetenza')::date,
    (new.politica_operazione->>'giornoOriginale')::date,(coalesce(old.pubblicata_il, old.created_at) at time zone 'Europe/Rome')::date);
  if new.politica_operazione->>'sopprimiGenitori'='true'
    or (new.eliminato_il is not null and old.eliminato_il is null and giorno<(now() at time zone 'Europe/Rome')::date) then
    if giorno is null then raise exception 'Competenza originale galleria assente' using errcode='22023'; end if;
    perform public.notifiche_galleria_ritira(new.scuola_id,new.uploaded_by,new.id,giorno);
  end if;
  return new;
end $$;
revoke all on function public.storici_galleria_ritira_alla_modifica() from public,anon,authenticated;
grant execute on function public.storici_galleria_ritira_alla_modifica() to service_role;
