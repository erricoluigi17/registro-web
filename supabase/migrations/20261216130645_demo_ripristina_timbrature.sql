-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- DEMO · riportare la sede di prova allo stato di partenza per le TIMBRATURE DELLE INSEGNANTI (Compito 9A)
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
-- Progetto: docs/superpowers/specs/2026-12-16-timbrature-insegnanti-design.md
--
-- PERCHÉ UNA FUNZIONE A PARTE: `demo_ripristina` (migrazioni 20261114124928 e 20261114195853) è lunga centinaia di
-- righe e non conosce le nove tabelle delle timbrature. Decisione presa: non si riscrive, si aggiunge questa.
--
-- COSA FA: `demo_ripristina_timbrature(p_scuola, p_prova_a_secco DEFAULT true)` toglie dalla sede di prova le righe
-- di TUTTE le tabelle delle timbrature che hanno `scuola_id` (sempre filtrando per `scuola_id = p_scuola`: lo
-- svuotamento intero è vietato da un trigger) e le righe di `informative_personale_viste` delle persone la cui sede
-- (`utenti.scuola_id`) è quella di prova. Toglie anche le righe di `notifiche` con `tipo` `timbrature_*` e
-- `entita_tipo = 'timbrature'` il cui `entita_id` è la sede di prova (`notifiche` non ha `scuola_id`: la sede è
-- `entita_id`, come la scrive `controllo.ts`); altrimenti, riaccendendo la Demo lo stesso giorno, la chiave di
-- deduplica troverebbe l'avviso di prima e gli avvisi non ripartirebbero. Il filtro per `entita_id = p_scuola` e
-- la guardia fanno sì che una riga di una sede vera non possa rientrare.
-- Senza regole la sede è «spenta»: la Demo torna con le timbrature spente. Un `p_prova_a_secco` nullo vale a secco.
-- Il successo scrive una riga in `app_log` (sede, `operazione`, `esito`), come `demo_ripristina`.
-- La prima istruzione è `demo_i_guardia`: ogni sede il cui uuid non comincia per `e2e00000` è rifiutata
-- (`DEMO_SEDE_NON_DI_PROVA`) prima di toccare una riga. A secco (default) fa tutto e poi alza `DEMO_PROVA_A_SECCO`
-- col riassunto: non resta scritto niente. Restituisce i conteggi per tabella; un errore (per esempio una
-- timbratura di un'altra sede che corregge una della sede di prova: la chiave esterna lo impedisce) esce intero.
--
-- COME SI VERIFICA, dopo il merge
--   La funzione c'è, è SECURITY DEFINER e la chiama solo service_role (atteso: 1 riga, `true`, e `service_role` sola):
--     SELECT prosecdef FROM pg_proc WHERE proname = 'demo_ripristina_timbrature';
--     SELECT grantee FROM information_schema.routine_privileges WHERE routine_name = 'demo_ripristina_timbrature';
--   Una sede vera è rifiutata (atteso: errore DEMO_SEDE_NON_DI_PROVA):
--     SELECT public.demo_ripristina_timbrature('<uuid di una sede vera>'::uuid, true);
--   Nel repo: __tests__/db/timbrature-demo.test.ts (PGlite).
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   DROP FUNCTION public.demo_ripristina_timbrature(uuid, boolean);
--
-- Mai l'uuid di una sede. Idempotente: CREATE OR REPLACE.
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE OR REPLACE FUNCTION public.demo_ripristina_timbrature(
  p_scuola uuid,
  p_prova_a_secco boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ritardi   integer;
  v_variaz    integer;
  v_timbr     integer;
  v_turni     integer;
  v_chiusure  integer;
  v_orari     integer;
  v_schermi   integer;
  v_regole    integer;
  v_viste     integer;
  v_notifiche integer;
  v_esito     jsonb;
  -- Nullo = a secco: nel dubbio non si scrive.
  v_secco     boolean := coalesce(p_prova_a_secco, true);
BEGIN
  PERFORM public.demo_i_guardia(p_scuola);

  -- Prima chi dipende da altri; le timbrature in un colpo solo: la chiave `annulla_id` punta dentro la stessa
  -- tabella e Postgres la controlla a fine istruzione.
  WITH tolte AS (DELETE FROM public.ritardi_decisioni WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_ritardi FROM tolte;
  WITH tolte AS (DELETE FROM public.variazioni_personale WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_variaz FROM tolte;
  WITH tolte AS (DELETE FROM public.timbrature_personale WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_timbr FROM tolte;
  WITH tolte AS (DELETE FROM public.turni_personale WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_turni FROM tolte;
  WITH tolte AS (DELETE FROM public.timbrature_chiusure WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_chiusure FROM tolte;
  WITH tolte AS (DELETE FROM public.timbrature_orari_sede WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_orari FROM tolte;
  WITH tolte AS (DELETE FROM public.timbrature_schermi WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_schermi FROM tolte;
  WITH tolte AS (DELETE FROM public.timbrature_regole WHERE scuola_id = p_scuola RETURNING 1)
  SELECT count(*) INTO v_regole FROM tolte;
  WITH tolte AS (
    DELETE FROM public.informative_personale_viste i
     WHERE i.utente_id IN (SELECT u.id FROM public.utenti u WHERE u.scuola_id = p_scuola)
    RETURNING 1)
  SELECT count(*) INTO v_viste FROM tolte;
  -- Gli avvisi delle timbrature di QUESTA sede (la sede sta in `entita_id`); `\_` perché `_` nel LIKE è un carattere qualsiasi.
  WITH tolte AS (
    DELETE FROM public.notifiche n
     WHERE n.entita_id = p_scuola AND n.entita_tipo = 'timbrature' AND n.tipo LIKE 'timbrature\_%'
    RETURNING 1)
  SELECT count(*) INTO v_notifiche FROM tolte;

  v_esito := jsonb_build_object(
    'sede', p_scuola,
    'a_secco', v_secco,
    'notifiche', v_notifiche,
    'ritardi_decisioni', v_ritardi,
    'variazioni_personale', v_variaz,
    'timbrature_personale', v_timbr,
    'turni_personale', v_turni,
    'timbrature_chiusure', v_chiusure,
    'timbrature_orari_sede', v_orari,
    'timbrature_schermi', v_schermi,
    'timbrature_regole', v_regole,
    'informative_personale_viste', v_viste);

  -- L'eccezione annulla tutto: è anche l'unico messaggio che l'editor mostra di sicuro.
  IF v_secco THEN
    RAISE EXCEPTION E'DEMO_PROVA_A_SECCO: prova a secco, non è stato scritto niente. Per scrivere davvero: p_prova_a_secco = false.\n%', v_esito::text;
  END IF;

  -- Il successo si registra (solo uuid e conteggi). Un log che fallisce non deve annullare il ripristino.
  BEGIN
    INSERT INTO public.app_log (livello, evento, sorgente, messaggio, scuola_id, fingerprint, contesto)
    VALUES ('info', 'cron', 'server', 'demo_ripristina_timbrature: sede di prova ripulita', p_scuola,
            'demo-ripristina-timbrature:' || p_scuola::text,
            jsonb_build_object('campi', jsonb_build_object('operazione', 'demo-ripristina-timbrature', 'esito', 'ok')
                                        || (v_esito - 'sede' - 'a_secco')))
    ON CONFLICT (fingerprint, giorno) DO UPDATE
      SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'demo_ripristina_timbrature: fatto, log non scritto [%]', SQLSTATE;
  END;

  RETURN v_esito;
END;
$$;

REVOKE ALL ON FUNCTION public.demo_ripristina_timbrature(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_ripristina_timbrature(uuid, boolean) TO service_role;
