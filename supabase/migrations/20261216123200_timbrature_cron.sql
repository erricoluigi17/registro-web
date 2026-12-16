-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- TIMBRATURE DELLE INSEGNANTI · Task 7 · l'avviso del mattino: il giro SQL ogni 5 minuti e la pulizia di ogni notte
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
--
-- COSA FA:
--   · `timbrature_controllo_tick(p_adesso)`: il giro. Stessa forma di `galleria_programmate_tick`
--     (20261210194105_galleria_programmata_cron.sql): prima il filtro («c'è lavoro?»), poi, solo con lavoro, la
--     configurazione dal Vault e la chiamata a `/api/timbrature/controllo/cron` (timeout 300 s = `maxDuration` della route, che spedisce anche la push).
--     `p_adesso` esiste per provarlo con l'orologio finto; il job lo chiama senza argomenti (= now()).
--   · il job `timbrature-controllo`, ogni 5 minuti, e il job `timbrature-pulizia`, una volta per notte, che chiama
--     DIRETTAMENTE `timbrature_pulizia()` (SEZIONE 4 di 20261216120902_timbrature_insegnanti.sql: non passa dal server).
--   · `salute_cron_esiti()` ridefinita (copia INTERA di quella di 20261210194105): cambia solo l'elenco dei job «a coda
--     vuota», che ora ha anche `timbrature-controllo`, e il commento che lo spiega.
--
-- LA CONDIZIONE DI LAVORO (il server si chiama solo se valgono TUTTE):
--   1. a Roma è un giorno da lunedì a sabato, fra le 6:30 e le 19:30 (l'avviso del mattino non ha senso di notte né la domenica);
--   2. esiste una sede con le timbrature accese (`attiva`), accese già da oggi (`attiva_dal` vuota o non futura) e NON chiusa
--      oggi (nessuna riga di `timbrature_chiusure` non annullata che copra il giorno).
--   Tutto il resto (orari, turni, assenze) lo decide il server: qui basta non chiamarlo a sede ferma, che sono ~17 ore su 24 e
--   tutta la domenica.
--
-- LOG. `app_log` riceve solo `operazione` ed `esito` e lo sqlstate. Fingerprint: `timbrature-controllo-cron-config-assente` e
-- `cron:timbrature-controllo:chiamata-fallita`.
--
-- DB DELLA CI: nessuna guardia serve per la funzione (plpgsql: le tabelle si risolvono quando gira, e sulla CI non gira); i job
-- si programmano solo se c'è pg_cron.
--
-- COME SI VERIFICA, dopo il merge
--   I due job ci sono (atteso: due righe, la prima `*/5 * * * *`):
--     SELECT jobname, schedule FROM cron.job WHERE jobname IN ('timbrature-controllo', 'timbrature-pulizia') ORDER BY jobname DESC;
--   Il filtro c'è (atteso: true):
--     SELECT p.prosrc ~ 'timbrature_regole' AND p.prosrc ~ 'timbrature_chiusure' FROM pg_proc p WHERE p.proname = 'timbrature_controllo_tick';
--   La salute (atteso: vivo_il entro pochi minuti):
--     SELECT job, esito, vivo_il FROM public.salute_cron_esiti() WHERE job IN ('timbrature-controllo', 'timbrature-pulizia');
--   Nel repo: __tests__/lib/timbrature-tick-sql.test.ts (su PGlite).
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   `cron.unschedule` dei due job e `DROP FUNCTION public.timbrature_controllo_tick(timestamptz)`; la `salute_cron_esiti()` torna a
--   quella di 20261210194105_galleria_programmata_cron.sql (elenco con `storici-stampe` e `galleria-programmate`).
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ═══ SEZIONE 1 · il giro ═══

CREATE OR REPLACE FUNCTION public.timbrature_controllo_tick(p_adesso timestamptz DEFAULT now())
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
declare base text; segreto text; origine text; v_roma timestamp; v_oggi date;
begin
  -- 1. Il server solo se c'è lavoro: giorno e ora di Roma (il confine delle 19:30 si confronta sul MINUTO: il giro delle 19:30:00,3 non salta), poi una sede accesa e non chiusa oggi. Vedi la testata.
  v_roma := p_adesso at time zone 'Europe/Rome';
  v_oggi := v_roma::date;
  if extract(isodow from v_roma) not between 1 and 6
     or v_roma::time < time '06:30'
     or date_trunc('minute', v_roma)::time > time '19:30' then
    return;
  end if;
  if not exists (
    select 1 from public.timbrature_regole r
     where r.attiva
       and (r.attiva_dal is null or r.attiva_dal <= v_oggi)
       and not exists (
         select 1 from public.timbrature_chiusure c
          where c.scuola_id = r.scuola_id and c.dal <= v_oggi and c.al >= v_oggi
             and c.annullata_il is null
       )
  ) then
    return;
  end if;

  -- 2. Solo ora, con un lavoro da fare, la configurazione dal Vault e la chiamata.
  begin
    base := public.cron_config('app.push_dispatch_url');
    segreto := public.cron_config('app.cron_secret');
    if coalesce(base,'')='' then base := public.cron_config('app.notifiche_promemoria_url'); end if;
    origine := substring(base from '^https?://[^/]+');
    if coalesce(origine,'')='' or coalesce(segreto,'')='' then
      begin
        insert into public.app_log(livello,evento,sorgente,messaggio,fingerprint,contesto)
        values('error','cron','server','Configurazione cron timbrature mancante','timbrature-controllo-cron-config-assente',
               jsonb_build_object('campi', jsonb_build_object(
                 'operazione','timbrature-controllo','esito','configurazione-assente')))
        on conflict (fingerprint, giorno) do update set occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
      exception when others then raise warning 'timbrature-controllo: configurazione cron mancante, log non scritto [%]', SQLSTATE;
      end;
      return;
    end if;
    perform public.cron_http_post('timbrature-controllo', url:=origine||'/api/timbrature/controllo/cron',headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',segreto),body:='{}'::jsonb,timeout_milliseconds:=300000);
  exception when others then
    begin
      insert into public.app_log(livello,evento,sorgente,messaggio,fingerprint,contesto)
      values('error','cron','server','timbrature-controllo: chiamata del giro non riuscita',
             'cron:timbrature-controllo:chiamata-fallita',
             jsonb_build_object('campi', jsonb_build_object(
               'operazione','timbrature-controllo','esito','chiamata-fallita','sqlstate',SQLSTATE)))
      on conflict (fingerprint, giorno) do update set occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
    exception when others then raise warning 'timbrature-controllo: chiamata fallita, log non scritto [%]', SQLSTATE;
    end;
  end;
end $$;

REVOKE ALL ON FUNCTION public.timbrature_controllo_tick(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timbrature_controllo_tick(timestamptz) TO service_role;

-- ═══ SEZIONE 2 · i job ═══

-- `pg_cron` c'è se c'è la funzione che si chiama; sul DB della CI no, e lì i job non servono.
-- Con `pg_cron` presente, un job non programmato è un guasto: una riga `error`, solo codici, e la migrazione prosegue.
-- La pulizia gira alle 02:40 UTC (le 3:40 o le 4:40 a Roma): a scuola chiusa, lontano dai giri dei minuti tondi.
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE NOTICE 'timbrature: pg_cron assente, job non programmati';
    RETURN;
  END IF;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('timbrature-controllo', 'timbrature-pulizia');
  PERFORM cron.schedule('timbrature-controllo', '*/5 * * * *', $cron$ SELECT public.timbrature_controllo_tick(); $cron$);
  PERFORM cron.schedule('timbrature-pulizia', '40 2 * * *', $cron$ SELECT public.timbrature_pulizia(); $cron$);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'timbrature: job non programmati [%]', SQLSTATE;
  BEGIN
    INSERT INTO public.app_log (livello, evento, sorgente, messaggio, fingerprint, contesto)
    VALUES ('error', 'migrazione', 'server', 'timbrature: job non programmati', 'migrazione:timbrature-non-programmato',
            jsonb_build_object('campi', jsonb_build_object(
              'operazione', 'timbrature', 'esito', 'non-programmato', 'sqlstate', SQLSTATE)))
    ON CONFLICT (fingerprint, giorno) DO UPDATE
      SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'timbrature: job non programmati e non registrati [%]', SQLSTATE;
  END;
END $$;

-- ═══ SEZIONE 3 · la salute ═══

-- `timbrature-controllo` è un job «a coda vuota»: chiama il server solo nelle ore e nei giorni di lavoro, quindi di notte e la
-- domenica l'ultima chiamata chiusa invecchia mentre il giro SQL riesce ogni 5 minuti. Qui `salute_cron_esiti()` è la copia INTERA
-- di quella di 20261210194105_galleria_programmata_cron.sql (stessa firma, SECURITY DEFINER, STABLE, search_path vuoto, stessi
-- permessi): cambia solo l'elenco `ARRAY[...]` dei job dichiarati, che ora ha anche `timbrature-controllo`.
CREATE OR REPLACE FUNCTION public.salute_cron_esiti()
RETURNS TABLE (job text, cadenza text, esito text, visto_il timestamptz, vivo_il timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF to_regclass('cron.job') IS NULL
     OR to_regclass('public.cron_ultimo_esito') IS NULL
     OR to_regclass('public.cron_chiamate') IS NULL THEN
    RAISE EXCEPTION 'salute_cron_esiti: cron.job, public.cron_ultimo_esito o public.cron_chiamate assente';
  END IF;

  RETURN QUERY
  SELECT coalesce(j.jobname::text, 'jobid-' || j.jobid::text),
         j.schedule::text,
         (CASE
            WHEN u.job IS NULL THEN NULL
            WHEN u.http AND u.ultima_chiamata_esito = 'timeout' THEN 'timeout'
            WHEN u.http AND u.ultima_chiamata_esito IN ('errore-http', 'errore-rete') THEN 'fallito'
            WHEN u.http AND u.ultima_chiamata_esito = 'ok' THEN 'ok'
            -- Mai vivo, e con un nome suo: la salute dice perché il job è senza esito buono.
            WHEN u.http AND u.ultima_chiamata_esito = 'esito-ignoto' THEN 'ignoto'
            WHEN NOT u.http AND u.ultima_esecuzione_stato = 'failed' THEN 'fallito'
            WHEN NOT u.http AND u.ultima_esecuzione_stato = 'succeeded' THEN 'ok'
            ELSE NULL
          END)::text,
         -- L'ultimo giro: per un job HTTP la sua ultima chiamata chiusa; finché non ne ha una (`http`
         -- diventa vero già alla prima chiamata APERTA), l'ultima esecuzione SQL: un job già visto
         -- girare non è «in attesa del primo esito».
         CASE WHEN u.http THEN coalesce(u.ultima_chiamata_il, u.ultima_esecuzione_il) ELSE u.ultima_esecuzione_il END,
         -- Vivo: l'ultimo successo; per un job HTTP anche l'ultimo timeout del client (la route può
         -- aver finito lo stesso). L'ultima esecuzione SQL riuscita vale per un job HTTP senza
         -- nessuna chiamata chiusa (`http` vero alla prima chiamata APERTA, la stessa riga che
         -- `visto_il` legge dall'esecuzione), e solo se nessuna sua chiamata è aperta da più di 30
         -- minuti (pg_net fermo: la funzione SQL riesce, la richiesta resta in coda). 30 minuti: il
         -- timeout più lungo dei job (5 minuti) più un giro di cron_esiti() (10 minuti), con margine.
         -- Con almeno una chiamata chiusa un giro SQL riuscito non vale più: per la sessione 6
         -- `ultimo_ok_il` di un job HTTP cambia solo con le chiamate, e un giro che non ha chiamato
         -- (URL assente e RETURN, net.http_post fallita dentro EXCEPTION WHEN OTHERS) riesce lo stesso.
         -- Fanno eccezione i job «a coda vuota» dell'elenco qui sotto, che chiamano il server solo
         -- quando hanno lavoro: per loro un giro SQL riuscito senza chiamata è il caso normale (coda
         -- vuota), e vale anche dopo la prima chiamata chiusa, con lo stesso limite dei 30 minuti
         -- sulle chiamate aperte, e solo se l'ultima chiamata chiusa è andata bene ('ok', o il
         -- timeout del client che vale come vivo): con lavoro in coda il job chiama a ogni giro, e se
         -- il server respinge (errore-http, errore-rete) o la risposta non si legge (esito-ignoto) il
         -- giro SQL riesce lo stesso, perché cron_http_post accoda e torna. Senza questa condizione la
         -- salute direbbe ok per sempre, con «ultimo esito fallito» che non esce mai dalla finestra.
         -- Nell'elenco: `storici-stampe` (storici_tick, sessione 8), che dal 25/10 chiama
         -- /api/admin/storici/cron solo se storici_generazioni ha una riga da prendere,
         -- `galleria-programmate` (galleria_programmate_tick), che dal 10/12/2026 chiama
         -- /api/gallery/programmate/cron solo se c'è un contenuto scaduto da far uscire o uno uscito da
         -- annunciare, e `timbrature-controllo` (timbrature_controllo_tick, questo file), che dal 16/12/2026
         -- chiama /api/timbrature/controllo/cron solo di giorno, da lunedì a sabato, e con una sede accesa e
         -- aperta. Un job entra nell'elenco solo se la sua funzione ha davvero il filtro.
         GREATEST(u.ultimo_ok_il,
                  CASE WHEN u.http AND u.ultima_chiamata_esito = 'timeout' THEN u.ultima_chiamata_il END,
                  CASE WHEN u.http AND u.ultima_chiamata_il IS NULL
                            AND u.ultima_esecuzione_stato = 'succeeded'
                            AND (a.aperta_dal IS NULL OR a.aperta_dal > now() - interval '30 minutes')
                       THEN u.ultima_esecuzione_il END,
                  CASE WHEN u.job = ANY (ARRAY['storici-stampe','galleria-programmate','timbrature-controllo']::text[])
                            AND u.ultima_esecuzione_stato = 'succeeded'
                            AND (a.aperta_dal IS NULL OR a.aperta_dal > now() - interval '30 minutes')
                            AND u.ultima_chiamata_esito IN ('ok', 'timeout')
                       THEN u.ultima_esecuzione_il END)
    FROM cron.job AS j
    LEFT JOIN public.cron_ultimo_esito AS u
      ON u.job = coalesce(j.jobname::text, 'jobid-' || j.jobid::text)
    LEFT JOIN (SELECT c.job, min(c.inviata_il) AS aperta_dal
                 FROM public.cron_chiamate AS c
                WHERE c.verificata_il IS NULL
                GROUP BY c.job) AS a
      ON a.job = u.job
   WHERE j.active
   ORDER BY 1;
END;
$$;

COMMENT ON FUNCTION public.salute_cron_esiti() IS
  'Sola lettura per /api/health (controllo cron-esiti): un job attivo di cron.job per riga, con cadenza, esito dell''ultimo giro, istante dell''ultimo giro e ultimo istante da vivo, da cron_ultimo_esito e dalle chiamate aperte di cron_chiamate (sessione 6). Solo service_role. Sessione 7 della seconda serie di robustezza; la sessione 8 aggiunge l''elenco dei job «a coda vuota» (storici-stampe), la galleria programmata vi aggiunge galleria-programmate e le timbrature timbrature-controllo.';

REVOKE ALL ON FUNCTION public.salute_cron_esiti() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salute_cron_esiti() TO service_role;

NOTIFY pgrst, 'reload schema';
