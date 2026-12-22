-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- RETTA DOPO IL RITIRO · chi si ritira durante l'anno, da contratto, paga la retta fino alla fine di quell'anno
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
--
-- PERCHÉ. Oggi il ritiro ferma la generazione delle rette: `rette_da_generare` scarta il ritirato per lo stato, per la data di
-- uscita e perché non ha più una classe. Serve un interruttore, spento di default, che lo tenga nella SOLA contabilità.
--
-- DOVE STA. Sulla frequenza dell'anno (`frequenze`), non sulla scheda: vale per l'anno del ritiro e l'anno dopo non c'è.
-- La frequenza RESTA `ritirato`: appello, registro, diario, chat, avvisi, galleria e conteggi leggono lo stato e non cambiano.
--
-- CONTIENE
--   1. quattro colonne su `frequenze` (interruttore, quando, chi, classe che aveva), un CHECK e un indice;
--   2. due trigger: BEFORE spegne l'interruttore quando la frequenza non è più `ritirato` e ricorda la classe quando si accende;
--      AFTER lo spegne se il bambino torna con un'altra frequenza viva dello stesso anno (per esempio in un'altra sede);
--   3. `rette_da_generare`: stessa firma, stesso corpo, cinque condizioni in più. A interruttori spenti il risultato è identico.
--      `genera_rette_mensili` non cambia: importo, scadenza, sconti e quote li calcola come per tutti;
--   4. `alunni_con_rette_da_incassare`: la regola UNICA che protegge i dati finché c'è da incassare;
--   5. `elimina_alunno_definitivo`: il testo dell'ultima definizione (`20261109035213_anno_alunno_in_arrivo.sql`) con il solo
--      rifiuto `rette_da_incassare` in più.
-- Nessun UPDATE di dati, nessun uuid di sede, nessun interruttore del freno. Si può rieseguire.
--
-- distruttiva approvata: nessuna riga cancellata alla migrazione; le `DELETE FROM` stanno nel corpo di `elimina_alunno_definitivo`,
-- ridefinita con un rifiuto in PIÙ; i `DROP TRIGGER IF EXISTS` precedono la creazione degli stessi trigger, che nascono qui.
--
-- COME SI VERIFICA, dopo il merge
--   SELECT count(*) FROM public.frequenze WHERE retta_dopo_ritiro;                            -- atteso: 0
--   SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.frequenze'::regclass AND tgname LIKE '%retta_dopo_ritiro%';  -- 2 righe
--   Nel repo: __tests__/db/retta-dopo-ritiro.test.ts (PGlite).
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- ── 1. L'interruttore ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.frequenze
  ADD COLUMN IF NOT EXISTS retta_dopo_ritiro            boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retta_dopo_ritiro_il         timestamptz,
  ADD COLUMN IF NOT EXISTS retta_dopo_ritiro_da         uuid,
  ADD COLUMN IF NOT EXISTS retta_dopo_ritiro_section_id uuid;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'frequenze_retta_dopo_ritiro_check' AND conrelid = 'public.frequenze'::regclass) THEN
    ALTER TABLE public.frequenze ADD CONSTRAINT frequenze_retta_dopo_ritiro_check CHECK (NOT retta_dopo_ritiro OR stato = 'ritirato');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'frequenze_retta_dopo_ritiro_section_id_fkey' AND conrelid = 'public.frequenze'::regclass) THEN
    ALTER TABLE public.frequenze ADD CONSTRAINT frequenze_retta_dopo_ritiro_section_id_fkey
      FOREIGN KEY (retta_dopo_ritiro_section_id) REFERENCES public.sections(id) ON DELETE SET NULL;
  END IF;
END
$do$;

CREATE INDEX IF NOT EXISTS frequenze_retta_dopo_ritiro_section_id_idx ON public.frequenze (retta_dopo_ritiro_section_id);

COMMENT ON COLUMN public.frequenze.retta_dopo_ritiro IS
  'Il bambino è ritirato ma la famiglia continua a pagare la retta fino a fine anno. Solo contabilità: la frequenza resta `ritirato`. Si spegne da solo se il bambino torna.';
COMMENT ON COLUMN public.frequenze.retta_dopo_ritiro_il IS 'Quando è stato cambiato l''ultima volta (acceso o spento). Lo scrive il trigger.';
COMMENT ON COLUMN public.frequenze.retta_dopo_ritiro_da IS 'Chi l''ha cambiato; NULL se lo ha spento il database perché il bambino è tornato.';
COMMENT ON COLUMN public.frequenze.retta_dopo_ritiro_section_id IS
  'La classe che aveva al ritiro: serve per la fascia del listino e per i filtri della contabilità. La scheda la dimentica se il bambino si riscrive per l''anno dopo.';

-- ── 2. I trigger ──────────────────────────────────────────────────────────────────────────────────
-- Una riga di log per ogni spegnimento automatico: chi accende o spegne a mano lascia la sua traccia dalla route. FAIL-OPEN.
CREATE OR REPLACE FUNCTION public.retta_dopo_ritiro_log_spento(p_alunno uuid, p_frequenza uuid, p_scuola uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.app_log (livello, evento, sorgente, messaggio, fingerprint, contesto)
  VALUES ('info', 'pagamento', 'server', 'retta dopo il ritiro: spenta perché il bambino è tornato',
          'retta-dopo-ritiro-spenta:' || p_frequenza::text,
          jsonb_build_object('esito', 'spento_da_rientro', 'operazione', 'frequenze_retta_dopo_ritiro',
                             'alunno', p_alunno, 'frequenza', p_frequenza, 'scuola', p_scuola))
  ON CONFLICT (fingerprint, giorno) DO UPDATE
    SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now();
EXCEPTION WHEN OTHERS THEN
  NULL;
END
$$;

-- BEFORE. Gira DOPO `trg_frequenze_assegna_e_calcola` (ordine alfabetico), che può cambiare lo stato.
CREATE OR REPLACE FUNCTION public.frequenze_retta_dopo_ritiro()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Il bambino è tornato (o la riga è diventata altro): l'interruttore non ha più senso. Vale per ogni strada di rientro.
  IF TG_OP = 'UPDATE' AND OLD.retta_dopo_ritiro AND NEW.stato <> 'ritirato' THEN
    NEW.retta_dopo_ritiro := false;
    NEW.retta_dopo_ritiro_da := NULL;
    PERFORM public.retta_dopo_ritiro_log_spento(NEW.alunno_id, NEW.id, NEW.scuola_id);
  END IF;

  IF NEW.retta_dopo_ritiro IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.retta_dopo_ritiro ELSE false END) THEN
    NEW.retta_dopo_ritiro_il := now();
    IF NEW.retta_dopo_ritiro THEN
      -- Chi frequenta già altrove nello stesso anno paga da lì: due frequenze paganti farebbero a gara sullo stesso mese.
      IF EXISTS (SELECT 1 FROM public.frequenze f
                  WHERE f.alunno_id = NEW.alunno_id AND f.anno_id = NEW.anno_id AND f.id <> NEW.id
                    AND f.stato IN ('in_attesa', 'iscritto')) THEN
        RAISE EXCEPTION 'RETTA_DOPO_RITIRO_ALUNNO_ISCRITTO' USING DETAIL = json_build_object('frequenza_id', NEW.id)::text;
      END IF;
      NEW.retta_dopo_ritiro_section_id := COALESCE(
        NEW.section_id, NEW.retta_dopo_ritiro_section_id,
        (SELECT s.id FROM public.alunni a JOIN public.sections s ON s.id = a.archiviato_section_id
          WHERE a.id = NEW.alunno_id AND s.anno_id = NEW.anno_id));
    ELSE
      NEW.retta_dopo_ritiro_section_id := NULL;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_frequenze_retta_dopo_ritiro ON public.frequenze;
CREATE TRIGGER trg_frequenze_retta_dopo_ritiro
  BEFORE INSERT OR UPDATE ON public.frequenze
  FOR EACH ROW EXECUTE FUNCTION public.frequenze_retta_dopo_ritiro();

-- AFTER. Una frequenza viva nello stesso anno (il rientro in un'altra sede) spegne quella ritirata che pagava ancora.
CREATE OR REPLACE FUNCTION public.frequenze_retta_dopo_ritiro_altrove()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    UPDATE public.frequenze f SET retta_dopo_ritiro = false, retta_dopo_ritiro_da = NULL
     WHERE f.alunno_id = NEW.alunno_id AND f.anno_id = NEW.anno_id AND f.id <> NEW.id AND f.retta_dopo_ritiro
    RETURNING f.id, f.alunno_id, f.scuola_id
  LOOP
    PERFORM public.retta_dopo_ritiro_log_spento(r.alunno_id, r.id, r.scuola_id);
  END LOOP;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS trg_frequenze_retta_dopo_ritiro_altrove ON public.frequenze;
CREATE TRIGGER trg_frequenze_retta_dopo_ritiro_altrove
  AFTER INSERT OR UPDATE OF stato ON public.frequenze
  FOR EACH ROW WHEN (NEW.stato IN ('in_attesa', 'iscritto'))
  EXECUTE FUNCTION public.frequenze_retta_dopo_ritiro_altrove();

-- ── 3. Il predicato delle rette ───────────────────────────────────────────────────────────────────
-- Corpo di `20261109153822_anno_rette_dal_listino.sql`. In più, per chi ha l'interruttore acceso: conta fra le frequenze vive (e
-- quindi come fratello e come pagante di un fratello), la data di uscita e la classe mancante non lo scartano, la fascia è quella
-- della classe che aveva.
CREATE OR REPLACE FUNCTION public.rette_da_generare(
  p_anno_sede  uuid,
  p_periodo    date DEFAULT NULL,
  p_alunno_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  periodo date, alunno_id uuid, frequenza_id uuid, importo numeric, origine_importo text,
  esito text, gia_generato boolean, posizione integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_a public.anni_sede%ROWTYPE;
BEGIN
  SELECT * INTO v_a FROM public.anni_sede WHERE id = p_anno_sede;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ANNO_NON_TROVATO' USING DETAIL = json_build_object('anno_sede_id', p_anno_sede)::text;
  END IF;
  IF p_periodo IS NOT NULL AND (EXTRACT(DAY FROM p_periodo) <> 1
       OR p_periodo < date_trunc('month', v_a.inizio)::date OR p_periodo > v_a.fine) THEN
    RAISE EXCEPTION 'ANNO_NON_COERENTE' USING DETAIL = json_build_object('anno_sede_id', p_anno_sede)::text;
  END IF;

  RETURN QUERY
  WITH per AS (
    SELECT p_periodo AS d WHERE p_periodo IS NOT NULL
    UNION ALL
    SELECT x FROM public.listino_periodi(p_anno_sede, 'retta') x WHERE p_periodo IS NULL
  ),
  lis AS (
    SELECT l.fascia, l.importo, l.payment_category_id, l.id FROM public.listino_voci l
     WHERE l.anno_sede_id = p_anno_sede AND l.voce = 'retta' AND l.importo > 0
  ),
  vive AS (
    SELECT f.* FROM public.frequenze f
     WHERE f.anno_sede_id = p_anno_sede
       AND (f.stato IN ('in_attesa', 'iscritto') OR (f.stato = 'ritirato' AND f.retta_dopo_ritiro))
  ),
  links AS (
    -- (alunno, chiave-genitore canonica) da entrambe le sponde dei legami
    SELECT lga.alunno_id, ('u:' || lga.genitore_id::text) AS pk
      FROM public.legame_genitori_alunni lga
    UNION
    SELECT sp.student_id AS alunno_id,
           COALESCE('u:' || pr.auth_user_id::text, 'p:' || sp.parent_id::text) AS pk
      FROM public.student_parents sp
      LEFT JOIN public.parents pr ON pr.id = sp.parent_id
  ),
  dl AS (SELECT DISTINCT l.alunno_id, l.pk FROM links l),
  b AS (
    SELECT per.d AS periodo, f.id AS frequenza_id, f.alunno_id AS alunno_id,
           f.retta_esente AS esente,
           (f.retta_a_carico_di IS NOT NULL) AS a_carico,
           EXISTS (SELECT 1 FROM vive fp WHERE fp.alunno_id = f.retta_a_carico_di) AS pagante_vivo,
           CASE WHEN f.retta_mensile > 0 THEN f.retta_mensile
                ELSE COALESCE((SELECT l.importo FROM lis l WHERE sec.fascia IS NOT NULL AND l.fascia = sec.fascia ORDER BY l.payment_category_id NULLS LAST, l.id LIMIT 1),
                              (SELECT l.importo FROM lis l WHERE l.fascia IS NULL ORDER BY l.payment_category_id NULLS LAST, l.id LIMIT 1))
           END AS importo,
           CASE WHEN f.retta_mensile > 0 THEN 'frequenza'
                WHEN sec.fascia IS NOT NULL AND EXISTS (SELECT 1 FROM lis l WHERE l.fascia = sec.fascia) THEN 'listino_fascia'
                WHEN EXISTS (SELECT 1 FROM lis l WHERE l.fascia IS NULL) THEN 'listino'
           END AS origine,
           EXISTS (
             SELECT 1 FROM public.pagamenti p
              WHERE p.alunno_id = f.alunno_id AND p.periodo_competenza = per.d
                AND p.categoria_id IN (SELECT pc2.id FROM public.payment_categories pc2 WHERE pc2.slug = 'retta')
           ) AS gia,
           (SELECT 1 + COUNT(DISTINCT sib.alunno_id)
              FROM dl me
              JOIN dl sib ON sib.pk = me.pk AND sib.alunno_id <> me.alunno_id
              JOIN public.alunni asib ON asib.id = sib.alunno_id
             WHERE me.alunno_id = f.alunno_id
               AND EXISTS (SELECT 1 FROM public.frequenze fs
                            WHERE fs.alunno_id = sib.alunno_id AND fs.anno_id = v_a.anno_id
                              AND (fs.stato IN ('in_attesa', 'iscritto') OR (fs.stato = 'ritirato' AND fs.retta_dopo_ritiro)))
               AND (asib.data_nascita < al.data_nascita
                    OR (asib.data_nascita = al.data_nascita AND asib.id < al.id))
           )::integer AS pos
      FROM per
      JOIN vive f ON f.data_ingresso <= ((per.d + interval '1 month')::date - 1)
                 AND (f.data_uscita IS NULL OR f.data_uscita >= per.d OR f.retta_dopo_ritiro)
      JOIN public.alunni al ON al.id = f.alunno_id
      LEFT JOIN public.sections sec ON sec.id = COALESCE(f.section_id,
                                                          CASE WHEN f.retta_dopo_ritiro THEN f.retta_dopo_ritiro_section_id ELSE al.section_id END)
      LEFT JOIN public.admin_settings s ON s.scuola_id = v_a.scuola_id
     WHERE (p_alunno_ids IS NULL OR f.alunno_id = ANY (p_alunno_ids))
       AND (f.section_id IS NOT NULL OR al.section_id IS NOT NULL OR al.classe_sezione IS NOT NULL OR f.retta_dopo_ritiro)
       AND COALESCE(s.retta_auto_enabled, true) = true
  )
  SELECT b.periodo, b.alunno_id, b.frequenza_id,
         CASE WHEN NOT b.esente AND NOT (b.a_carico AND NOT b.pagante_vivo) THEN b.importo END,
         CASE WHEN NOT b.esente AND NOT (b.a_carico AND NOT b.pagante_vivo) THEN b.origine END,
         CASE WHEN b.esente THEN 'esente'
              WHEN b.a_carico AND NOT b.pagante_vivo THEN 'pagante_assente'
              WHEN b.importo IS NULL THEN 'senza_importo'
              ELSE 'da_generare' END,
         b.gia,
         b.pos
    FROM b
   WHERE b.esente OR NOT (b.a_carico AND b.pagante_vivo)
   ORDER BY b.periodo, b.alunno_id;
END
$$;

-- ── 4. Chi ha ancora rette da incassare ───────────────────────────────────────────────────────────
-- Una riga per ogni alunno di `p_alunni` i cui dati NON si possono cancellare né anonimizzare:
--   · è ritirato e ha almeno una voce di categoria `retta` con un residuo (vale anche a interruttore spento);
--   · oppure l'interruttore è acceso in un anno non ancora chiuso: le rette dei mesi che restano devono ancora nascere.
CREATE OR REPLACE FUNCTION public.alunni_con_rette_da_incassare(p_alunni uuid[])
RETURNS TABLE (alunno_id uuid, rette_aperte integer, continua_a_pagare boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT x.id, x.aperte, x.continua
    FROM (
      SELECT a.id,
             CASE WHEN a.stato = 'ritirato' THEN (
               SELECT count(*)::integer FROM public.pagamenti p
                WHERE p.alunno_id = a.id
                  AND p.stato IN ('da_pagare', 'parziale', 'scaduto')
                  AND COALESCE(p.importo, 0) - COALESCE(p.sconto, 0) - COALESCE(p.importo_pagato, 0) > 0
                  AND p.categoria_id IN (SELECT pc.id FROM public.payment_categories pc WHERE pc.slug = 'retta')
             ) ELSE 0 END AS aperte,
             EXISTS (SELECT 1 FROM public.frequenze f JOIN public.anni_sede s ON s.id = f.anno_sede_id
                      WHERE f.alunno_id = a.id AND f.retta_dopo_ritiro AND s.stato <> 'chiuso') AS continua
        FROM public.alunni a
       WHERE a.id = ANY (p_alunni)
    ) x
   WHERE x.aperte > 0 OR x.continua;
END
$$;

-- ── 5. L'eliminazione definitiva ──────────────────────────────────────────────────────────────────
-- Stessa guardia `to_regprocedure` di sempre: dove la funzione non c'è (database della CI) non la si crea senza i suoi REVOKE.
DO $do$
BEGIN
  IF to_regprocedure('public.elimina_alunno_definitivo(uuid,boolean,boolean)') IS NOT NULL THEN
    EXECUTE $def$
CREATE OR REPLACE FUNCTION public.elimina_alunno_definitivo(p_alunno uuid, p_con_pagamenti boolean DEFAULT false, p_solo_verifica boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_alunno    record;
  v_pagamenti int;
  v_bloccati  int;
  v_ricevute  int;
  v_n         int;
  v_rette     record;
  v_righe     jsonb := '{}'::jsonb;
begin
  -- Anno scolastico (M3): l'oblio è l'unica scrittura che può toccare un anno chiuso senza gettone.
  perform set_config('anno_chiuso.oblio', 'on', true);
  if p_alunno is null then
    raise exception 'elimina_alunno_definitivo: p_alunno obbligatorio';
  end if;

  select id, stato, section_id, anonimizzato_il
    into v_alunno
    from public.alunni
   where id = p_alunno
   for update;

  if not found then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'non_trovato');
  end if;
  if v_alunno.anonimizzato_il is not null then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'gia_anonimizzato');
  end if;
  -- Un bambino «in arrivo» (la domanda è per l'anno dopo) non ha sezione ma NON è un ex alunno: lo si tratta da iscritto.
  -- Prima si archivia (lo stato diventa «ritirato»), poi si elimina. Va PRIMA del controllo sulla sezione, che altrimenti
  -- lo lascerebbe passare.
  if v_alunno.stato = 'in_arrivo' then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'in_arrivo');
  end if;
  -- 4.5.16 (D): anche un bambino «ritirato» dalla tendina della scheda (non archiviato) che ha un'iscrizione viva per un anno che
  -- viene è un bambino che arriva: eliminarlo cancellerebbe l'iscrizione appena fatta. Prima si archivia (le sue iscrizioni si
  -- chiudono), poi si elimina.
  if exists (select 1
               from public.frequenze f
               join public.anni_sede s on s.id = f.anno_sede_id
              where f.alunno_id = p_alunno
                and f.stato in ('in_attesa', 'iscritto')
                and s.stato in ('in_preparazione', 'iscrizioni_aperte')) then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'in_arrivo');
  end if;
  -- Elenco chiuso degli stati, mai la negazione di 'iscritto'. `stato` è
  -- nullable (DEFAULT 'iscritto') e un NULL non è un ritiro (`eNonPiuIscritto`):
  -- senza il coalesce `NULL = any(…)` darebbe NULL, `not (NULL or false)` NULL,
  -- e l'if NON scatterebbe — cioè lascerebbe eliminare chi frequenta.
  if not (coalesce(v_alunno.stato = any(public.stati_alunno_non_piu_iscritto()), false)
          or v_alunno.section_id is null) then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'frequentante');
  end if;

  -- IL SECONDO LOCK: i pagamenti del bambino, PRIMA di controllarli.
  -- Il `for update` sulla scheda ferma solo chi scrive su `alunni` (o inserisce
  -- un pagamento nuovo per lui). Non ferma chi scrive una riga FIGLIA di un
  -- pagamento P che esiste già: un incasso, un abbinamento, la quota di un
  -- fratello, una voce in fatture_coda. Se quella transazione non ha ancora
  -- confermato quando i controlli qui sotto guardano P, la sua riga è invisibile:
  -- il controllo dice «pulito», la delete di P aspetta che l'altra confermi, e poi
  -- porta via in CASCADE l'incasso appena registrato — rispondendo ok: true.
  -- Chi inserisce una riga figlia prende sul padre, per il controllo della FK, un
  -- lock FOR KEY SHARE; FOR UPDATE è in conflitto con quello. Da qui in poi chi
  -- scrive o ha già confermato (e i controlli lo vedono), o aspetta la fine di
  -- questa transazione e fallisce con 23503 perché P non c'è più.
  perform 1 from public.pagamenti where alunno_id = p_alunno for update;

  -- Rette ancora da incassare (vedi `alunni_con_rette_da_incassare`): i dati servono per incassare e fatturare. Dopo il lock sui
  -- pagamenti, così un incasso in corso si vede, e PRIMA di `p_con_pagamenti`, che cancellerebbe proprio le voci non pagate.
  select * into v_rette from public.alunni_con_rette_da_incassare(array[p_alunno]) limit 1;
  if found then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'rette_da_incassare',
                              'rette', v_rette.rette_aperte, 'continua_a_pagare', v_rette.continua_a_pagare);
  end if;

  -- registro-primaria:inizio
  if exists (select 1 from public.valutazioni where alunno_id = p_alunno)
     or exists (select 1 from public.pagelle where alunno_id = p_alunno)
     or exists (select 1 from public.scrutinio_giudizi where alunno_id = p_alunno)
     or exists (select 1 from public.scrutinio_comportamento where alunno_id = p_alunno)
     or exists (select 1 from public.note_disciplinari where alunno_id = p_alunno)
     or exists (select 1 from public.certificati_competenze where alunno_id = p_alunno) then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'registro_primaria');
  end if;
  -- registro-primaria:fine

  -- La ricevuta di una pagella (fase 7): registro della primaria come la pagella,
  -- fuori dai marcatori perché l'elenco qui sopra è la copia di quello in TS.
  if exists (select 1 from public.pagella_ricezioni where alunno_id = p_alunno) then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', false, 'code', 'registro_primaria');
  end if;

  select count(*) into v_pagamenti from public.pagamenti where alunno_id = p_alunno;
  select count(*) into v_ricevute from public.ricevute_emesse where alunno_id = p_alunno;

  if v_pagamenti > 0 or v_ricevute > 0 then
    if not coalesce(p_con_pagamenti, false) then
      perform set_config('anno_chiuso.oblio', 'off', true);
      return jsonb_build_object('ok', false, 'code', 'ha_pagamenti', 'pagamenti', v_pagamenti);
    end if;
    -- Un pagamento è contabilità vera se ha una ricevuta, una fattura, un
    -- bonifico abbinato, un incasso, quote di un ALTRO alunno appese a lui
    -- (la cascata su parent_payment_id le porterebbe via), oppure una voce
    -- ancora viva in fatture_coda (vedi il commento di testa della migrazione
    -- 20261008220540).
    select count(*) into v_bloccati
      from public.pagamenti p
     where p.alunno_id = p_alunno
       and (exists (select 1 from public.ricevute_emesse r where r.pagamento_id = p.id)
         or exists (select 1 from public.fatture_emesse f where f.pagamento_id = p.id)
         or exists (select 1 from public.riconciliazione_movimenti m where m.pagamento_id = p.id)
         or exists (select 1 from public.incassi i where i.pagamento_id = p.id)
         or exists (select 1 from public.pagamenti c
                     where c.parent_payment_id = p.id
                       and c.alunno_id is distinct from p_alunno)
         or exists (select 1 from public.fatture_coda q
                     where q.pagamento_id = p.id
                       and q.stato <> 'tolta'));
    if v_bloccati > 0 or v_ricevute > 0 then
      perform set_config('anno_chiuso.oblio', 'off', true);
      return jsonb_build_object('ok', false, 'code', 'pagamenti_non_cancellabili',
                                'bloccati', v_bloccati, 'ricevute', v_ricevute);
    end if;
  end if;

  -- La sola verifica si ferma QUI: dopo ogni controllo (e ogni lock) qui sopra,
  -- prima della prima cancellazione qui sotto.
  if coalesce(p_solo_verifica, false) then
    perform set_config('anno_chiuso.oblio', 'off', true);
    return jsonb_build_object('ok', true, 'code', 'ammissibile');
  end if;

  -- Le cancellazioni: prima ciò che bloccherebbe la DELETE finale, poi la scheda.
  delete from public.solleciti where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('solleciti', v_n);

  delete from public.pagamenti where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('pagamenti', v_n);

  delete from public.eventi_diario where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('diario', v_n);

  delete from public.legame_genitori_alunni where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('legami', v_n);

  delete from public.armadietto where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('armadietto', v_n);

  delete from public.ticket_mensa where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('ticket_mensa', v_n);

  delete from public.forms_submissions where student_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('moduli', v_n);

  -- Certificati medici e fascicolo: i FILE li ha già tolti la route; qui va via
  -- l'indice. Prima della fase 7 lo faceva la cascata senza dirlo.
  delete from public.certificati_medici where alunno_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('certificati_medici', v_n);

  delete from public.student_documents where student_id = p_alunno;
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('fascicolo', v_n);

  update public.galleria_media
     set tag_alunni = array_remove(tag_alunni, p_alunno)
   where p_alunno = any(tag_alunni);
  get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('tag_galleria', v_n);

  -- Copia di sicurezza del diario creata a mano il 2026-09-08, senza migrazione:
  -- esiste solo in produzione, quindi la si nomina solo se c'è.
  if to_regclass('public.backup_diario_vuote_20260908') is not null then
    execute 'delete from public.backup_diario_vuote_20260908 where alunno_id = $1' using p_alunno;
    get diagnostics v_n = row_count; v_righe := v_righe || jsonb_build_object('backup_diario', v_n);
  end if;

  -- Il resto (presenze, deleghe, chat, servizi, registro_destinatari, ...) segue
  -- in CASCADE: nessuna di quelle catene ha un freno RESTRICT. retta_a_carico_di
  -- dei fratelli va a NULL da sé.
  delete from public.alunni where id = p_alunno;

  perform set_config('anno_chiuso.oblio', 'off', true);
  return jsonb_build_object('ok', true, 'code', 'eliminato', 'righe', v_righe);
end;
$function$;
    $def$;
    REVOKE ALL ON FUNCTION public.elimina_alunno_definitivo(uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.elimina_alunno_definitivo(uuid, boolean, boolean) TO service_role;
  END IF;
END
$do$;

-- ── 6. Permessi: solo il server ───────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.retta_dopo_ritiro_log_spento(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.frequenze_retta_dopo_ritiro()                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.frequenze_retta_dopo_ritiro_altrove()          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rette_da_generare(uuid, date, uuid[])          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.alunni_con_rette_da_incassare(uuid[])          FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retta_dopo_ritiro_log_spento(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.frequenze_retta_dopo_ritiro()                  TO service_role;
GRANT EXECUTE ON FUNCTION public.frequenze_retta_dopo_ritiro_altrove()          TO service_role;
GRANT EXECUTE ON FUNCTION public.rette_da_generare(uuid, date, uuid[])          TO service_role;
GRANT EXECUTE ON FUNCTION public.alunni_con_rette_da_incassare(uuid[])          TO service_role;
