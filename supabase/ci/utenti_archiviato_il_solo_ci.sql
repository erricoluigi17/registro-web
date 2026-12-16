-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- SOLO PER IL DATABASE DELLA CI (`kidville-web-ci`). Sta fuori da `supabase/migrations/` apposta: l'integrazione
-- non la applica mai in produzione. Si lancia a mano con «DB migrate (CI)», PRIMA di
-- `supabase/migrations/20261216120902_timbrature_insegnanti.sql`.
--
-- COSA È: la sola colonna `utenti.archiviato_il`, identica alla definizione di
-- `20260920001032_docente_archiviato_e_cancella_fascicolo.sql` (sezione 1). Le timbrature la leggono
-- (`.is('archiviato_il', null)`) per escludere le persone archiviate; senza la colonna ogni lettura dell'elenco della
-- direzione fallisce con 42703.
--
-- COSA NON C'È, E PERCHÉ: il resto di quella migrazione (comando di cancellazione del fascicolo, funzioni e trigger
-- che poggiano su tabelle del personale che la CI non ha). Applicarla intera sulla CI la romperebbe o creerebbe oggetti
-- che nessuna prova usa.
--
-- Rilanciabile: `IF NOT EXISTS`.
-- ════════════════════════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.utenti
  ADD COLUMN IF NOT EXISTS archiviato_il timestamptz;
