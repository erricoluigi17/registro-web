-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- TIMBRATURE DELLE INSEGNANTI · Task 2 · tabelle, registro che non si modifica, timbratura atomica, pulizia
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
-- Progetto: docs/superpowers/specs/2026-12-16-timbrature-insegnanti-design.md
--
-- COSA FA:
--   · SEZIONE 1: le nove tabelle. Tutte con RLS attiva e SENZA policy. I privilegi sono tolti ad `anon`,
--     `authenticated` e anche a `service_role` (i permessi di default di Supabase danno tutto, TRUNCATE compreso), poi
--     ridati a `service_role` uno per uno: SELECT, INSERT, UPDATE, DELETE. Ogni chiave esterna ha il suo indice.
--     Le regole hanno `spenta_dal` (il giorno in cui la sede è stata spenta; solo a sede spenta); una chiusura non si
--     cancella ma si annulla con la firma (`annullata_da`, `annullata_il`); un indice unico parziale impedisce due
--     entrate concordate attive per la stessa persona e lo stesso giorno. A `service_role` resta DELETE su tutte le
--     tabelle: la sede di prova deve poter essere ripulita da `demo_ripristina` (Compito 9).
--   · SEZIONE 2: `timbrature_personale` e `ritardi_decisioni` non si modificano (un trigger rifiuta ogni UPDATE), non
--     si svuotano (un trigger per istruzione rifiuta TRUNCATE, che i trigger di riga non vedono) e si cancellano solo
--     oltre i 12 mesi, o se sono della sede di prova (uuid che comincia per `e2e00000`, la stessa convenzione di
--     `demo_i_guardia`). Nessun interruttore di sessione per scavalcarlo. Una correzione riguarda la stessa persona
--     (chiave composta) e lo stesso giorno di Roma (trigger `CORREZIONE_ALTRO_GIORNO`) della riga che sostituisce; un
--     annullo senza sostituzione (`solo_annulla`) prende l'ora dell'originale.
--   · SEZIONE 3: `timbratura_registra`, l'UNICO modo in cui nasce una timbratura da QR o da codice (l'ora si prende con
--     `clock_timestamp()` DOPO il blocco, mai con `now()`, fissato all'inizio della transazione), e `assenza_accorcia`, che
--     accorcia un'assenza in una sola transazione: annulla la riga vecchia (con la firma) e ne scrive una nuova con lo stesso
--     `dal`, dopo aver bloccato la vecchia con `FOR UPDATE` (due chiusure insieme, o una chiusura e un annullo, si mettono in fila).
--   · SEZIONE 4: `timbrature_pulizia`, la conservazione a 12 mesi (la programmazione sta nel Task 7).
--
-- Le chiavi verso `utenti` NON hanno cascata: chi ha timbrature si archivia, non si elimina (la cancellazione
-- vera dà un 23503, che il percorso di eliminazione del personale deve trattare come «da archiviare»).
-- Una timbratura non si corregge: la correzione è una riga nuova con `annulla_id` = la riga sostituita (una sola
-- correzione per riga: `annulla_id` è unico). `solo_annulla` = annulla senza sostituire (es. entrata toccata per errore).
--
-- Il codice che nomina queste tabelle e funzioni degrada su 42P01 / 42883 / PGRST205 / PGRST202 finché la
-- migrazione non è applicata (il database della CI non le ha): funzione spenta, mai 500.
--
-- Mai l'uuid di una sede. Ogni funzione: search_path fisso, REVOKE da PUBLIC/anon/authenticated, solo service_role.
-- Idempotente: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
--
-- COME SI VERIFICA, dopo il merge
--   Le nove tabelle ci sono, con RLS attiva (atteso: 9 righe, tutte `true`):
--     SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--      WHERE n.nspname = 'public' AND c.relname IN ('timbrature_regole','timbrature_orari_sede','timbrature_schermi',
--        'turni_personale','timbrature_personale','variazioni_personale','ritardi_decisioni','timbrature_chiusure',
--        'informative_personale_viste');
--   Nessun privilegio ad anon / authenticated (atteso: 0):
--     SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public'
--      AND grantee IN ('anon','authenticated') AND table_name IN ('timbrature_personale','ritardi_decisioni',
--        'timbrature_schermi','timbrature_regole');
--   Le funzioni e i trigger (atteso: 3 funzioni, 7 trigger):
--     SELECT proname FROM pg_proc WHERE proname IN ('timbratura_registra','assenza_accorcia','timbrature_pulizia');
--   Nessuna delle due funzioni nuove è eseguibile da anon o authenticated (atteso: 0):
--     SELECT count(*) FROM pg_proc p WHERE p.proname IN ('timbratura_registra','assenza_accorcia')
--      AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
--     SELECT tgname FROM pg_trigger WHERE tgname IN ('timbrature_personale_non_si_modifica',
--       'timbrature_personale_cancella_solo_vecchie','timbrature_personale_non_si_svuota',
--       'timbrature_personale_correzione_stesso_giorno','ritardi_decisioni_non_si_modifica',
--       'ritardi_decisioni_cancella_solo_vecchie','ritardi_decisioni_non_si_svuota');
--   Le tabelle sono vuote (atteso: 0):
--     SELECT count(*) FROM public.timbrature_personale;
--   Nel repo: __tests__/db/timbrature.test.ts (PGlite).
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   Si tolgono le sette funzioni (`timbratura_registra`, `assenza_accorcia`, `timbrature_pulizia`, `timbrature_non_si_modifica`,
--   `timbrature_cancella_solo_vecchie`, `timbrature_non_si_svuota`, `timbrature_correzione_stesso_giorno`), i sette
--   trigger e le nove tabelle (prima `timbrature_personale`: ha la chiave su sé
--   stessa). Prima, conta le righe: sono presenze di persone, e togliere una tabella con dati è una scelta del titolare.
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ═══ SEZIONE 1 · tabelle ═══

-- Le regole di una sede: se è accesa, da quando, fino a quando è «prova» (giorni che si vedono ma non contano nei
-- totali), ogni quanti secondi cambiano QR e cifre, chi è il responsabile che riceve l'avviso del mattino.
CREATE TABLE IF NOT EXISTS public.timbrature_regole (
  scuola_id      uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  attiva         boolean NOT NULL DEFAULT false,
  attiva_dal     date,
  prova_fino_al  date,
  spenta_dal     date,
  qr_secondi     smallint NOT NULL DEFAULT 10,
  cifre_secondi  smallint NOT NULL DEFAULT 20,
  responsabile_id uuid REFERENCES public.utenti(id),
  aggiornata_da  uuid REFERENCES public.utenti(id),
  aggiornata_il  timestamptz NOT NULL DEFAULT now(),
  -- `attiva_dal` resta la data della prima accensione; `spenta_dal` il giorno in cui la sede è stata spenta.
  CONSTRAINT timbrature_regole_spenta_chk CHECK (spenta_dal IS NULL OR NOT attiva),
  CONSTRAINT timbrature_regole_qr_secondi_chk CHECK (qr_secondi BETWEEN 5 AND 60),
  CONSTRAINT timbrature_regole_cifre_secondi_chk CHECK (cifre_secondi BETWEEN 5 AND 60)
);
CREATE INDEX IF NOT EXISTS timbrature_regole_responsabile_idx ON public.timbrature_regole (responsabile_id);
CREATE INDEX IF NOT EXISTS timbrature_regole_aggiornata_da_idx ON public.timbrature_regole (aggiornata_da);

-- Orario base e tolleranza: una riga per data di inizio validità, così cambiarli non ricalcola il passato.
CREATE TABLE IF NOT EXISTS public.timbrature_orari_sede (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scuola_id       uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  dal             date NOT NULL,
  inizio          time NOT NULL DEFAULT '08:00',
  fine            time NOT NULL DEFAULT '16:00',
  giorni          smallint[] NOT NULL DEFAULT ARRAY[1,2,3,4,5]::smallint[],
  tolleranza_min  smallint NOT NULL DEFAULT 10,
  creato_da       uuid REFERENCES public.utenti(id),
  creato_il       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT timbrature_orari_sede_dal_key UNIQUE (scuola_id, dal),
  CONSTRAINT timbrature_orari_sede_fine_chk CHECK (fine > inizio),
  -- Minuti interi e prima di 24:00: il calcolo non sa leggere '24:00:00' né i decimi di secondo.
  CONSTRAINT timbrature_orari_sede_inizio_minuti_chk CHECK (inizio < TIME '24:00' AND date_trunc('minute', inizio) = inizio),
  CONSTRAINT timbrature_orari_sede_fine_minuti_chk CHECK (fine < TIME '24:00' AND date_trunc('minute', fine) = fine),
  CONSTRAINT timbrature_orari_sede_tolleranza_chk CHECK (tolleranza_min BETWEEN 1 AND 60),
  CONSTRAINT timbrature_orari_sede_giorni_chk CHECK (cardinality(giorni) > 0 AND giorni <@ ARRAY[1,2,3,4,5,6]::smallint[])
);
CREATE INDEX IF NOT EXISTS timbrature_orari_sede_creato_da_idx ON public.timbrature_orari_sede (creato_da);

-- Il segreto dello schermo sta qui e non nelle regole: nessuna lettura delle regole può portarselo dietro.
CREATE TABLE IF NOT EXISTS public.timbrature_schermi (
  scuola_id    uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  impronta     text NOT NULL UNIQUE,
  segreto      text NOT NULL,
  abbinato_da  uuid REFERENCES public.utenti(id),
  abbinato_il  timestamptz NOT NULL DEFAULT now(),
  visto_il     timestamptz
);
CREATE INDEX IF NOT EXISTS timbrature_schermi_abbinato_da_idx ON public.timbrature_schermi (abbinato_da);

-- Il turno atteso di una persona (eccezione all'orario di sede): vale nella sede madre. Orario nullo = non lavora quel giorno.
CREATE TABLE IF NOT EXISTS public.turni_personale (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utente_id        uuid NOT NULL REFERENCES public.utenti(id),
  scuola_id        uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  giorno_settimana smallint NOT NULL,
  inizio           time,
  fine             time,
  dal              date NOT NULL,
  al               date,
  creato_da        uuid REFERENCES public.utenti(id),
  creato_il        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT turni_personale_giorno_chk CHECK (giorno_settimana BETWEEN 1 AND 6),
  CONSTRAINT turni_personale_orario_chk CHECK (
    (inizio IS NULL AND fine IS NULL) OR (inizio IS NOT NULL AND fine IS NOT NULL AND fine > inizio)
  ),
  CONSTRAINT turni_personale_periodo_chk CHECK (al IS NULL OR al >= dal),
  CONSTRAINT turni_personale_inizio_minuti_chk CHECK (inizio < TIME '24:00' AND date_trunc('minute', inizio) = inizio),
  CONSTRAINT turni_personale_fine_minuti_chk CHECK (fine < TIME '24:00' AND date_trunc('minute', fine) = fine)
);
CREATE INDEX IF NOT EXISTS turni_personale_utente_idx ON public.turni_personale (utente_id, dal);
CREATE INDEX IF NOT EXISTS turni_personale_scuola_idx ON public.turni_personale (scuola_id);
CREATE INDEX IF NOT EXISTS turni_personale_creato_da_idx ON public.turni_personale (creato_da);

-- Il registro delle entrate e uscite. Non si modifica e non si cancella (SEZIONE 2). La correzione è una riga nuova
-- che indica quella sostituita (`annulla_id`, unico: una sola correzione per riga).
CREATE TABLE IF NOT EXISTS public.timbrature_personale (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utente_id      uuid NOT NULL REFERENCES public.utenti(id),
  scuola_id      uuid NOT NULL REFERENCES public.schools(id),
  verso          text NOT NULL,
  avvenuta_il    timestamptz NOT NULL DEFAULT now(),
  metodo         text NOT NULL,
  registrata_da  uuid REFERENCES public.utenti(id),
  registrata_il  timestamptz NOT NULL DEFAULT now(),
  motivo         text,
  annulla_id     uuid,
  solo_annulla   boolean NOT NULL DEFAULT false,
  CONSTRAINT timbrature_personale_verso_chk CHECK (verso IN ('entrata', 'uscita')),
  CONSTRAINT timbrature_personale_metodo_chk CHECK (metodo IN ('qr', 'cifre', 'manuale')),
  CONSTRAINT timbrature_personale_motivo_chk CHECK (
    motivo IS NULL OR motivo IN ('dimenticata', 'telefono_non_disponibile', 'senza_rete', 'schermo_spento', 'errore_di_timbratura')
  ),
  -- Manuale se e solo se c'è chi l'ha registrata E il motivo: nessuna timbratura a mano anonima o senza ragione.
  CONSTRAINT timbrature_personale_manuale_chk CHECK (
    (metodo = 'manuale') = (registrata_da IS NOT NULL AND motivo IS NOT NULL)
    AND ((registrata_da IS NULL) = (motivo IS NULL))
  ),
  CONSTRAINT timbrature_personale_solo_annulla_chk CHECK (NOT solo_annulla OR annulla_id IS NOT NULL),
  CONSTRAINT timbrature_personale_annulla_se_stessa_chk CHECK (annulla_id IS NULL OR annulla_id <> id),
  CONSTRAINT timbrature_personale_annulla_key UNIQUE (annulla_id),
  -- La correzione riguarda la STESSA persona della riga che annulla: la chiave è composta (id, utente_id), e per
  -- questo `id` ha un vincolo unico insieme a `utente_id`. Lo stesso GIORNO lo garantisce un trigger (SEZIONE 2).
  CONSTRAINT timbrature_personale_id_utente_key UNIQUE (id, utente_id),
  CONSTRAINT timbrature_personale_annulla_fk FOREIGN KEY (annulla_id, utente_id)
    REFERENCES public.timbrature_personale (id, utente_id),
  -- Un'ora nel futuro farebbe rispondere «già registrata» alla timbratura vera: l'ora non supera la registrazione
  -- (un minuto di tolleranza per gli orologi).
  CONSTRAINT timbrature_personale_ora_non_futura_chk CHECK (avvenuta_il <= registrata_il + interval '1 minute')
);
CREATE INDEX IF NOT EXISTS timbrature_personale_utente_idx ON public.timbrature_personale (utente_id, avvenuta_il);
CREATE INDEX IF NOT EXISTS timbrature_personale_scuola_idx ON public.timbrature_personale (scuola_id, avvenuta_il);
CREATE INDEX IF NOT EXISTS timbrature_personale_registrata_da_idx ON public.timbrature_personale (registrata_da);

-- Entrata concordata prima (sposta l'ora attesa di quel giorno) o assenza: le registra la segreteria o la direzione.
CREATE TABLE IF NOT EXISTS public.variazioni_personale (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utente_id      uuid NOT NULL REFERENCES public.utenti(id),
  scuola_id      uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  tipo           text NOT NULL,
  dal            date NOT NULL,
  al             date NOT NULL,
  ora            time,
  registrata_da  uuid REFERENCES public.utenti(id),
  registrata_il  timestamptz NOT NULL DEFAULT now(),
  annullata_da   uuid REFERENCES public.utenti(id),
  annullata_il   timestamptz,
  CONSTRAINT variazioni_personale_tipo_chk CHECK (tipo IN ('entrata_concordata', 'assenza')),
  CONSTRAINT variazioni_personale_periodo_chk CHECK (al >= dal),
  CONSTRAINT variazioni_personale_ora_chk CHECK ((tipo = 'entrata_concordata') = (ora IS NOT NULL)),
  CONSTRAINT variazioni_personale_ora_minuti_chk CHECK (ora < TIME '24:00' AND date_trunc('minute', ora) = ora),
  CONSTRAINT variazioni_personale_annullo_chk CHECK ((annullata_da IS NULL) = (annullata_il IS NULL))
);
CREATE INDEX IF NOT EXISTS variazioni_personale_utente_idx ON public.variazioni_personale (utente_id, dal);
CREATE INDEX IF NOT EXISTS variazioni_personale_scuola_idx ON public.variazioni_personale (scuola_id, dal);
CREATE INDEX IF NOT EXISTS variazioni_personale_registrata_da_idx ON public.variazioni_personale (registrata_da);
CREATE INDEX IF NOT EXISTS variazioni_personale_annullata_da_idx ON public.variazioni_personale (annullata_da);
-- Due clic insieme non creano due entrate concordate per lo stesso giorno della stessa persona.
CREATE UNIQUE INDEX IF NOT EXISTS variazioni_personale_entrata_concordata_unica
  ON public.variazioni_personale (utente_id, dal)
  WHERE tipo = 'entrata_concordata' AND annullata_il IS NULL;

-- «Comunicato / non comunicato» lo decide una persona, mai il programma. Ogni decisione è firmata; vale l'ultima,
-- le precedenti restano leggibili (per questo la tabella non si modifica).
CREATE TABLE IF NOT EXISTS public.ritardi_decisioni (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utente_id  uuid NOT NULL REFERENCES public.utenti(id),
  scuola_id  uuid NOT NULL REFERENCES public.schools(id),
  giorno     date NOT NULL,
  esito      text NOT NULL,
  decisa_da  uuid NOT NULL REFERENCES public.utenti(id),
  decisa_il  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ritardi_decisioni_esito_chk CHECK (esito IN ('comunicato', 'non_comunicato'))
);
CREATE INDEX IF NOT EXISTS ritardi_decisioni_utente_idx ON public.ritardi_decisioni (utente_id, giorno);
CREATE INDEX IF NOT EXISTS ritardi_decisioni_scuola_idx ON public.ritardi_decisioni (scuola_id, giorno);
CREATE INDEX IF NOT EXISTS ritardi_decisioni_decisa_da_idx ON public.ritardi_decisioni (decisa_da);

-- I giorni in cui la sede è chiusa: non sono «non timbrati».
CREATE TABLE IF NOT EXISTS public.timbrature_chiusure (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scuola_id  uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  dal        date NOT NULL,
  al         date NOT NULL,
  creata_da  uuid REFERENCES public.utenti(id),
  creata_il  timestamptz NOT NULL DEFAULT now(),
  -- Una chiusura non si cancella: si annulla con la firma.
  annullata_da uuid REFERENCES public.utenti(id),
  annullata_il timestamptz,
  CONSTRAINT timbrature_chiusure_periodo_chk CHECK (al >= dal),
  CONSTRAINT timbrature_chiusure_annullo_chk CHECK ((annullata_da IS NULL) = (annullata_il IS NULL))
);
CREATE INDEX IF NOT EXISTS timbrature_chiusure_scuola_idx ON public.timbrature_chiusure (scuola_id, dal);
CREATE INDEX IF NOT EXISTS timbrature_chiusure_creata_da_idx ON public.timbrature_chiusure (creata_da);
CREATE INDEX IF NOT EXISTS timbrature_chiusure_annullata_da_idx ON public.timbrature_chiusure (annullata_da);

-- La presa visione dell'informativa (art. 4, c. 3, L. 300/1970): senza, non si timbra.
CREATE TABLE IF NOT EXISTS public.informative_personale_viste (
  utente_id  uuid NOT NULL REFERENCES public.utenti(id),
  versione   text NOT NULL,
  vista_il   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (utente_id, versione)
);

-- Tutte chiuse ai ruoli del client: RLS attiva e nessuna policy, privilegi solo al server.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['timbrature_regole', 'timbrature_orari_sede', 'timbrature_schermi', 'turni_personale',
                           'timbrature_personale', 'variazioni_personale', 'ritardi_decisioni', 'timbrature_chiusure',
                           'informative_personale_viste']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    -- Anche il server perde TRUNCATE, TRIGGER e REFERENCES (i permessi di default di Supabase danno tutto):
    -- TRUNCATE svuoterebbe il registro senza far scattare i trigger di riga.
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', t);
  END LOOP;
END;
$$;

-- ═══ SEZIONE 2 · il registro non si modifica ═══

-- Nessuna modifica di riga, mai. Nessun interruttore di sessione: non esiste un `SET` che lo spenga.
CREATE OR REPLACE FUNCTION public.timbrature_non_si_modifica()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'TIMBRATURA_NON_MODIFICABILE: una timbratura o una decisione non si modifica, si corregge con una riga nuova'
    USING ERRCODE = '23000';
END;
$$;

-- Cancellazione ammessa solo per le righe oltre i 12 mesi (stesso confine di `timbrature_pulizia`) o della sede di
-- prova (uuid che comincia per `e2e00000`, come `demo_i_guardia`). Il giorno di una decisione è `giorno`.
CREATE OR REPLACE FUNCTION public.timbrature_cancella_solo_vecchie()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quando timestamptz;
BEGIN
  IF old.scuola_id::text LIKE 'e2e00000%' THEN
    RETURN old;
  END IF;
  IF tg_table_name = 'ritardi_decisioni' THEN
    v_quando := old.giorno::timestamptz;
  ELSE
    v_quando := old.avvenuta_il;
  END IF;
  IF v_quando >= now() - interval '12 months' THEN
    RAISE EXCEPTION 'TIMBRATURA_NON_CANCELLABILE: si cancella solo dopo 12 mesi (o nella sede di prova)'
      USING ERRCODE = '23000';
  END IF;
  RETURN old;
END;
$$;

-- Il registro non si svuota: TRUNCATE non fa scattare i trigger di riga, ci vuole un trigger per istruzione.
CREATE OR REPLACE FUNCTION public.timbrature_non_si_svuota()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'TIMBRATURA_NON_SVUOTABILE: public.% è un registro, non si svuota', tg_table_name
    USING ERRCODE = '23000';
END;
$$;

-- Una correzione riguarda lo stesso giorno di Roma della riga che annulla (la stessa persona la garantisce la chiave
-- composta; vale anche per l'annullo, che prende l'ora dell'originale): spostare una timbratura da un giorno all'altro cambierebbe i conteggi senza lasciare traccia.
CREATE OR REPLACE FUNCTION public.timbrature_correzione_stesso_giorno()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_originale timestamptz;
BEGIN
  IF new.annulla_id IS NULL THEN
    RETURN new;
  END IF;
  SELECT t.avvenuta_il INTO v_originale FROM public.timbrature_personale t WHERE t.id = new.annulla_id;
  -- Un annullo senza sostituzione non ha un'ora sua: prende quella dell'originale (la segreteria può annullare anche
  -- una timbratura di ieri). Il trigger è BEFORE: scatta prima dei CHECK della tabella.
  IF new.solo_annulla AND FOUND THEN
    new.avvenuta_il := v_originale;
  END IF;
  IF FOUND AND (v_originale AT TIME ZONE 'Europe/Rome')::date <> (new.avvenuta_il AT TIME ZONE 'Europe/Rome')::date THEN
    RAISE EXCEPTION 'CORREZIONE_ALTRO_GIORNO: una correzione riguarda lo stesso giorno della timbratura che sostituisce'
      USING ERRCODE = '23000';
  END IF;
  RETURN new;
END;
$$;

REVOKE ALL ON FUNCTION public.timbrature_non_si_svuota() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.timbrature_correzione_stesso_giorno() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timbrature_non_si_svuota() TO service_role;
GRANT EXECUTE ON FUNCTION public.timbrature_correzione_stesso_giorno() TO service_role;

REVOKE ALL ON FUNCTION public.timbrature_non_si_modifica() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.timbrature_cancella_solo_vecchie() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timbrature_non_si_modifica() TO service_role;
GRANT EXECUTE ON FUNCTION public.timbrature_cancella_solo_vecchie() TO service_role;

DROP TRIGGER IF EXISTS timbrature_personale_non_si_modifica ON public.timbrature_personale;
CREATE TRIGGER timbrature_personale_non_si_modifica
  BEFORE UPDATE ON public.timbrature_personale
  FOR EACH ROW EXECUTE FUNCTION public.timbrature_non_si_modifica();

DROP TRIGGER IF EXISTS timbrature_personale_cancella_solo_vecchie ON public.timbrature_personale;
CREATE TRIGGER timbrature_personale_cancella_solo_vecchie
  BEFORE DELETE ON public.timbrature_personale
  FOR EACH ROW EXECUTE FUNCTION public.timbrature_cancella_solo_vecchie();

DROP TRIGGER IF EXISTS timbrature_personale_non_si_svuota ON public.timbrature_personale;
CREATE TRIGGER timbrature_personale_non_si_svuota
  BEFORE TRUNCATE ON public.timbrature_personale
  FOR EACH STATEMENT EXECUTE FUNCTION public.timbrature_non_si_svuota();

DROP TRIGGER IF EXISTS timbrature_personale_correzione_stesso_giorno ON public.timbrature_personale;
CREATE TRIGGER timbrature_personale_correzione_stesso_giorno
  BEFORE INSERT ON public.timbrature_personale
  FOR EACH ROW EXECUTE FUNCTION public.timbrature_correzione_stesso_giorno();

DROP TRIGGER IF EXISTS ritardi_decisioni_non_si_svuota ON public.ritardi_decisioni;
CREATE TRIGGER ritardi_decisioni_non_si_svuota
  BEFORE TRUNCATE ON public.ritardi_decisioni
  FOR EACH STATEMENT EXECUTE FUNCTION public.timbrature_non_si_svuota();

DROP TRIGGER IF EXISTS ritardi_decisioni_non_si_modifica ON public.ritardi_decisioni;
CREATE TRIGGER ritardi_decisioni_non_si_modifica
  BEFORE UPDATE ON public.ritardi_decisioni
  FOR EACH ROW EXECUTE FUNCTION public.timbrature_non_si_modifica();

DROP TRIGGER IF EXISTS ritardi_decisioni_cancella_solo_vecchie ON public.ritardi_decisioni;
CREATE TRIGGER ritardi_decisioni_cancella_solo_vecchie
  BEFORE DELETE ON public.ritardi_decisioni
  FOR EACH ROW EXECUTE FUNCTION public.timbrature_cancella_solo_vecchie();

-- ═══ SEZIONE 3 · timbratura atomica ═══

-- L'unico punto in cui nasce una timbratura da QR o da codice. Un blocco consultivo per persona serializza i doppi
-- tocchi (rete lenta): il secondo vede la riga del primo.
--   · «ultima timbratura valida» = l'ultima del GIORNO DI ROMA di oggi che non è stata sostituita (nessuna riga la
--     indica con `annulla_id`) e non è essa stessa un annullo (`solo_annulla`). Con una catena di correzioni A ← B ← C
--     vale solo C: A e B sono indicate da un'altra riga. Una riga di ieri non conta: l'uscita dimenticata ieri non
--     impedisce di entrare stamattina.
--   · stesso verso entro 2 minuti dall'ultima → la riga esistente, `gia_registrata` vero (doppio tocco);
--   · stesso verso più tardi → GIA_TIMBRATO;
--   · altrimenti inserisce, con l'ora del server (mai quella del telefono).
-- L'ora è `clock_timestamp()` letto SUBITO DOPO il blocco, in una variabile usata in tutta la funzione (filtri, confronto
-- dei 2 minuti, inserimento): `now()` è fissato all'inizio della transazione, quindi una richiesta cominciata prima ma
-- arrivata al blocco dopo avrebbe un'ora precedente alla riga della prima e il filtro `avvenuta_il <= now()` gliela
-- nasconderebbe (doppia entrata). Anche `registrata_il` è quell'ora: non precede mai `avvenuta_il`.
-- Solo QR e cifre: la timbratura manuale la scrive la segreteria con le sue regole.
CREATE OR REPLACE FUNCTION public.timbratura_registra(
  p_utente uuid, p_scuola uuid, p_verso text, p_metodo text
) RETURNS TABLE (id uuid, avvenuta_il timestamptz, gia_registrata boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_ultima public.timbrature_personale%ROWTYPE;
  v_nuova  public.timbrature_personale%ROWTYPE;
  v_ora    timestamptz;
BEGIN
  IF p_utente IS NULL OR p_scuola IS NULL OR p_verso IS NULL OR p_metodo IS NULL
     OR p_verso NOT IN ('entrata', 'uscita') OR p_metodo NOT IN ('qr', 'cifre') THEN
    RAISE EXCEPTION 'TIMBRATURA_NON_VALIDA: verso o metodo non ammessi' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('timbratura|' || p_utente::text, 0));
  -- L'ora si prende DOPO il blocco: chi aspettava vede le righe di chi l'ha preceduto.
  v_ora := clock_timestamp();

  SELECT t.* INTO v_ultima
    FROM public.timbrature_personale t
   WHERE t.utente_id = p_utente
     AND t.avvenuta_il <= v_ora
     AND t.avvenuta_il >= v_ora - interval '1 day'
     AND (t.avvenuta_il AT TIME ZONE 'Europe/Rome')::date = (v_ora AT TIME ZONE 'Europe/Rome')::date
     AND NOT t.solo_annulla
     AND NOT EXISTS (SELECT 1 FROM public.timbrature_personale s WHERE s.annulla_id = t.id)
   ORDER BY t.avvenuta_il DESC, t.registrata_il DESC, t.id DESC
   LIMIT 1;

  IF FOUND AND v_ultima.verso = p_verso THEN
    IF v_ultima.avvenuta_il >= v_ora - interval '2 minutes' THEN
      RETURN QUERY SELECT v_ultima.id, v_ultima.avvenuta_il, true;
      RETURN;
    END IF;
    RAISE EXCEPTION 'GIA_TIMBRATO' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, avvenuta_il, registrata_il, metodo)
  VALUES (p_utente, p_scuola, p_verso, v_ora, v_ora, p_metodo)
  RETURNING * INTO v_nuova;

  RETURN QUERY SELECT v_nuova.id, v_nuova.avvenuta_il, false;
END;
$$;

REVOKE ALL ON FUNCTION public.timbratura_registra(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timbratura_registra(uuid, uuid, text, text) TO service_role;

-- Accorcia un'assenza ancora attiva (rientro anticipato): `p_al` è il nuovo ultimo giorno di assenza. Una sola transazione:
-- la riga vecchia si legge con `FOR UPDATE` (una seconda chiusura, o un annullo, aspetta e poi la trova già annullata), si
-- annulla con la firma e se ne scrive una nuova con lo stesso `dal`. Se un passo fallisce non resta niente a metà. Le regole
-- «da ieri in poi» e il ruolo le controlla la route; qui stanno quelle che dipendono dalla riga letta sotto blocco.
--   · VARIAZIONE_NON_TROVATA: nessuna assenza con quell'id in quella sede;
--   · VARIAZIONE_GIA_ANNULLATA: annullata nel frattempo da un'altra richiesta;
--   · INTERVALLO_NON_VALIDO: `p_al` prima di `dal`; DATA_NON_MODIFICABILE: `p_al` non accorcia (>= `al`).
CREATE OR REPLACE FUNCTION public.assenza_accorcia(
  p_scuola uuid, p_id uuid, p_al date, p_da uuid
) RETURNS TABLE (id uuid, tipo text, dal date, al date)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_vecchia public.variazioni_personale%ROWTYPE;
  v_nuova   public.variazioni_personale%ROWTYPE;
BEGIN
  IF p_scuola IS NULL OR p_id IS NULL OR p_al IS NULL OR p_da IS NULL THEN
    RAISE EXCEPTION 'ASSENZA_NON_VALIDA: parametri mancanti' USING ERRCODE = '22023';
  END IF;

  SELECT v.* INTO v_vecchia
    FROM public.variazioni_personale v
   WHERE v.id = p_id AND v.scuola_id = p_scuola AND v.tipo = 'assenza'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VARIAZIONE_NON_TROVATA' USING ERRCODE = 'P0002';
  END IF;
  IF v_vecchia.annullata_il IS NOT NULL THEN
    RAISE EXCEPTION 'VARIAZIONE_GIA_ANNULLATA' USING ERRCODE = 'P0001';
  END IF;
  IF p_al < v_vecchia.dal THEN
    RAISE EXCEPTION 'INTERVALLO_NON_VALIDO' USING ERRCODE = '22023';
  END IF;
  IF p_al >= v_vecchia.al THEN
    RAISE EXCEPTION 'DATA_NON_MODIFICABILE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.variazioni_personale
     SET annullata_da = p_da, annullata_il = clock_timestamp()
   WHERE id = v_vecchia.id;

  INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, ora, registrata_da)
  VALUES (v_vecchia.utente_id, v_vecchia.scuola_id, 'assenza', v_vecchia.dal, p_al, NULL, p_da)
  RETURNING * INTO v_nuova;

  RETURN QUERY SELECT v_nuova.id, v_nuova.tipo, v_nuova.dal, v_nuova.al;
END;
$$;

REVOKE ALL ON FUNCTION public.assenza_accorcia(uuid, uuid, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assenza_accorcia(uuid, uuid, date, uuid) TO service_role;

-- ═══ SEZIONE 4 · pulizia ═══

-- La conservazione a 12 mesi. Toglie timbrature, decisioni e variazioni più vecchie di 12 mesi (le variazioni secondo
-- `al`, l'ultimo giorno del periodo). Rispetta il legame `annulla_id`: una riga vecchia che una riga RECENTE (o una
-- sua antenata nella catena) indica ancora resta, perché la chiave esterna non permette di toglierla; restano anche
-- le righe che correggono una riga tenuta (la catena si tiene intera, a monte e a valle). Scrive in
-- `app_log` (firma `cron:timbrature-pulizia`) quante ne ha tolte, solo numeri. Restituisce i conteggi.
CREATE OR REPLACE FUNCTION public.timbrature_pulizia()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_taglio    timestamptz := now() - interval '12 months';
  v_timbrature integer;
  v_decisioni  integer;
  v_variazioni integer;
  v_esito      jsonb;
BEGIN
  WITH RECURSIVE da_tenere (id) AS (
    SELECT t.id FROM public.timbrature_personale t WHERE t.avvenuta_il >= v_taglio
    UNION
    -- chi sta a monte (la riga sostituita) e a valle (le righe che correggono una riga tenuta)
    SELECT x.id
      FROM da_tenere d
      JOIN public.timbrature_personale p ON p.id = d.id
      JOIN public.timbrature_personale x ON x.id = p.annulla_id OR x.annulla_id = p.id
  ),
  tolte AS (
    DELETE FROM public.timbrature_personale t
     WHERE t.avvenuta_il < v_taglio
       AND NOT EXISTS (SELECT 1 FROM da_tenere d WHERE d.id = t.id)
    RETURNING 1
  )
  SELECT count(*) INTO v_timbrature FROM tolte;

  WITH tolte AS (
    DELETE FROM public.ritardi_decisioni r WHERE r.giorno::timestamptz < v_taglio RETURNING 1
  )
  SELECT count(*) INTO v_decisioni FROM tolte;

  WITH tolte AS (
    DELETE FROM public.variazioni_personale v WHERE v.al::timestamptz < v_taglio RETURNING 1
  )
  SELECT count(*) INTO v_variazioni FROM tolte;

  v_esito := jsonb_build_object('timbrature', v_timbrature, 'decisioni', v_decisioni, 'variazioni', v_variazioni);

  BEGIN
    INSERT INTO public.app_log (livello, evento, sorgente, messaggio, fingerprint, contesto)
    VALUES ('info', 'cron', 'server', 'timbrature: pulizia dei 12 mesi eseguita', 'cron:timbrature-pulizia',
            jsonb_build_object('campi', jsonb_build_object('operazione', 'timbrature-pulizia', 'esito', 'ok',
              'timbrature', v_timbrature, 'decisioni', v_decisioni, 'variazioni', v_variazioni)))
    ON CONFLICT (fingerprint, giorno) DO UPDATE
      SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'timbrature: pulizia fatta, log non scritto [%]', SQLSTATE;
  END;

  RETURN v_esito;
END;
$$;

REVOKE ALL ON FUNCTION public.timbrature_pulizia() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timbrature_pulizia() TO service_role;
