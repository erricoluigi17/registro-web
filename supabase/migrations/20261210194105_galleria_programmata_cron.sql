-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 8 (prima metà) · il giro SQL che ogni minuto chiama il server solo se c'è lavoro
-- La applica l'integrazione GitHub di Supabase al merge, con la version del FILE.
--
-- COSA FA:
--   · `galleria_programmate_tick()`: il giro. Copia dei passi 2 e 3 di `storici_tick`
--     (20261025161719_storici_tick_solo_con_lavoro.sql): prima il filtro («c'è lavoro?»), poi, solo con lavoro,
--     la configurazione dal Vault e la chiamata a `/api/gallery/programmate/cron` (timeout 60 s = `maxDuration` della route).
--   · il job `galleria-programmate`, `* * * * *` (blocco `DO` di 20261109035209_anno_tick.sql).
--   · `salute_cron_esiti()` ridefinita (copia INTERA di quella di 20261025161719): cambia solo l'elenco dei job «a coda
--     vuota», che ora ha anche `galleria-programmate`, e il commento che lo spiega.
--
-- LE DUE CONDIZIONI DI LAVORO (il server si chiama se vale una delle due):
--   1. RIGHE SCADUTE DA RILASCIARE: la stessa condizione del verso del giro di `galleria_programmate_rilascia`
--      (20261210185317_galleria_programmata_schema.sql, SEZIONE 5), colonna per colonna: `programmata_per` scaduta,
--      non ferma (`trattenuta_il`), non nel cestino (`eliminato_il`), file ancora presente (`file_rimosso_il`).
--      Se il giro vedesse lavoro dove il rilascio non ne vede, chiamerebbe il server ogni minuto per sempre.
--   2. USCITE DA ANNUNCIARE: `pubblicata_il` nelle ultime 24 ore, `annuncio_il` ancora vuoto, non nel cestino.
--      È la stessa lettura di `annunciaUscite` (`src/lib/gallery/programmate.ts`), che usa `soloVive`
--      (`eliminato_il IS NULL` e `programmata_per IS NULL`): per il vincolo `galleria_media_v2_uscita_coerente_chk`
--      una riga con `pubblicata_il` ha già `programmata_per` vuota, quindi le due letture coincidono. Chi cambia l'una
--      cambia l'altra.
--   Le due condizioni sono scritte in modo che li possano usare gli indici parziali dello schema
--   (`galleria_media_v2_programmate_idx`: `programmata_per IS NOT NULL`;
--    `galleria_media_v2_uscite_da_annunciare_idx`: `pubblicata_il IS NOT NULL AND annuncio_il IS NULL`).
--
-- LOG. `app_log` riceve solo `operazione` ed `esito` (la chiave `job` e ogni chiave che contiene `media` verrebbero
-- oscurate dalla redazione) e lo sqlstate. Fingerprint: `galleria-programmate-cron-config-assente` e
-- `cron:galleria-programmate:chiamata-fallita`.
--
-- DB DELLA CI: nessuna guardia serve per la funzione (plpgsql: tabelle, `cron_config` e `cron_http_post` si risolvono
-- quando gira, e sulla CI non gira); il job si programma solo se c'è pg_cron.
--
-- COME SI VERIFICA, dopo il merge
--   Il job c'è, ogni minuto (atteso: una riga):
--     SELECT jobname, schedule FROM cron.job WHERE jobname = 'galleria-programmate';
--   Il filtro c'è (atteso: true):
--     SELECT p.prosrc ~ 'file_rimosso_il' AND p.prosrc ~ 'annuncio_il' FROM pg_proc p WHERE p.proname = 'galleria_programmate_tick';
--   A galleria ferma, qualche chiamata al giorno invece di ~1.440 (atteso: poche):
--     SELECT count(*) FROM public.cron_chiamate
--      WHERE job = 'galleria-programmate' AND inviata_il > now() - interval '24 hours';
--   La salute (atteso, a galleria ferma: vivo_il entro pochi minuti):
--     SELECT job, esito, vivo_il FROM public.salute_cron_esiti() WHERE job = 'galleria-programmate';
--   Nel repo: __tests__/lib/galleria-programmate-tick-sql.test.ts e, per la salute, __tests__/lib/salute-rpc-sql.test.ts
--   («dopo il giro della galleria programmata»), su PGlite.
--
-- ROLLBACK (solo dentro una PR di revert, come migrazione nuova)
--   `cron.unschedule` del job `galleria-programmate` e `DROP FUNCTION public.galleria_programmate_tick()`; la
--   `salute_cron_esiti()` torna a quella di 20261025161719_storici_tick_solo_con_lavoro.sql (elenco con la sola
--   `storici-stampe`). Senza il revert della salute, un job tolto non ha effetti: la RPC legge `cron.job`.
-- ════════════════════════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ═══ SEZIONE 1 · il giro ═══

CREATE OR REPLACE FUNCTION public.galleria_programmate_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
declare base text; segreto text; origine text;
begin
  -- 1. Il server solo se c'è lavoro: o un contenuto scaduto da far uscire (la condizione del rilascio, la prima
  --    sotto), o un contenuto uscito da annunciare nelle ultime 24 ore (la seconda). Vedi la testata.
  if not (
    exists (
      select 1 from public.galleria_media_v2 m
       where m.programmata_per is not null
         and m.programmata_per <= now()
         and m.trattenuta_il is null
         and m.eliminato_il is null
         and m.file_rimosso_il is null
    )
    or exists (
      select 1 from public.galleria_media_v2 u
       where u.pubblicata_il is not null
         and u.annuncio_il is null
         and u.pubblicata_il > now() - interval '24 hours'
         and u.eliminato_il is null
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
        values('error','cron','server','Configurazione cron galleria programmata mancante','galleria-programmate-cron-config-assente',
               jsonb_build_object('campi', jsonb_build_object(
                 'operazione','galleria-programmate','esito','configurazione-assente')))
        on conflict (fingerprint, giorno) do update set occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
      exception when others then raise warning 'galleria-programmate: configurazione cron mancante, log non scritto [%]', SQLSTATE;
      end;
      return;
    end if;
    perform public.cron_http_post('galleria-programmate', url:=origine||'/api/gallery/programmate/cron',headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',segreto),body:='{}'::jsonb,timeout_milliseconds:=60000);
  exception when others then
    begin
      insert into public.app_log(livello,evento,sorgente,messaggio,fingerprint,contesto)
      values('error','cron','server','galleria-programmate: chiamata del giro non riuscita',
             'cron:galleria-programmate:chiamata-fallita',
             jsonb_build_object('campi', jsonb_build_object(
               'operazione','galleria-programmate','esito','chiamata-fallita','sqlstate',SQLSTATE)))
      on conflict (fingerprint, giorno) do update set occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
    exception when others then raise warning 'galleria-programmate: chiamata fallita, log non scritto [%]', SQLSTATE;
    end;
  end;
end $$;

REVOKE ALL ON FUNCTION public.galleria_programmate_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.galleria_programmate_tick() TO service_role;

-- ═══ SEZIONE 2 · il job ═══

-- `pg_cron` c'è se c'è la funzione che si chiama; sul DB della CI no, e lì il job non serve.
-- Con `pg_cron` presente, un job non programmato è un guasto: una riga `error`, solo codici, e la migrazione prosegue.
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE NOTICE 'galleria-programmate: pg_cron assente, job non programmato';
    RETURN;
  END IF;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('galleria-programmate');
  PERFORM cron.schedule('galleria-programmate', '* * * * *', $cron$ SELECT public.galleria_programmate_tick(); $cron$);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'galleria-programmate: job non programmato [%]', SQLSTATE;
  BEGIN
    INSERT INTO public.app_log (livello, evento, sorgente, messaggio, fingerprint, contesto)
    VALUES ('error', 'migrazione', 'server', 'galleria-programmate: job non programmato', 'migrazione:galleria-programmate-non-programmato',
            jsonb_build_object('campi', jsonb_build_object(
              'operazione', 'galleria-programmate', 'esito', 'non-programmato', 'sqlstate', SQLSTATE)))
    ON CONFLICT (fingerprint, giorno) DO UPDATE
      SET occorrenze = public.app_log.occorrenze + 1, visto_l_ultima = now(), contesto = excluded.contesto;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'galleria-programmate: job non programmato e non registrato [%]', SQLSTATE;
  END;
END $$;

-- ═══ SEZIONE 3 · la salute ═══

-- `galleria-programmate` è un job «a coda vuota»: chiama il server solo con lavoro, quindi a galleria ferma l'ultima
-- chiamata chiusa invecchia per ore mentre il giro SQL riesce ogni minuto. Qui `salute_cron_esiti()` è la copia INTERA
-- di quella di 20261025161719_storici_tick_solo_con_lavoro.sql (stessa firma, SECURITY DEFINER, STABLE, search_path vuoto,
-- stessi permessi): cambia solo l'elenco `ARRAY[...]` dei job dichiarati, che ora ha anche `galleria-programmate`.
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
         -- /api/admin/storici/cron solo se storici_generazioni ha una riga da prendere, e
         -- `galleria-programmate` (galleria_programmate_tick, questo file), che dal 10/12/2026 chiama
         -- /api/gallery/programmate/cron solo se c'è un contenuto scaduto da far uscire o uno uscito da
         -- annunciare. Un job entra nell'elenco solo se la sua funzione ha davvero il filtro.
         GREATEST(u.ultimo_ok_il,
                  CASE WHEN u.http AND u.ultima_chiamata_esito = 'timeout' THEN u.ultima_chiamata_il END,
                  CASE WHEN u.http AND u.ultima_chiamata_il IS NULL
                            AND u.ultima_esecuzione_stato = 'succeeded'
                            AND (a.aperta_dal IS NULL OR a.aperta_dal > now() - interval '30 minutes')
                       THEN u.ultima_esecuzione_il END,
                  CASE WHEN u.job = ANY (ARRAY['storici-stampe','galleria-programmate']::text[])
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
  'Sola lettura per /api/health (controllo cron-esiti): un job attivo di cron.job per riga, con cadenza, esito dell''ultimo giro, istante dell''ultimo giro e ultimo istante da vivo, da cron_ultimo_esito e dalle chiamate aperte di cron_chiamate (sessione 6). Solo service_role. Sessione 7 della seconda serie di robustezza; la sessione 8 aggiunge l''elenco dei job «a coda vuota» (storici-stampe), e la galleria programmata vi aggiunge galleria-programmate.';

REVOKE ALL ON FUNCTION public.salute_cron_esiti() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salute_cron_esiti() TO service_role;

NOTIFY pgrst, 'reload schema';
