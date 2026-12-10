-- CRM · le richieste di visita dalla pagina `/visita` (10/12/2026).
--
-- Il genitore lascia sulla pagina pubblica nome, cognome, telefono, email, sede e un messaggio (il modulo della
-- landing dell'anno scorso); l'età arriva solo se il link dell'annuncio la porta. `POST /api/public/visita` chiama
-- `crm_sito_richiesta`, che trova la scheda di quel numero nella sede o ne crea una con `creato_via = 'sito'`.
-- Da lì l'assistente della vendita la legge con `GET /api/crm/ai/contatti/nuovi`.
--
-- Ricalcata su `crm_ai_scheda` (20261113212650_crm_accesso_ai.sql), con tre differenze:
--  · la famiglia si riconosce solo dal numero (obbligatorio sul modulo); l'email entra nella scheda nuova;
--  · una scheda trovata non si tocca, riceve solo l'evento `richiesta_sito` (chi è già seguito resta com'è);
--  · ogni richiesta lascia l'evento `richiesta_sito`: in `dati` età (o null), annuncio e consenso con l'ora, nel
--    `testo` il messaggio della famiglia (lo storico della scheda lo mostra come una nota).
-- Il lucchetto è lo STESSO di `crm_ai_scheda` (sede + numero): una richiesta dal sito e un messaggio WhatsApp della
-- stessa famiglia nello stesso istante non creano due schede.

-- ── 1) le schede possono nascere dal sito ─────────────────────────────────────
ALTER TABLE public.crm_schede
  DROP CONSTRAINT crm_schede_creato_via_check,
  ADD CONSTRAINT crm_schede_creato_via_check CHECK (creato_via IN ('segreteria','ai','sito'));

-- ── 2) l'evento della richiesta ───────────────────────────────────────────────
ALTER TABLE public.crm_eventi
  DROP CONSTRAINT crm_eventi_tipo_check,
  ADD CONSTRAINT crm_eventi_tipo_check CHECK (tipo IN ('creata','modificata','telefonata','nota','bambino_aggiunto','bambino_modificato','appuntamento_fissato','appuntamento_spostato','appuntamento_riassegnato','appuntamento_svolto','appuntamento_non_presentato','appuntamento_annullato','esito_cambiato','quota_segnata','domanda_collegata_auto','domanda_collegata_mano','domanda_da_associare','collegamento_tolto','domanda_respinta','altra_domanda','azione_pianificata','azione_fatta','azione_spostata','azione_cancellata','quota_in_contabilita','quota_corretta','quota_tolta','alunno_collegato','alunno_scollegato','richiesta_sito'));

-- ── 3) crm_sito_richiesta: trova la scheda del numero, o la crea ─────────────
CREATE OR REPLACE FUNCTION public.crm_sito_richiesta(
  p_scuola_id      uuid,
  p_telefono       text,
  p_telefono_norm  text,
  p_genitore_nome  text,
  p_email          text,
  p_email_norm     text,
  p_messaggio      text,
  p_dati           jsonb
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_schede uuid[];
  v_ora timestamptz := clock_timestamp();
  v_messaggio text := left(nullif(btrim(p_messaggio), ''), 1000);
BEGIN
  IF p_scuola_id IS NULL OR nullif(btrim(p_telefono), '') IS NULL OR p_telefono_norm IS NULL
     OR p_telefono_norm !~ '^[0-9]{9,10}$' OR p_dati IS NULL OR jsonb_typeof(p_dati) <> 'object'
     OR (p_email_norm IS NOT NULL AND (p_email_norm !~ '^[^[:space:]@]+@[^[:space:]@]+$' OR nullif(btrim(p_email), '') IS NULL)) THEN
    RAISE EXCEPTION 'sede, telefono originale e normalizzato, e dati della richiesta sono obbligatori; l''email, se c''è, valida' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm_ai|' || p_scuola_id::text || '|t|' || p_telefono_norm, 0));

  -- Una scheda anonimizzata non si riusa; due schede con lo stesso numero le sceglie una persona.
  SELECT array_agg(id) INTO v_schede
    FROM (
      SELECT s.id FROM public.crm_schede s
       WHERE s.scuola_id = p_scuola_id
         AND s.anonimizzata_il IS NULL
         AND s.telefoni_norm && ARRAY[p_telefono_norm]
       ORDER BY s.id
       LIMIT 2
       FOR NO KEY UPDATE
    ) corrispondenze;
  IF cardinality(v_schede) > 1 THEN
    RAISE EXCEPTION 'AMBIGUITA_CONTATTO';
  END IF;

  IF v_schede IS NOT NULL THEN
    v_id := v_schede[1];
    INSERT INTO public.crm_eventi (scheda_id, scuola_id, tipo, autore, autore_via, testo, dati, creato_il)
    VALUES (v_id, p_scuola_id, 'richiesta_sito', NULL, 'sistema', v_messaggio, p_dati, v_ora);
    RETURN jsonb_build_object('scheda_id', v_id, 'creata', false);
  END IF;

  INSERT INTO public.crm_schede
    (scuola_id, genitore_nome, telefono1, telefoni_norm, email1, email_norm, origine, creato_da, creato_via)
  VALUES
    (p_scuola_id, nullif(btrim(p_genitore_nome), ''), btrim(p_telefono), ARRAY[p_telefono_norm],
     CASE WHEN p_email_norm IS NOT NULL THEN btrim(p_email) END,
     CASE WHEN p_email_norm IS NOT NULL THEN ARRAY[p_email_norm] ELSE '{}'::text[] END,
     'sito', NULL, 'sito')
  RETURNING id INTO v_id;

  INSERT INTO public.crm_eventi (scheda_id, scuola_id, tipo, autore, autore_via, dati, creato_il)
  VALUES (v_id, p_scuola_id, 'creata', NULL, 'sistema', jsonb_build_object('bambini', 0), v_ora);
  INSERT INTO public.crm_eventi (scheda_id, scuola_id, tipo, autore, autore_via, testo, dati, creato_il)
  VALUES (v_id, p_scuola_id, 'richiesta_sito', NULL, 'sistema', v_messaggio, p_dati, v_ora + interval '1 microsecond');

  RETURN jsonb_build_object('scheda_id', v_id, 'creata', true);
END $$;

REVOKE ALL ON FUNCTION public.crm_sito_richiesta(uuid, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_sito_richiesta(uuid, text, text, text, text, text, text, jsonb) TO service_role;

COMMENT ON FUNCTION public.crm_sito_richiesta(uuid, text, text, text, text, text, text, jsonb) IS
  'CRM, pagina /visita: trova la scheda attiva della sede con quel telefono normalizzato e le aggiunge l''evento richiesta_sito, oppure crea la scheda (origine e creato_via = sito, nome e cognome in genitore_nome, telefono, email) con gli eventi creata e richiesta_sito. Il messaggio della famiglia e'' il testo dell''evento richiesta_sito. Stesso lucchetto sede+telefono di crm_ai_scheda. Due schede con lo stesso numero: AMBIGUITA_CONTATTO, nessuna scrittura. Solo service_role.';
