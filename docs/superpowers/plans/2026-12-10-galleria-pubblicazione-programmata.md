# Galleria — pubblicazione programmata · Piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** insegnanti e segreteria caricano foto e video scegliendo giorno e ora; fino ad allora le famiglie non vedono niente e non ricevono avvisi; all'ora scelta un giro ogni minuto li fa uscire e avvisa.

**Architecture:** una colonna `programmata_per` su `galleria_media_v2` rende la riga nascosta; la toglie solo la funzione SQL `galleria_programmate_rilascia`, che ricontrolla la liberatoria. Le famiglie sono escluse in SQL (`media_visibili_genitore`, dietro la policy RLS) e, per le letture col service-role, dagli aiutanti di `src/lib/gallery/cestino.ts`. Un job pg_cron chiama una route solo quando c'è lavoro.

**Tech Stack:** Next.js App Router, Supabase (Postgres, PostgREST, pg_cron + pg_net), zod, Vitest + PGlite, Dexie (coda offline), next-intl.

**Spec:** `docs/superpowers/specs/2026-12-10-galleria-pubblicazione-programmata-design.md`

## Global Constraints

- Copia di lavoro: `/Users/lerri/Developer/kidville-web-galleria-programmata`, **HEAD staccata** (la sincronia fra i due Mac salva e invia da sola le copie che stanno su un ramo). Si committa sulla HEAD staccata; **niente `git checkout`, `git switch`, `git push`, `git stash`, `git reset`**: il ramo lo crea e lo pubblica chi coordina.
- `node_modules` è un collegamento al checkout principale: **mai `npm install` / `npm ci`**. `npm run e2e` e `npx playwright test` sono vietati in locale.
- Lingua: codice, commenti, test, messaggi di commit in italiano. Mai nomi, email, codici fiscali veri: il repository è pubblico.
- Migrazioni: nome `YYYYMMDDHHMMSS_snake.sql` con `date -u +%Y%m%d%H%M%S` del momento (mai nel futuro, mai un orario tondo). **Non si applicano**: le applica l'integrazione al merge. Mai l'uuid di una sede dentro una migrazione.
- Il DB della CI **non ha** le colonne nuove: ogni lettura o scrittura che le nomina deve degradare su `42703` / `PGRST204` / `PGRST202` / `42883`. «Subito» funziona come oggi; «Programma» risponde 503; **mai** un'uscita immediata al posto di una programmata.
- Logging: mai `console.*`; `withRoute` su ogni export HTTP; `logEvento` / `logErrore` da `@/lib/logging/logger`. Nei log l'uuid del media va sotto la chiave **`entita_id`** (una chiave che contiene `media` esce redatta) e il nome del job sotto **`operazione`** (la chiave `job` esce redatta). Mai nomi di bambini.
- Ogni `from('galleria_media_v2')` di `src/` nomina un aiutante di `cestino.ts` (lock `cestino-galleria-ogni-lettura-dichiara`).
- Limite: **60 giorni**. Raccolta dell'avviso all'uscita: **2 minuti**. Giro: **ogni minuto**, `maxDuration = 60`, `timeout_milliseconds := 60000`.
- Una funzione SQL ridefinita si **copia dall'ultima definizione** (file indicato nel compito; il 10/12/2026 coincidono byte per byte con la produzione) e si cambia solo ciò che il compito dice.
- Gate di ogni compito: i test del compito verdi, poi `npx tsc --noEmit` e `npx eslint <file toccati> --max-warnings 0`. Il test `__tests__/architecture/offline-html-nativo.test.ts` è rosso in ogni copia di lavoro nuova (file nativi non sincronizzati): non è del compito e non si tocca.
- Commit a fine compito, messaggio in italiano, con la riga finale `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. **Telefono senza rete all'ora scelta**: la foto arriva al server dopo l'orario. Deve nascere nascosta e uscire al giro successivo con l'avviso; mai un rifiuto, mai nascosta per sempre. → Compiti 1 e 5.
2. **Liberatoria tolta a un bambino fra caricamento e uscita, su 1 foto di 12**: esce il resto, quella resta ferma, l'autore riceve un solo avviso senza nomi. → Compiti 1 e 8.
3. **Due rilasci insieme** (giro e «Pubblica subito», o due giri sovrapposti): una sola uscita, un solo avviso per famiglia. → Compiti 1, 8, 9.
4. **Programmata finita nel cestino mentre scade**: non esce; ripristinata resta ferma finché qualcuno non decide. → Compiti 1 e 9.
5. **Versioni spaiate** (pagina vecchia su server nuovo, pagina nuova su server vecchio dopo un rollback): la prima pubblica subito come sempre; la seconda non deve dire «programmata» se il server ha pubblicato. → Compito 6.
6. **Famiglia che prova la porta di servizio** (`?stato=programmate`, query diretta col proprio token, segnalazione su un uuid): 400/403/zero righe. → Compiti 2 e 4.
7. **Ora che non esiste o esiste due volte** (29/03 02:30, 25/10 02:30): vale la regola di `istanteDaLocale`, e l'ora mostrata è quella che uscirà. → Compito 5.

## File Structure

| File | Responsabilità |
|---|---|
| `supabase/migrations/<ts>_galleria_programmata_schema.sql` (nuovo) | colonne, vincoli, indici, esenzioni dell'anno, RPC di scrittura, porta d'uscita, funzioni di visibilità e di avviso |
| `supabase/migrations/<ts>_galleria_programmata_cron.sql` (nuovo) | `galleria_programmate_tick`, job, `salute_cron_esiti` |
| `src/lib/gallery/cestino.ts` | i versi di lettura: `soloVive` (viva e uscita), `viveAncheProgrammate`, `soloProgrammate`, degrado a scalini |
| `src/lib/gallery/orario-programmato.ts` (nuovo, puro) | limite dei 60 giorni, conversioni, orario proposto: usato da client e server |
| `src/lib/gallery/programmate.ts` (nuovo, server) | rilascio, annuncio alle famiglie, avviso all'autore, giro |
| `src/lib/gallery/titolo-su-media.ts` (nuovo, server) | «chi può eliminare questo media», estratto dal DELETE e riusato dalle azioni |
| `src/app/api/gallery/programmate/route.ts` (nuovo) | `PATCH`: cambia orario, pubblica subito |
| `src/app/api/gallery/programmate/cron/route.ts` (nuovo) | `POST`: il giro |
| `src/components/features/gallery/QuandoPubblicare.tsx` (nuovo) | scelta «Subito / Programma» con giorno e ora |
| `src/components/features/gallery/ProgrammateSection.tsx` (nuovo) | elenco per orario, gruppo «Ferme», azioni |

---

### Task 1: Database — colonne, scrittura programmata, porta d'uscita

**Files:**
- Create: `supabase/migrations/<ts>_galleria_programmata_schema.sql`
- Test: `__tests__/db/galleria-programmata-scrittura.test.ts`

**Interfaces — Produces:**
- Colonne di `galleria_media_v2`: `programmata_per timestamptz`, `pubblicata_il timestamptz`, `annuncio_il timestamptz`, `trattenuta_il timestamptz`, `trattenuta_motivo text`. Colonna `video_intents.programmata_per timestamptz`.
- `public.gallery_publish_photo_programmata(p_owner_id uuid, p_scuola_id uuid, p_upload_id uuid, p_payload jsonb) RETURNS jsonb` — stessa forma di risposta di `gallery_publish_photo`.
- `public.video_galleria_intent_apri_programmata(<i 14 parametri di video_galleria_intent_apri, stessi nomi e tipi>, p_programmata_per timestamptz) RETURNS jsonb`.
- `public.galleria_programmate_rilascia(p_media_id uuid, p_subito boolean, p_limite integer) RETURNS TABLE (media_id uuid, sede_id uuid, autore_id uuid, esito text)` con `esito` in `'uscita' | 'trattenuta'`.

Il file si apre con un'intestazione che dice cosa fa, che è idempotente e come si verifica dopo il merge, poi `SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s';` (modello: `20261109035209_anno_tick.sql:1-29`). Le sezioni sono separate da righe `-- ═══ SEZIONE n · titolo ═══`: i test le usano per applicare un pezzo alla volta.

- [ ] **Step 1: test che fallisce** — `__tests__/db/galleria-programmata-scrittura.test.ts`, PGlite, sul modello di `__tests__/lib/storici-tick-solo-con-lavoro-sql.test.ts` (schema minimo scritto a mano, ruoli `anon`/`authenticated`/`service_role`) e con `migrazione()` / `funzione()` di `__tests__/lib/sql-da-migrazioni.ts`. Tabelle minime: `galleria_media_v2` (le colonne di produzione: `id, uploaded_by, scuola_id, upload_id, upload_payload_hash, file_url, file_type, caption, tag_students uuid[], is_broadcast, target_classes text[], target_section_ids uuid[], giorno_competenza date, politica_operazione jsonb, eliminato_il, eliminato_da, file_rimosso_il, created_at`), `gallery_photo_uploads`, `alunni (id, scuola_id, consenso_privacy boolean)`, `video_intents (id, programmata_per …)`, `app_log`. `gallery_publish_photo` vera, da `20260925180000_gallery_pubblicazione_idempotente.sql`. Casi, uno per `it`:
  1. la SEZIONE 1 applicata due volte non dà errore; le cinque colonne esistono e sono NULL sulle righe già presenti;
  2. i vincoli rifiutano (`23514`): `trattenuta_il` senza `programmata_per`; `trattenuta_motivo = 'altro'`; `trattenuta_il` senza motivo; `pubblicata_il` insieme a `programmata_per`; `annuncio_il` senza `pubblicata_il`;
  3. `gallery_publish_photo_programmata` crea la riga con `programmata_per` uguale all'istante del payload e la restituisce in `media`; senza `p_upload_id` o senza `programmata_per` nel payload solleva `22023`;
  4. replay con lo stesso payload: `created = false` e la riga non cambia; replay **dopo il rilascio**: `created = false`, `programmata_per` resta NULL (non si ri-nasconde);
  5. replay con un orario diverso: `{ ok: false, code: 'UPLOAD_CONFLICT' }`;
  6. `galleria_programmate_rilascia(NULL, false, 200)`: esce solo ciò che è scaduto (`programmata_per <= now()`), con `programmata_per` NULL e `pubblicata_il` valorizzata; non tocca una riga futura, una riga nel cestino, una riga già ferma;
  7. liberatoria: 1 taggato senza consenso → esce; 2 taggati di cui uno con `consenso_privacy` false o NULL → `trattenuta`, `trattenuta_motivo = 'liberatoria'`, `programmata_per` invariata; 2 taggati di cui uno di **un'altra sede** → `trattenuta`; lo stesso id ripetuto due volte conta come un bambino solo → esce;
  8. `galleria_programmate_rilascia(<id>, true, 1)`: fa uscire una riga futura e una riga ferma a cui nel frattempo è tornata la liberatoria; su una riga nel cestino o già uscita restituisce zero righe; con `p_subito = false` e `p_media_id` non NULL solleva `22023`;
  9. `p_limite = 1` con due righe scadute: ne esce una, la più vecchia per `programmata_per`;
  10. una riga che fa fallire l'UPDATE (trigger di prova che solleva su un id) non ferma le altre e scrive una riga `error` in `app_log` con fingerprint `galleria-programmate:rilascio-fallito`;
  11. `video_galleria_intent_apri_programmata` (con una `video_galleria_intent_apri` finta che restituisce `{ok:true, ripetuta:false, intent:{id}}`): scrive `video_intents.programmata_per`; ripetuta con orario diverso → `{ ok:false, code:'IDEMPOTENCY_CONFLICT' }`;
  12. trigger: un INSERT in `galleria_media_v2` con `file_type='video'` e `upload_id` di un intento programmato nasce con quella `programmata_per`; una foto, o un video senza intento programmato, nasce con NULL;
  13. permessi: `has_function_privilege('authenticated', …, 'EXECUTE')` è falso per le tre funzioni, vero per `service_role`;
  14. esenzioni dell'anno: applicata prima la `anno_colonne_esenti` di `20261112181554_anno_passaggio_da_fare.sql` e raccolto il risultato per **ogni** tabella nominata nei suoi `WHEN`, poi applicata quella nuova: per `galleria_media_v2` l'elenco è quello vecchio più le cinque colonne; per **tutte le altre** tabelle il risultato è identico a prima (protegge da un errore di copia).
- [ ] **Step 2:** `npx vitest run __tests__/db/galleria-programmata-scrittura.test.ts` → rosso perché il file di migrazione non esiste.
- [ ] **Step 3: scrivere la migrazione.**
  - **SEZIONE 1 · colonne, vincoli, indici** — `ADD COLUMN IF NOT EXISTS`; vincoli creati dentro un `DO` che controlla `pg_constraint` (idempotenza): `galleria_media_v2_trattenuta_motivo_chk` (`IN ('liberatoria','ripristino')`), `galleria_media_v2_trattenuta_coerente_chk` (`(trattenuta_il IS NULL) = (trattenuta_motivo IS NULL) AND (trattenuta_il IS NULL OR programmata_per IS NOT NULL)`), `galleria_media_v2_uscita_coerente_chk` (`(pubblicata_il IS NULL OR programmata_per IS NULL) AND (annuncio_il IS NULL OR pubblicata_il IS NOT NULL)`). Indici: `galleria_media_v2_programmate_idx (programmata_per) WHERE programmata_per IS NOT NULL`; `galleria_media_v2_uscite_da_annunciare_idx (pubblicata_il) WHERE pubblicata_il IS NOT NULL AND annuncio_il IS NULL`.
  - **SEZIONE 2 · esenzioni dell'anno** — `anno_colonne_esenti` copiata da `20261112181554_anno_passaggio_da_fare.sql`; cambia solo la riga della galleria: `ARRAY['target_classes','target_section_ids','programmata_per','pubblicata_il','annuncio_il','trattenuta_il','trattenuta_motivo']`. (Il rilascio di un contenuto caricato in un anno poi chiuso tocca solo queste colonne.)
  - **SEZIONE 3 · foto** — `gallery_publish_photo_programmata`, `SECURITY INVOKER`, `SET search_path TO 'public','pg_temp'`, sul modello di `gallery_publish_photo_storico` (`20261015183000_storici_stampe_rettifiche.sql:394-415`): chiama `gallery_publish_photo` con il payload **intero** (l'orario entra nell'impronta), poi, solo se `created`, scrive `programmata_per = (p_payload->>'programmata_per')::timestamptz` e restituisce la riga aggiornata senza `upload_payload_hash`.
  - **SEZIONE 4 · video** — `video_galleria_intent_apri_programmata` sul modello di `video_galleria_intent_apri_storico` (stesso file, righe 364-392); funzione trigger `galleria_programmata_video_nasce_nascosta()` `SECURITY DEFINER` e trigger omonimo `BEFORE INSERT ON public.galleria_media_v2` (`DROP TRIGGER IF EXISTS` prima): se `file_type='video'`, `upload_id` non NULL e `new.programmata_per` NULL, copia `programmata_per` da `video_intents`.
  - **SEZIONE 5 · porta d'uscita** — `galleria_programmate_rilascia`, `SECURITY DEFINER`, `SET search_path TO 'public','pg_temp'`. Cursore sulle righe candidate (`FOR UPDATE SKIP LOCKED` nel verso del giro, `FOR UPDATE` con `p_media_id`); tetto `least(greatest(coalesce(p_limite,200),1),500)`. Regola della liberatoria (la stessa di `studentiSenzaConsenso`, `src/lib/gallery/privacy.ts:47-55`): con **due o più id distinti** in `tag_students` la riga è ferma se almeno un id non ha in `alunni` una riga con `scuola_id` del media e `consenso_privacy IS TRUE`. Ogni riga in un blocco `BEGIN … EXCEPTION WHEN OTHERS` che scrive in `app_log` come fa `storici_tick` (`20261025161719_storici_tick_solo_con_lavoro.sql:76-86`) e prosegue.
  - `REVOKE ALL … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role` su ogni funzione.
- [ ] **Step 4:** il test del passo 2 → verde. `npx vitest run __tests__/architecture/migrazioni-complete.test.ts __tests__/architecture/migrazioni-senza-sede-cablata.test.ts __tests__/architecture/migrazioni-distruttive-approvate.test.ts __tests__/architecture/anno-scrittura-coverage.test.ts __tests__/db/anno-esenzioni.test.ts` → verdi.
- [ ] **Step 5:** commit `feat(galleria): colonne e funzioni della pubblicazione programmata`.

### Task 2: Database — chi vede e chi viene avvisato

**Files:**
- Modify: `supabase/migrations/<ts>_galleria_programmata_schema.sql` (in coda)
- Test: `__tests__/db/galleria-programmata-visibilita.test.ts`, `__tests__/lib/galleria-programmata-avvisi-sql.test.ts`

**Interfaces — Consumes:** le colonne del Task 1. **Produces:** stesse firme di oggi per le quattro funzioni ridefinite.

- [ ] **Step 1: test che fallisce (visibilità)** — banco di `__tests__/db/anno-galleria-pagina-genitore.test.ts` (`creaDbAnnoPr2`, `SCHEMA_GALLERIA_GENITORE`, `SCHEMA_LEGAMI_GENITORE`): si applicano le due funzioni di oggi, poi la SEZIONE 1 e le due funzioni nuove. Casi:
  1. una foto con il figlio taggato e `programmata_per` futura **non** è in `media_visibili_genitore(genitore)`; dopo `programmata_per = NULL, pubblicata_il = now()` c'è;
  2. un broadcast di sede caricato il giorno prima dell'ingresso del bambino e uscito il giorno dopo l'ingresso (`pubblicata_il`) è visibile a quel bambino; lo stesso broadcast **senza** `pubblicata_il` non lo è (controllo negativo: il giorno conta);
  3. `galleria_pagina_genitore`: una foto caricata ieri e uscita adesso sta **prima** di una foto caricata un'ora fa; col filtro `p_dal`/`p_al` di oggi c'è, col filtro di ieri no;
  4. controllo negativo: con le due funzioni di oggi (senza ridefinirle) il caso 1 fallirebbe — la riga programmata è visibile.
- [ ] **Step 2: test che fallisce (avvisi)** — banco di `__tests__/lib/storici-galleria-notifiche-sql.test.ts`. Casi:
  5. `notifiche_galleria_accoda` su un media con `programmata_per` non NULL restituisce `0` e non scrive righe in `notifiche`; sullo stesso media dopo il rilascio accoda come oggi;
  6. il trigger di ritiro, su un media con `giorno_competenza` NULL, caricato tre giorni fa e uscito oggi, messo nel cestino **oggi**: non chiama il ritiro (per lui il giorno è oggi); messo nel cestino domani: chiama `notifiche_galleria_ritira` con il giorno dell'uscita.
- [ ] **Step 3:** `npx vitest run` sui due file → rossi.
- [ ] **Step 4: scrivere le sezioni.**
  - **SEZIONE 6 · visibilità** — `media_visibili_genitore` copiata da `20261108170148_anno_visibilita_genitore_funzioni.sql:194-307`; nel CTE `foto`: aggiungere `AND m.programmata_per IS NULL` e sostituire le **due** `public.giorno_roma(m.created_at)` con `public.giorno_roma(coalesce(m.pubblicata_il, m.created_at))`. `galleria_pagina_genitore` copiata da `20261108221856_anno_galleria_pagina_genitore.sql:21-57`; `g.created_at` diventa `coalesce(g.pubblicata_il, g.created_at)` nel `SELECT DISTINCT`, nei due filtri e nell'ordine (conviene chiamarla `quando`). Permessi ripetuti identici.
  - **SEZIONE 7 · avvisi** — `notifiche_galleria_accoda` copiata da `20261019223123_battiti_app_log_che_contano.sql:43-106`: dopo la lettura `FOR SHARE` della riga, dove oggi torna `0` per `eliminato_il`, torna `0` anche se `programmata_per IS NOT NULL`. `storici_galleria_ritira_alla_modifica` copiata da `20261015183000_storici_stampe_rettifiche.sql:343-357`: l'ultimo termine del `coalesce` diventa `(coalesce(old.pubblicata_il, old.created_at) at time zone 'Europe/Rome')::date`. Permessi identici. Il trigger esiste già e non si ricrea.
- [ ] **Step 5:** i due file → verdi; con loro `__tests__/db/anno-galleria-pagina-genitore.test.ts __tests__/db/anno-visibilita-policy.test.ts __tests__/lib/storici-galleria-notifiche-sql.test.ts __tests__/architecture/visibilita-genitore-coverage.test.ts` → verdi.
- [ ] **Step 6:** commit `feat(galleria): le famiglie non vedono e non sono avvisate prima dell'uscita`.

### Task 3: Aiutanti di lettura — «viva» vuol dire anche «uscita»

**Files:**
- Modify: `src/lib/gallery/cestino.ts`, `__tests__/architecture/cestino-galleria-ogni-lettura-dichiara.test.ts`
- Modify (cambio di verso, comportamento di oggi conservato): `src/app/api/tasks/route.ts:444`, `src/app/api/educator-sections/route.ts:181`, `src/app/api/gallery/route.ts:1152` (`alunniTaggatiNeiMieiMediaVivi`) e `:1425` (scrittura del cestino), `src/lib/gallery/pubblicazione-video-automatica.ts:551-560` (`leggiMediaPubblicato`)
- Modify (degrado): `src/lib/gallery/pagina-famiglia.ts:49`, `src/lib/storici/adattatori/servizi-comunicazioni.ts:117`
- Test: `__tests__/lib/gallery-cestino-programmate.test.ts`

Prima di toccare: `grep -rnE "soloVive\(|leggiVive\(" src` e classificare **ogni** riga. Il 10/12/2026 sono: `tasks/route.ts:444`, `gallery/route.ts:553` (resta al Task 4), `:1152`, `:1425`, `segnalazioni/route.ts:404` (eredita il filtro: giusto così), `educator-sections/route.ts:181`, `servizi-comunicazioni.ts:117`, `pubblicazione-video-automatica.ts:560`, `pagina-famiglia.ts:49`. Le letture con `ancheNelCestino` / `soloNelCestino` (oblio, retention, ripristino, libera-spazio) non si toccano: devono vedere tutto.

**Interfaces — Produces** (in `cestino.ts`):
```ts
export function soloVive<Q extends Filtrabile<Q>>(q: Q): Q                         // eliminato_il IS NULL AND programmata_per IS NULL
export function viveAncheProgrammate<Q extends Filtrabile<Q>>(q: Q, motivo: string): Q  // eliminato_il IS NULL (il senso di soloVive fino a oggi)
export function soloProgrammate<Q extends Filtrabile<Q>>(q: Q): Q                  // eliminato_il IS NULL AND programmata_per IS NOT NULL
export async function leggiVive<T extends EsitoLettura>(costruisci: (vive: FiltroVive) => PromiseLike<T>, operazione: string): Promise<T>
export async function leggiViveAncheProgrammate<T extends EsitoLettura>(costruisci: (vive: FiltroVive) => PromiseLike<T>, operazione: string, motivo: string): Promise<T>
```
`leggiVive` degrada a **tre scalini**: (1) viva e uscita; su colonna assente (2) solo viva, con `logEvento('galleria','warn',{operazione, esito:'degrado-programmate-colonna-assente', error_code})`; su colonna assente ancora (3) senza filtro, con il `warn` `degrado-cestino-colonna-assente` di oggi. `leggiViveAncheProgrammate` ha i due scalini di oggi.

- [ ] **Step 1: test che fallisce** — con un builder finto che registra le chiamate e una coda di esiti:
  - `soloVive` chiama `is('eliminato_il', null)` e `is('programmata_per', null)`; `viveAncheProgrammate` solo la prima; `soloProgrammate` `is('eliminato_il', null)` e `not('programmata_per','is',null)`;
  - `leggiVive` con esiti `[42703, ok]`: due costruzioni, la seconda col solo filtro del cestino, un `warn` `degrado-programmate-colonna-assente`; con `[42703, 42703, ok]`: tre costruzioni, la terza senza filtri, due `warn`; con `[errore 500]`: una costruzione, l'errore torna intatto;
  - `leggiViveAncheProgrammate` con `[42703, ok]`: la seconda senza filtri.
- [ ] **Step 2:** rosso. **Step 3:** implementare; aggiornare il commento di testa di `cestino.ts` (i versi ora sono cinque, e perché).
- [ ] **Step 4: i punti che cambiano verso.** `tasks`, `educator-sections` e `alunniTaggatiNeiMieiMediaVivi` deducono le classi di una docente dai suoi media: passano a `leggiViveAncheProgrammate` / `viveAncheProgrammate` con motivo scritto (una docente che ha solo contenuti programmati resta della sua classe). La scrittura del cestino (`route.ts:1425`) passa a `viveAncheProgrammate` (una programmata si deve poter eliminare). `leggiMediaPubblicato` passa a `leggiViveAncheProgrammate` (il recupero di un video programmato deve ritrovare la sua riga). `pagina-famiglia.ts:49` passa da `soloVive(...)` a `leggiVive(...)`, senza cambiare l'ordine ricostruito dalla RPC. `servizi-comunicazioni.ts:117` (esportazione storica per alunno) tiene `soloVive` — un contenuto non ancora uscito non è stato comunicato a nessuno — ma su colonna `programmata_per` assente ripete la lettura col solo filtro del cestino e un `warn` (senza colonna non può esistere niente di programmato); ogni altro errore resta quello di oggi. Ognuno di questi cambi ha il suo caso di test nel file che già copre quel punto (`grep -rl` sul nome del file toccato).
- [ ] **Step 5: il lock.** In `cestino-galleria-ogni-lettura-dichiara.test.ts`: `MARCATORI` impara `viveAncheProgrammate`, `soloProgrammate`, `leggiViveAncheProgrammate`; `viveAncheProgrammate` ha lo stesso obbligo di motivo lungo di `ancheNelCestino`; `leggiViveAncheProgrammate` lo stesso controllo sul parametro del thunk di `leggiVive`. I conteggi per file si aggiornano al numero vero, mai al ribasso senza che la lettura sia stata davvero riclassificata, e ogni cambio ha il suo commento.
- [ ] **Step 6:** `npx vitest run __tests__/lib/gallery-cestino-programmate.test.ts __tests__/architecture/cestino-galleria-ogni-lettura-dichiara.test.ts __tests__/architecture/isolamento-sede-coverage.test.ts __tests__/api/gallery-cestino.test.ts __tests__/lib/gallery-pubblicazione-video-automatica.test.ts` e ogni test che nomina i file toccati (`grep -rl` sui nomi) → verdi.
- [ ] **Step 7:** commit `feat(galleria): gli aiutanti di lettura escludono i contenuti programmati`.

### Task 4: Lettura — elenco «Programmate», degrado, proiezione per la famiglia

**Files:**
- Modify: `src/app/api/gallery/route.ts` (schema GET `:55-150`, `buildMedia` `:533-611`, degradi `:613-713`), `src/app/api/gallery/proiezione.ts`
- Test: `__tests__/api/gallery-programmate-lettura.test.ts` (modello: `__tests__/api/gallery-cestino.test.ts`)

**Interfaces — Produces:** `GET /api/gallery?…&stato=programmate` → `{ media, total, limit, offset }`, righe complete delle colonne nuove, ordinate per `programmata_per` crescente e poi `created_at`. `proiettaPerGenitore`: toglie anche `programmata_per`, `pubblicata_il`, `annuncio_il`, `trattenuta_il`, `trattenuta_motivo` e dà `created_at = pubblicata_il ?? created_at`.

- [ ] **Step 1: test che fallisce.**
  1. `stato=programmate` con `scope=sede&scuolaId=` → 200, il filtro applicato è quello di `soloProgrammate`, `date` ignorata, ordine per `programmata_per`;
  2. `stato=programmate&classe=X` da docente → 200 con lo stesso perimetro di classe della galleria;
  3. `stato=programmate&studentId=…` → 400; `stato=programmate` senza `classe` né `scope=sede` → 400; un genitore (gate per legame) non arriva mai al database;
  4. vista «vive» (sede, classe, famiglia di riserva): la query porta `programmata_per IS NULL`;
  5. degrado: prima risposta `42703` → la seconda lettura tiene **sede e cestino** e toglie solo il filtro nuovo (`warn` `degrado-programmate-colonna-assente`); solo se fallisce ancora si prosegue con i degradi di oggi. In nessun ramo si perde il filtro di sede prima di quello nuovo;
  6. `stato=programmate` su DB senza colonna → `{ media: [], total: 0 }` e un `warn`;
  7. proiezione: al genitore non arriva nessuna delle cinque colonne e `created_at` è `pubblicata_il` quando c'è; allo staff arrivano tutte, `created_at` invariato.
- [ ] **Step 2:** rosso. **Step 3:** implementare. `stato` diventa `z.enum(['vive','cestino','programmate'])`; la regola va nel `superRefine` accanto a quella del cestino. `buildMedia` prende un livello di filtro (`'pieno' | 'senza-programmate' | 'senza-cestino'`) al posto del booleano `conCestino`, e la tabella resta nominata una volta per ramo con il suo aiutante (lo pretende il lock).
- [ ] **Step 4:** il test nuovo più `__tests__/api/gallery-cestino.test.ts __tests__/api/gallery-sede-segreteria.test.ts __tests__/api/gallery-minimizzazione-genitore.test.ts __tests__/architecture/cestino-galleria-ogni-lettura-dichiara.test.ts __tests__/architecture/isolamento-sede-coverage.test.ts __tests__/api/zod-coverage.test.ts` → verdi.
- [ ] **Step 5:** commit `feat(galleria): elenco dei contenuti programmati e data di uscita per le famiglie`.

### Task 5: Foto — «Programma» al caricamento

**Files:**
- Create: `src/lib/gallery/orario-programmato.ts`
- Modify: `src/app/api/gallery/route.ts` (schema POST `:152-221`, handler `:849-1084`), `src/lib/gallery/pubblicazione-foto.ts`, `src/lib/ui/esito-fetch.ts` e `messages/{it,en}/shared.json` (codici nuovi, dove sta `CARICAMENTO_IN_CONFLITTO`)
- Test: `__tests__/lib/gallery-orario-programmato.test.ts`, `__tests__/api/gallery-programmata-foto.test.ts` (modello: `__tests__/api/gallery-foto-idempotente.test.ts`)

**Interfaces — Produces** (`orario-programmato.ts`, puro: niente import di server):
```ts
export const GIORNI_MASSIMI_PROGRAMMAZIONE = 60
export type RifiutoOrario = 'FORMATO' | 'TROPPO_LONTANO' | 'NEL_PASSATO'
export function istanteProgrammato(cifreRoma: string, opzioni: { ammettiPassato: boolean; adesso?: Date }):
  { ok: true; istante: string } | { ok: false; motivo: RifiutoOrario }      // istante = ISO UTC da istanteDaLocale
export function cifreRomaDaIstante(iso: string): string                      // 'YYYY-MM-DDTHH:MM' di Roma, '' se non valido
export function orarioProposto(adesso?: Date): string                        // ISO: oggi alle 16:00 di Roma se a Roma è prima delle 15:00, altrimenti domani alle 16:00
```
Corpo della POST: campo nuovo `programmata_per` (`zDataOraLocale`, cifre di Roma). Risposta 201: la riga, con `programmata_per` valorizzata. Codici: `PROGRAMMAZIONE_ORARIO_NON_VALIDO` (400), `PROGRAMMAZIONE_CON_COMPETENZA` (400), `CARICAMENTO_NON_DISPONIBILE` (503, già esistente).

- [ ] **Step 1: test che fallisce (libreria).** `istanteProgrammato('2026-12-18T16:00', { ammettiPassato:false, adesso: new Date('2026-12-10T10:00:00Z') })` → `ok`, `istante === '2026-12-18T15:00:00.000Z'`; `'2026-12-18 16:00'` → `FORMATO`; 61 giorni avanti → `TROPPO_LONTANO`; 60 giorni esatti → `ok`; un minuto fa con `ammettiPassato:false` → `NEL_PASSATO`, con `true` → `ok`; `'2026-03-29T02:30'` → `ok` con l'istante di `istanteDaLocale`; `cifreRomaDaIstante(istante)` rende le cifre di partenza per un orario normale e `'2026-03-29T03:30'` per quello che non esiste; `orarioProposto(new Date('2026-12-10T09:00:00Z'))` → `'2026-12-10T15:00:00.000Z'`; alle `15:30Z` → `'2026-12-11T15:00:00.000Z'`.
- [ ] **Step 2: test che fallisce (route).**
  1. `programmata_per` valida + `upload_id` → 201; la RPC chiamata è `gallery_publish_photo_programmata`; il payload porta `programmata_per` come ISO; `notificaGenitoriGalleria` **non** è chiamata; log `esito: 'programmata'` con `sede_id`, `nTag`, senza chiavi che contengono `media`;
  2. `programmata_per` di ieri → 201 (mai un rifiuto);
  3. oltre 60 giorni → 400 `PROGRAMMAZIONE_ORARIO_NON_VALIDO`, nessuna RPC;
  4. con `giorno_competenza` → 400 `PROGRAMMAZIONE_CON_COMPETENZA`; senza `upload_id` → 400; con `video_intent_id` → 409 del flusso vecchio, come oggi;
  5. RPC assente (`PGRST202`) o colonna assente (`42703`) → 503 `CARICAMENTO_NON_DISPONIBILE` con `Retry-After`, e **nessuna** chiamata alle RPC non programmate;
  6. i cancelli (broadcast, sede, Privacy Lock 422) rispondono prima, identici a una foto «Subito»;
  7. replay (`created:false`) → 200 con `replayed: true`, nessuna notifica;
  8. senza `programmata_per` tutto come oggi (la RPC scelta e la notifica non cambiano).
- [ ] **Step 3:** rossi. **Step 4:** implementare. In `pubblicaFotoIdempotente` la scelta della RPC diventa: `programmata_per` → `_programmata`; altrimenti `giorno_competenza` → `_storico`; altrimenti la base. Il payload porta `programmata_per` solo nel primo caso.
- [ ] **Step 5:** i due test più `__tests__/api/gallery-foto-idempotente.test.ts __tests__/api/zod-coverage.test.ts __tests__/architecture/logging-coverage.test.ts` e i test del catalogo dei codici (`grep -rl CARICAMENTO_IN_CONFLITTO __tests__`) → verdi.
- [ ] **Step 6:** commit `feat(galleria): le foto si possono programmare al caricamento`.

### Task 6: Coda offline e guardia sulle versioni spaiate

**Files:**
- Modify: `src/lib/offline/db.ts:84-107` (`LocalGalleryMedia.programmata_per?: string`, cifre di Roma; nessuna nuova versione Dexie), `src/lib/gallery/coda-foto.ts` (`accodaFotoGalleria` `:63`, `drain` `:146-253`)
- Test: `__tests__/offline/coda-foto-galleria.test.ts` (estendere)

**Interfaces — Produces:** il corpo della POST porta `programmata_per` quando la riga ce l'ha, e in quel caso **non** porta `giorno_competenza`. L'esito del drain (quello che legge la pagina dopo `syncPendingGalleryMedia`) ha in più `nonProgrammate: number`.

- [ ] **Step 1: test che fallisce.** (a) una riga con `programmata_per` manda il campo e non manda `giorno_competenza`; (b) una riga senza resta identica a oggi; (c) risposta `ok` con `programmata_per` valorizzata → riga tolta, `nonProgrammate = 0`; (d) risposta `ok` con `programmata_per` e `pubblicata_il` entrambe assenti a fronte di una riga programmata (server vecchio) → riga tolta, `nonProgrammate = 1`, e un log client `error` con `esito: 'programmazione-ignorata-dal-server'`; (e) risposta `ok` con `pubblicata_il` valorizzata (replay dopo l'uscita) → `nonProgrammate = 0`; (f) 503 → sospensione con `Retry-After`, come oggi.
- [ ] **Step 2:** rosso. **Step 3:** implementare. **Step 4:** `npx vitest run __tests__/offline/coda-foto-galleria.test.ts __tests__/lib/gallery-coda-foto-didascalia.test.ts` → verdi.
- [ ] **Step 5:** commit `feat(galleria): la coda offline porta l'orario di pubblicazione`.

### Task 7: Video — «Programma» fino alla riga pubblicata

**Files:**
- Modify: `src/lib/media/video/contratto.ts:859-…` (`schemaAperturaIntentVideo`), `src/app/api/video-uploads/route.ts:202-410`, `src/lib/gallery/video-galleria-flusso.ts:590` (`chiaveIdempotenzaVideo`), `:838` e `:979` (le due aperture), `src/components/features/gallery/use-video-galleria.ts:200` (`SceltaVideo`), `src/lib/gallery/pubblicazione-video-automatica.ts:150` (`COLONNE_INTENTO`), `:261-275` (`leggiIntento`), `:300-547` (`pubblicaDaConfermato`, `avvisa`, `recuperaPubblicato`), `src/lib/media/video/esiti.ts:56-63, 131, 241`
- Test: estendere `__tests__/api/video-uploads.test.ts`, `__tests__/lib/video-contratto.test.ts`, `__tests__/lib/gallery-pubblicazione-video-automatica.test.ts`, e il test del flusso client che copre `apriIntentoVideoGalleria`

**Interfaces — Consumes:** `video_galleria_intent_apri_programmata` (Task 1), `istanteProgrammato` (Task 5). **Produces:** `SceltaVideo.programmataPer?: string` (cifre di Roma); corpo di `POST /api/video-uploads` con `programmata_per`; `EsitoPerDocente` con la variante `{ tipo: 'programmato' }`.

- [ ] **Step 1: test che falliscono.**
  1. schema: `programmata_per` accettata solo con `canale:'gallery'`, `azione:'publish'` e `destinatari`; insieme a `giorno_competenza` → rifiuto di validazione;
  2. route: con `programmata_per` chiama `video_galleria_intent_apri_programmata` con `p_programmata_per` ISO; oltre 60 giorni → 400 `PROGRAMMAZIONE_ORARIO_NON_VALIDO`; funzione assente → 503 e **nessun ripiego** sulle altre due RPC; `IDEMPOTENCY_CONFLICT` → la risposta di oggi; senza `programmata_per` tutto come oggi;
  3. client: le due aperture mandano `programmata_per` e non `giorno_competenza` quando `programmataPer` c'è; due scelte uguali salvo l'orario danno due chiavi di idempotenza diverse;
  4. pubblicazione automatica: quando l'intento ha `programmata_per` valorizzata, `notificaGenitoriGalleria` **non** è chiamata (le famiglie le avvisa il giro, all'uscita), `notificaAvvisoLiberatoria` nemmeno (la liberatoria si ricontrolla all'uscita), e `notificaEsitoDocente` riceve `{ tipo: 'programmato' }`; quando è NULL tutto come oggi; lo stesso nel recupero (`recuperaPubblicato`), che deve ritrovare la riga anche se è ancora nascosta;
  5. lettura dell'intento su DB senza la colonna (`42703` che nomina `programmata_per`): la colonna si sfila, un `warn`, e l'intento si legge come non programmato — tutto come oggi; il degrado esistente sulle due colonne degli storici continua a funzionare anche quando mancano tutte e tre;
  6. testi: titolo «Video pronto», corpo «Il tuo video è pronto: esce all'orario che hai scelto.».
- [ ] **Step 2:** rossi. **Step 3:** implementare. Se il video è programmato lo dice **l'intento**: `programmata_per` entra in `COLONNE_INTENTO` e in `RigaIntento` (`programmata_per?: string | null`), e il ciclo di degrado di `leggiIntento` (`:261-275`) impara il terzo nome e il terzo giro. `avvisa` prende un campo in più `programmato: boolean`. La marca dell'intento resta `pubblicato`. `video_galleria_pubblica` non si tocca: restituisce solo `media_id`, e la riga nasce nascosta per il trigger del Task 1.
- [ ] **Step 4:** i file di test toccati più `__tests__/lib/video-pubblicazione-automatica-rpc.test.ts __tests__/components/video-galleria-*.test.* __tests__/pages/teacher-gallery-video.test.tsx` → verdi.
- [ ] **Step 5:** commit `feat(galleria): i video si possono programmare`.

### Task 8: Il giro ogni minuto

**Files:**
- Create: `supabase/migrations/<ts>_galleria_programmata_cron.sql`, `src/lib/gallery/programmate.ts`, `src/app/api/gallery/programmate/cron/route.ts`
- Modify: `src/lib/gallery/notifica-genitori.ts` (`bufferMin?: number`, predefinito la costante di oggi), `src/lib/notifiche/tipi.ts`, `src/lib/push/dispatch.ts:236` (`TIPI_PUSH_STAFF` impara il tipo nuovo: chi carica può essere la segreteria, che senza questa riga lo vedrebbe solo in campanella) con il suo caso in `__tests__/api/push-dispatch.test.ts`, `messages/{it,en}/etichette.json`, `__tests__/lib/etichette-i18n.test.tsx` (lista `TIPI`), `__tests__/architecture/cron-max-duration.test.ts` (`CHIAMANTI_CRON`), `__tests__/lib/salute-rpc-sql.test.ts`
- Test: `__tests__/lib/galleria-programmate-tick-sql.test.ts`, `__tests__/lib/gallery-programmate-giro.test.ts`, `__tests__/api/gallery-programmate-cron.test.ts`

**Interfaces — Produces** (`programmate.ts`):
```ts
export const OPERAZIONE_GIRO_PROGRAMMATE = 'galleria-programmate'
export const MINUTI_BUFFER_USCITA_PROGRAMMATA = 2
export const LIMITE_RILASCIO_PER_GIRO = 200
export interface RigaRilascio { media_id: string; sede_id: string; autore_id: string; esito: 'uscita' | 'trattenuta' }
export async function rilasciaProgrammate(supabase: SupabaseClient, args: { mediaId: string | null; subito: boolean; limite: number }):
  Promise<{ righe: RigaRilascio[] } | { errore: { code?: string; message: string } }>
export async function annunciaUscite(supabase: SupabaseClient, operazione: string): Promise<{ annunciati: number; falliti: number }>
export async function avvisaAutoriFerme(supabase: SupabaseClient, righe: RigaRilascio[], operazione: string): Promise<void>
export async function eseguiGiroProgrammate(supabase: SupabaseClient):
  Promise<{ ok: true; usciti: number; trattenuti: number; annunciati: number; annunciFalliti: number } | { ok: false }>
```
Tipo di notifica `galleria_programmata_trattenuta`: gruppo `docente`, label «Contenuti programmati fermi», descrizione «Quando una foto o un video che hai programmato non esce perché manca una liberatoria.»; titolo dell'avviso «Contenuti programmati fermi», corpo «{n} contenuti programmati non sono usciti perché manca una liberatoria. Li trovi in Galleria, nella sezione Programmate.» (singolare: «Un contenuto programmato non è uscito…»), link `/teacher/gallery`.

- [ ] **Step 1: test che fallisce (SQL del giro)** — copia del banco di `storici-tick-solo-con-lavoro-sql.test.ts` (`cron_http_post` e `cron_config` finti). Casi: nessuna riga scaduta e nessuna uscita da annunciare → **zero** chiamate; una riga scaduta → una chiamata con job `galleria-programmate`, percorso `/api/gallery/programmate/cron`, timeout `60000`, segreto dal Vault finto; una riga scaduta ma ferma, o nel cestino → zero chiamate; una riga uscita da un'ora senza `annuncio_il` → una chiamata; uscita da 25 ore senza annuncio → zero; configurazione assente → zero chiamate e una riga `error` in `app_log`; `cron_http_post` che solleva → nessuna eccezione fuori, riga `error`.
- [ ] **Step 2: test che fallisce (salute)** — in `salute-rpc-sql.test.ts` un blocco nuovo che applica la funzione del file nuovo e ripete per `galleria-programmate` i casi (a)-(e) di «dopo la sessione 8», più il controllo che `storici-stampe` resta nell'elenco.
- [ ] **Step 3: test che fallisce (libreria e route).**
  - `annunciaUscite`: legge le righe con `pubblicata_il` valorizzata, `annuncio_il` NULL, uscite da meno di 24 ore (con `soloVive`); per ciascuna chiama `notificaGenitoriGalleria` con `bufferMin: 2`, `tagAlunni` e `classi` della riga; timbra `annuncio_il` solo se il risultato **non è `null`** (zero destinatari è un esito buono, `null` è un guasto e si ritenta al giro dopo); il timbro è un UPDATE con `annuncio_il IS NULL` nel filtro;
  - `avvisaAutoriFerme`: tre righe ferme dello stesso autore nella stessa sede → **una** `notificaEvento` con `utenteIds: [autore]`, `bufferMin: 0`, il conteggio nel testo, nessun nome; autori diversi → una ciascuno; nessuna riga ferma → nessuna chiamata;
  - `eseguiGiroProgrammate`: ordine rilascio → avviso agli autori → annuncio; RPC in errore → `{ ok:false }` e un `logErrore`;
  - route: senza segreto → 401 senza log; segreto sbagliato → 401 con log `error` `secret-errato`; giro riuscito → 200 e battito `logEvento('cron','info',{ operazione:'galleria-programmate', esito:'ok', usciti, trattenuti, annunciati, annunci_falliti, ms })`; giro fallito → 500, **nessun** battito `ok`; `maxDuration === 60`.
- [ ] **Step 4:** rossi. **Step 5:** implementare.
  - Migrazione: intestazione e `SET LOCAL` come nel Task 1. `galleria_programmate_tick()` `SECURITY DEFINER`, `SET search_path TO 'public','pg_temp'`, copia dei passi 2 e 3 di `storici_tick` con le sue due condizioni di lavoro (righe scadute; uscite da annunciare nelle ultime 24 ore), fingerprint `galleria-programmate-cron-config-assente` e `cron:galleria-programmate:chiamata-fallita`. Job: blocco `DO` di `20261109035209_anno_tick.sql:249-270` con `'galleria-programmate'`, `'* * * * *'`. `salute_cron_esiti()` copiata da `20261025161719_storici_tick_solo_con_lavoro.sql:138-218`: cambia solo `ARRAY['storici-stampe','galleria-programmate']::text[]` e il commento che spiega l'elenco.
  - Route sulla forma di `src/app/api/news/cron/run/route.ts:291-320`; corpo validato con `z.object({})`.
  - `CHIAMANTI_CRON`: `{ funzione: 'galleria_programmate_tick', job: 'galleria-programmate', route: 'src/app/api/gallery/programmate/cron/route.ts' }` nella forma delle voci esistenti.
- [ ] **Step 6:** i tre test nuovi più `__tests__/lib/salute-rpc-sql.test.ts __tests__/architecture/cron-max-duration.test.ts __tests__/architecture/cron-http-esito-osservato.test.ts __tests__/architecture/cadenze-cron-leggibili.test.ts __tests__/architecture/cron-sorvegliato-e-applicato.test.ts __tests__/architecture/logging-coverage.test.ts __tests__/api/zod-coverage.test.ts __tests__/lib/etichette-i18n.test.tsx __tests__/lib/gallery-notifiche-origini.test.ts __tests__/architecture/migrazioni-complete.test.ts __tests__/architecture/migrazioni-distruttive-approvate.test.ts` → verdi.
- [ ] **Step 7:** commit `feat(galleria): il giro che fa uscire i contenuti programmati e avvisa`.

### Task 9: Azioni — cambia orario, pubblica subito, ripristino che non pubblica

**Files:**
- Create: `src/lib/gallery/titolo-su-media.ts`, `src/app/api/gallery/programmate/route.ts`
- Modify: `src/app/api/gallery/route.ts` (DELETE `:1214-1385` usa la funzione estratta; `alunniTaggatiNeiMieiMediaVivi` `:1086-1200` si sposta nel file nuovo e il PATCH la importa), `src/app/api/gallery/ripristina/route.ts:285-291`, `src/lib/ui/esito-fetch.ts` + `messages/{it,en}/shared.json` (codici)
- Test: `__tests__/api/gallery-programmate-azioni.test.ts`, estendere `__tests__/api/gallery-ripristina.test.ts`

**Interfaces — Produces:**
```ts
// titolo-su-media.ts — gli argomenti sono quelli che il blocco del DELETE usa oggi (utente autenticato, riga del media, operazione
// per i log): li fissa chi estrae, leggendo il blocco. Il ritorno è questo.
export async function titoloAGestireMedia(supabase: SupabaseClient, args: { /* … */ }):
  Promise<{ ok: true } | { ok: false; response: NextResponse }>
```
`PATCH /api/gallery/programmate`, corpo `{ ids: uuid[] (1-100, distinti), azione: 'cambia_orario' | 'pubblica_subito', programmata_per?: cifre di Roma }` → 200 `{ esiti: Array<{ id: string; esito: 'riprogrammata' | 'pubblicata' | 'ferma-liberatoria' | 'non-programmata' | 'non-trovata' | 'non-autorizzata' }> }`.

- [ ] **Step 1: estrazione senza cambio di comportamento.** Spostare in `titolo-su-media.ts`, senza riscriverla, la sequenza del DELETE che decide chi può (sede del media fra quelle dell'utente, riga di anno scrivibile, regole per ruolo, 403). Il DELETE la chiama. `npx vitest run __tests__/api/gallery-cestino.test.ts` e ogni test che esercita `gallery:DELETE` e `gallery:PATCH` (`grep -rl "gallery" __tests__/api`) → verdi **prima** di aggiungere altro. Commit `refactor(galleria): chi può eliminare un media, in un posto solo`.
- [ ] **Step 2: test che fallisce (azioni).**
  1. `cambia_orario` con orario futuro: UPDATE con `programmata_per` nuova, `trattenuta_il` e `trattenuta_motivo` a NULL, filtro «viva e ancora programmata»; esito `riprogrammata`; zero righe aggiornate → `non-programmata`;
  2. `cambia_orario` con orario passato o oltre 60 giorni → 400 `PROGRAMMAZIONE_ORARIO_NON_VALIDO` per tutta la richiesta; senza `programmata_per` → 400; `pubblica_subito` con `programmata_per` → 400;
  3. `pubblica_subito`: una chiamata a `rilasciaProgrammate({ mediaId, subito:true, limite:1 })` per id; `uscita` → `pubblicata`; `trattenuta` → `ferma-liberatoria`; nessuna riga → `non-programmata`; alla fine **una** chiamata ad `annunciaUscite`;
  4. un id senza titolo → `non-autorizzata`, nessuna scrittura su quell'id, `warn` nei log; un id inesistente → `non-trovata`; gli altri id della stessa richiesta vanno avanti;
  5. genitore → 403 dal gate; RPC o colonna assente → 503 `CARICAMENTO_NON_DISPONIBILE`;
  6. log di successo con `operazione: 'gallery/programmate:PATCH'`, `azione`, `n`, `n_riuscite`, senza nomi.
- [ ] **Step 3: test che fallisce (ripristino).** Ripristinare un media con `programmata_per` valorizzata scrive anche `trattenuta_il` e `trattenuta_motivo: 'ripristino'`; un media senza `programmata_per` scrive solo i due campi di oggi; su DB senza colonna il ripristino funziona come oggi.
- [ ] **Step 4:** rossi. **Step 5:** implementare. Gate `requireDocente`, `withRoute('gallery/programmate:PATCH', …)`, zod con `superRefine`.
- [ ] **Step 6:** i test nuovi più `__tests__/api/gallery-ripristina.test.ts __tests__/api/zod-coverage.test.ts __tests__/architecture/logging-coverage.test.ts __tests__/architecture/cestino-galleria-ogni-lettura-dichiara.test.ts __tests__/architecture/isolamento-sede-coverage.test.ts` → verdi.
- [ ] **Step 7:** commit `feat(galleria): cambia orario e pubblica subito per i contenuti programmati`.

### Task 10: Schermata dell'insegnante — scegliere quando pubblicare

**Files:**
- Create: `src/components/features/gallery/QuandoPubblicare.tsx`
- Modify: `src/app/(dashboard)/teacher/gallery/page.tsx` (passo `tag` `:1054-1232`, `handleConfirmUpload` `:622-781`), `messages/{it,en}/shared.json`, `messages/{it,en}/teacherServizi.json`
- Test: `__tests__/components/QuandoPubblicare.test.tsx`, `__tests__/pages/teacher-gallery-programma.test.tsx` (modello: `__tests__/pages/teacher-gallery-video.test.tsx`)

**Interfaces — Consumes:** `istanteProgrammato`, `cifreRomaDaIstante`, `orarioProposto`, `GIORNI_MASSIMI_PROGRAMMAZIONE` da `src/lib/gallery/orario-programmato.ts` (Task 5); `accodaFotoGalleria` che accetta `programmata_per` e l'esito del drain con `nonProgrammate` (Task 6); `SceltaVideo.programmataPer` (Task 7); `DateTimeField` (`src/components/ui/DateTimeField.tsx`: `value`/`onChange` in ISO, `idData`, `idOra`, `labelledBy`, `etichettaData`, `etichettaOra`; mette da sé le 23:59 solo quando l'ora è vuota, quindi qui gli si passa sempre un valore già completo).

**Produces:**
```ts
// QuandoPubblicare.tsx
export interface QuandoPubblicareProps {
  modo: 'subito' | 'programma'; onModo: (m: 'subito' | 'programma') => void
  istante: string; onIstante: (iso: string) => void          // ISO, come DateTimeField
  programmaDisabilitato?: boolean                              // data di competenza passata scelta dalla segreteria
}
export function orarioValido(istante: string, adesso?: Date): boolean   // futuro e entro 60 giorni
```

Quello che il titolare ha approvato (bozzetto del 10/12/2026):
```
Quando pubblicare
( ) Subito   (o) Programma
Giorno        Ora
18/12/2026    16:00

Escono ven 18 dic, 16:00.
Fino ad allora le famiglie non li vedono.

[ Programma 12 contenuti ]
```

- [ ] **Step 1: test che falliscono.**
  - `QuandoPubblicare`: gruppo di due radio con nome accessibile «Quando pubblicare»; con «Subito» giorno e ora non ci sono; con «Programma» compaiono giorno e ora e la riga «Escono <giorno e ora>. Fino ad allora le famiglie non li vedono.»; orario passato → «Scegli un orario futuro.»; oltre 60 giorni → «Puoi programmare al massimo 60 giorni avanti.»; `programmaDisabilitato` → la seconda radio è disabilitata, con la spiegazione «Con una data di competenza passata i contenuti escono subito.»; nessuna violazione axe;
  - `orarioValido`: falso su stringa vuota, su un minuto fa, su 61 giorni avanti; vero su 60 giorni esatti e su fra un'ora;
  - pagina: scegliendo «Programma» l'orario di partenza è `orarioProposto()`; il bottone dice «Programma 2 contenuti» (plurale ICU, «Programma 1 contenuto» al singolare) ed è disabilitato con orario non valido; alla conferma `accodaFotoGalleria` riceve `programmata_per` in cifre di Roma (`cifreRomaDaIstante`) e **non** `giorno_competenza`, e il video (`avviaVideo` / `avviaVideoNativo`) riceve `programmataPer` e non `giornoCompetenza`; con «Subito» gli argomenti sono identici a quelli di oggi; se il drain torna `nonProgrammate > 0` compare l'avviso bloccante «Il sistema non ha potuto programmare: i contenuti sono stati pubblicati subito.»; a caricamento programmato riuscito l'avviso dice «Programmati: escono <giorno e ora>.»; dopo la conferma la scelta torna a «Subito».
- [ ] **Step 2:** rossi.
- [ ] **Step 3: implementare.** La scelta sta nel passo `tag`, sopra il bottone di conferma. Con una data di competenza diversa da oggi (`giornoCompetenza !== oggi`) «Programma» è disabilitato. Testi dei componenti in `shared`, della pagina in `teacherServizi`, it e en. Date con `formattaIstante` / `quandoRelativo` (`src/i18n/config.ts`, `src/lib/i18n/quando-relativo.ts`), mai formattate a mano.
- [ ] **Step 4:** i due test nuovi più `__tests__/pages/teacher-gallery-*.test.tsx __tests__/components/DateTimeField.test.tsx` e i lock di `__tests__/i18n` e `__tests__/a11y` → verdi.
- [ ] **Step 5:** commit `feat(galleria): l'insegnante sceglie quando pubblicare`.

### Task 11: Schermata dell'insegnante — la sezione «Programmate»

**Files:**
- Create: `src/components/features/gallery/ProgrammateSection.tsx`
- Modify: `src/app/(dashboard)/teacher/gallery/page.tsx` (passo `gallery` `:1000-1039`), `messages/{it,en}/shared.json`
- Test: `__tests__/components/ProgrammateSection.test.tsx`, un caso in più in `__tests__/pages/teacher-gallery-programma.test.tsx`

**Interfaces — Consumes** (solo via `fetch`): `GET /api/gallery?<query>&stato=programmate&limit=&offset=` → `{ media, total, limit, offset }`, righe con `id, file_type, file_url, programmata_per, trattenuta_il, trattenuta_motivo ('liberatoria' | 'ripristino' | null), created_at` (Task 4); `PATCH /api/gallery/programmate` con `{ ids, azione: 'cambia_orario' | 'pubblica_subito', programmata_per? }` → `{ esiti: [{ id, esito }] }`, `esito` in `'riprogrammata' | 'pubblicata' | 'ferma-liberatoria' | 'non-programmata' | 'non-trovata' | 'non-autorizzata'` (Task 9); `DELETE /api/gallery?id=<uuid>` (esistente). `orarioValido`, `QuandoPubblicare` non serve: per «Cambia orario» basta `DateTimeField` con `orarioValido` (Task 10) e `cifreRomaDaIstante` (Task 5).

**Produces:**
```ts
// ProgrammateSection.tsx
export interface ProgrammateSectionProps { query: string; ricarica: number; onCambiate?: () => void }
```
`query` è la parte di query string che dice il perimetro (`classe=<classe>` per l'insegnante, `scope=sede&scuolaId=<uuid>` per la segreteria); `ricarica` è un contatore: quando cambia, la sezione rilegge.

Quello che il titolare ha approvato (bozzetto del 10/12/2026):
```
PROGRAMMATE (14)
Ven 18 dic, 16:00
11 foto, 1 video
[Cambia orario]
[Pubblica subito] [Elimina]

! Ferme: 2 foto
  erano per lun 14, 12:30
  manca una liberatoria
[Apri e correggi] [Elimina]
```

- [ ] **Step 1: test che falliscono.**
  - chiama `GET /api/gallery?<query>&stato=programmate&limit=100&offset=0` e le pagine dopo finché `total` lo chiede (tetto 500 righe); con le intestazioni d'identità che usa la pagina (stesso aiutante di `fetch` della griglia);
  - zero risultati → non disegna niente (nessun titolo, nessun riquadro vuoto);
  - titolo «Programmate (14)»; un gruppo per ogni minuto di `programmata_per`, in ordine di orario, con «11 foto, 1 video» (plurali ICU; «1 foto», «1 video»);
  - le righe con `trattenuta_il` stanno in un gruppo «Ferme» separato, con il motivo («manca una liberatoria» per `liberatoria`, «ripristinate dal cestino» per `ripristino`) e l'orario che avevano;
  - «Cambia orario» apre giorno e ora (precompilati con l'orario del gruppo); conferma disabilitata se `orarioValido` è falso; alla conferma manda `PATCH /api/gallery/programmate` con **tutti** gli id del gruppo, `azione: 'cambia_orario'` e `programmata_per` in cifre di Roma;
  - «Pubblica subito» chiede conferma («Pubblicare adesso 12 contenuti? Le famiglie li vedranno e riceveranno un avviso.») e poi manda la PATCH con `azione: 'pubblica_subito'`; se fra gli esiti c'è `ferma-liberatoria` mostra «Manca ancora una liberatoria: restano ferme.»; se c'è `non-autorizzata` mostra «Alcuni contenuti non sono tuoi: non sono stati toccati.»;
  - «Elimina» chiede conferma («Eliminare 12 contenuti programmati? Finiscono nel cestino.») e chiama `DELETE /api/gallery?id=` per ogni id, uno alla volta; se uno fallisce si ferma, dice quanti ne ha eliminati e rilegge;
  - «Apri e correggi» (solo sul gruppo «Ferme») apre un dialogo con i contenuti fermi uno per uno (miniatura), il testo «Manca la liberatoria di almeno un bambino taggato. Quando la segreteria l'ha registrata, scegli Riprova a pubblicare. Oppure elimina e ricarica senza quel bambino.» (per `ripristino`: «Questo contenuto è stato ripristinato dal cestino. Scegli quando farlo uscire.») e i bottoni «Riprova a pubblicare» (PATCH `pubblica_subito` su quell'id), «Cambia orario», «Elimina»;
  - dopo ogni azione riuscita rilegge e chiama `onCambiate`; quando `ricarica` cambia rilegge;
  - errore di rete o risposta non ok → messaggio d'errore dentro la sezione, i gruppi già mostrati restano; 503 → «La programmazione non è disponibile in questo momento. Riprova fra poco.»;
  - nessuna violazione axe; i bottoni hanno un nome accessibile che dice anche il gruppo («Cambia orario di ven 18 dic, 16:00»);
  - pagina: nel passo `gallery` la sezione sta sopra la griglia con `query = classe=<classe scelta>`; dopo un caricamento riuscito `ricarica` aumenta; `onCambiate` rilancia `loadMedia`.
- [ ] **Step 2:** rossi.
- [ ] **Step 3: implementare.** Un solo file per la sezione; se supera le 400 righe il dialogo «Apri e correggi» va in `src/components/features/gallery/ProgrammateFerme.tsx`. I dialoghi di conferma usano il componente di dialogo già usato da `DialogoEliminaMedia` (stesso comportamento di fuoco e tastiera). Le miniature usano la stessa via con cui `MediaGrid` ottiene l'URL firmato; per un video basta l'icona. Testi in `shared`, it e en. Date con `formattaIstante` / `quandoRelativo`.
- [ ] **Step 4:** i test del compito più `__tests__/pages/teacher-gallery-*.test.tsx` e i lock di `__tests__/i18n` e `__tests__/a11y` → verdi.
- [ ] **Step 5:** commit `feat(galleria): sezione Programmate con cambia orario, pubblica subito, elimina`.


### Task 12: Schermata della segreteria, PRD, gate intero

**Files:**
- Modify: `src/app/(dashboard)/admin/gallery/page.tsx:330, 408-428, 917-940, 1088-1104`, `messages/{it,en}/adminAltro.json`, `PRD REGISTRO ELETTRONICO.md`
- Test: estendere `__tests__/pages/galleria-sede-pagina.test.tsx`

- [ ] **Step 1: test che fallisce.** Il gruppo di bottoni ha tre voci («Pubblicate», «Programmate», «Cestino») con `aria-pressed`; «Programmate» mostra `ProgrammateSection` con `query = scope=sede&scuolaId=<sede>` e non chiama la lettura delle vive; tornando a «Pubblicate» la query è quella di oggi (senza `stato`); il cestino non cambia.
- [ ] **Step 2:** rosso. **Step 3:** `vistaCestino` diventa `vista: 'vive' | 'programmate' | 'cestino'`; chiave nuova `galSedeVistaProgrammate`.
- [ ] **Step 4: PRD.** In `PRD REGISTRO ELETTRONICO.md`: §2.1 «Pubblicazione Diretta» (cercare il titolo, intorno alla riga 30579) descrive la scelta «Subito / Programma», il limite dei 60 giorni, il giro, la regola della liberatoria all'uscita, il cestino; le checklist di `/teacher/gallery`, `/parent/gallery` e `/admin/gallery` prendono le voci nuove con stato 🟡 (in produzione dopo il merge); in cima una voce «Changelog — 2026-12-10 · Galleria: pubblicazione programmata» sul modello delle ultime, con migrazioni, route, job, tipo di notifica, test, e ciò che resta alla PR di pulizia.
- [ ] **Step 5: gate intero**, ognuno con l'uscita mandata su file e l'esito letto dal file (mai `| tail; echo $?`):
  `npx eslint . --max-warnings 0` · `npx tsc --noEmit` · `npx vitest run` · `npm run build`.
  Atteso: tutto verde, con il solo `offline-html-nativo` rosso in `vitest` (copia di lavoro nuova).
- [ ] **Step 6:** commit `feat(galleria): filtro Programmate per la segreteria e PRD`.

---

## Ordine

I compiti si eseguono **in fila, dall'1 al 12**, uno alla volta nella stessa copia di lavoro: ognuno parte dal commit del precedente e ha la sua revisione prima che cominci il successivo.

## Dopo i compiti (chi coordina)

1. Revisione dell'intero ramo; confronto in sola lettura fra le funzioni ridefinite e la produzione (`md5(prosrc)` di partenza: script `impronte_funzioni.py` della sessione).
2. `git push origin HEAD:refs/heads/feat/galleria-programmata`, PR verso `main`, attesa dei controlli con `scripts/ci/attendi-controlli.sh`.
3. Unione **solo dopo il sì scritto del titolare**, con i controlli verdi. Poi le verifiche in sola lettura della spec e la prova nella sede Demo.
4. PR di pulizia: fotografie (`migrazioni-applicate-snapshot.json`, `funzioni-scrivono-registro.json`), `get_advisors` a 0 ERROR, PRD da 🟡 a ✅. «DB migrate (CI)» e `e2e/gallery-programmata.spec.ts` sono passati a un lavoro a parte (poi nella PR #340): vedi «Esito della PR di pulizia» in fondo.

## Scelte prese scrivendo il piano (da dire al titolare)

- Le azioni hanno una **route propria** (`PATCH /api/gallery/programmate`) invece di allargare la `PATCH /api/gallery`: stesso contratto, file piccolo, permessi del DELETE riusati.
- «Apri e correggi» apre i contenuti fermi e fa ritentare, cambiare orario o eliminare; **non** c'è un editor dei tag (in galleria oggi non esiste).
- Sullo schermo la riga dice «Fino ad allora le famiglie non li vedono» (una collega della stessa classe li vede fra le programmate).
- L'orario proposto quando si sceglie «Programma» è oggi alle 16:00, o domani alle 16:00 se sono già passate le 15:00.
- L'avviso all'autore di un contenuto fermo parte **una volta**, al momento in cui si ferma; se quel giro cade proprio lì, restano il gruppo «Ferme» e il log.
- Nelle viste dello staff un contenuto uscito resta ordinato per data di caricamento; per le famiglie vale la data di uscita.
- Lo stesso video ricaricato con un orario diverso è un caricamento nuovo.

## Esito della PR di pulizia (11/12/2026)

La PR [#337](https://github.com/erricoluigi17/registro-web/pull/337) è stata unita l'11/12/2026 dopo il sì scritto del titolare;
le due migrazioni le ha applicate l'integrazione, una volta ciascuna. Niente di ciò che segue cambia che cosa una famiglia vede.
Sull'avviso cambia una cosa sola: è legato al giorno di uscita, così un ritentativo a cavallo della mezzanotte non lo duplica.
La PR di pulizia non porta migrazioni.

**Fatto**

- Verifiche in produzione in sola lettura (colonne, funzioni, vincoli, indici, job attivo, permessi) e `get_advisors` a 0 ERROR.
- Prova nella sede Demo: foto programmata a +3 minuti; i genitori di prova non la vedono prima, la vedono dopo, un solo avviso a
  testa. Pulizia: la foto di prova è andata nel cestino, come con «Elimina». Le funzioni `demo_*` non sono state usate: non
  toccano la galleria e avrebbero cancellato, per finestra di tempo, dati di altre prove.
- Fotografie del database rigenerate (tutte e undici) e `MIGRAZIONI_ATTESE_AL_MERGE` svuotata, compresa la voce delle «porte di
  vendita» del CRM del 15/11, mai ripresa.
- Server: il giorno dell'avviso è il giorno di `pubblicata_il`; anno scolastico chiuso con il suo esito (`anno-chiuso`) e il suo
  testo, che non promette l'uscita ai contenuti fermi; video programmati con lo stesso codice delle foto (`PROGRAMMAZIONE_CON_COMPETENZA`) e con il numero dei bambini usciti
  dalla sede; il tetto di 45 secondi vale per il giro intero, e ogni giro tenta comunque almeno un annuncio.
- Schermate: comandi alti 44 px; fuoco dopo un'azione dalle «Ferme»; riga «elenco tagliato» oltre i 500 contenuti; nota
  tranquilla senza rete, con rilettura al ritorno in linea; lotto misto detto per intero; conto della coda offline azzerato al
  cambio di sede o di docente; rilettura della classe vecchia che non scrive nella vista nuova; un solo titolo nei dialoghi.
- Test aggiunti: secondo blocco da 100 che fallisce, esito misto, `onCambiate` dopo zero eliminazioni, uscita anticipata di
  `handleConfirmUpload`, `politicaModifica` con `pubblicata_il`, 503 su colonna assente nel cambio orario, ripristino di una
  riga ferma per liberatoria, ora ripetuta di ottobre, confine esatto dei 60 giorni, tetti del giro.
- PRD da 🟡 a ✅, con la riga «All'uscita» precisata (bambini «in arrivo»; avviso alle classi non filtrato).

**Rimandato, col motivo**

- «DB migrate (CI)» e `e2e/gallery-programmata.spec.ts`: rimandati qui, poi fatti nella PR [#340](https://github.com/erricoluigi17/registro-web/pull/340) (11/12/2026). La migrazione
  intera sul database delle prove avrebbe creato funzioni che si rompono alla chiamata: lì sono entrate solo le sezioni 1, 3 e
  5 (`supabase/ci/galleria_programmata_solo_ci.sql`). Il resto della catena delle migrazioni sulla CI resta indietro.
- Tetto ai tentativi per una riga che rilascio o annuncio non chiudono mai (un errore al minuto nei log, visibile ma senza
  freno), e ritentativo dell'avviso a chi ha caricato un contenuto rimasto fermo: chiedono una colonna nuova, cioè una
  migrazione e un'altra pulizia.
- Intestazioni dei gruppi a mezzanotte e miniature delle «Ferme» che scadono dopo dieci minuti: si rifanno alla prima rilettura.
- Etichette dei dialoghi non uniformi: gusto, nessun difetto indicato.
- I due 400 della programmazione rispondono prima dei cancelli (orario non valido più destinatari non permessi dà 400 invece
  di 403): nessuna informazione rivelata, ordine da rivedere insieme alla route delle foto.

**Rilievi minori ancora aperti (dalle revisioni dei compiti)**

- Server: i 60 giorni sono 60×24 ore, non giorni di calendario; una lettura fallita dell'annuncio dà comunque 200 col battito
  `ok` (`annunci_falliti` nel corpo); nei 5xx che loggano con `logEvento` manca `segnalaErroreLoggato()`, quindi `withRoute`
  scrive una seconda riga più povera (doppio allarme, nessuna perdita); lo scalino `senza-cestino` della lettura logga
  `degrado-programmate-colonna-assente` anche quando manca solo il cestino; la sonda di `servizi-comunicazioni.ts` legge senza
  filtro di sede (usa solo l'errore).
- Schermate: se l'orario scelto diventa passato a pagina aperta il bottone non fa niente e non lo dice; «Programma» resta
  scelta dopo un caricamento annullato; i comandi degli altri gruppi durante un'azione non rispondono, in silenzio; un 503
  qualunque dice «La programmazione non è disponibile»; `nonProgrammate` vive solo nell'esito in memoria della coda.
- Test e lock: la riapplicazione due volte copre solo la sezione 1 della migrazione; `funzione()` e `permessi()` di
  `sql-da-migrazioni.ts` non distinguono le maiuscole; due letture dell'ora in `galleria-programmata-avvisi-sql.test.ts`;
  l'alternativa `segretoCronValido` del lock senza confine di parola; il test «nessun nome nei log» è una regex sul sorgente;
  `titolo-su-media.ts` fuori dal perimetro di `isolamento-sede-coverage`; in `soglia-fotografia.test.ts` tre test scorrono un
  elenco ora vuoto.

**Rilievi minori emersi dalle revisioni della PR di pulizia**

- Con il rilascio lento e una riga vecchia che non si riesce mai ad annunciare, l'unico annuncio garantito del giro va a lei
  e le altre aspettano (entro la finestra di 24 ore): si chiude insieme al tetto ai tentativi.
- Se la rete cade proprio durante la rilettura dopo un'azione, l'elenco resta quello vecchio fino al ritorno in linea.
- Nel lotto misto la riga rossa si somma al dialogo bloccante, e il conto delle foto non programmate è di tutta la coda, non
  del solo giro.
- La riga «elenco tagliato» riporta le righe mostrate dopo il filtro, che possono essere meno di 500.
- Il test `Pubblica subito › una rete caduta…` di `ProgrammateSection` è fallito una volta su circa 25 giri in locale; da solo
  passa sempre, e le modifiche di questa PR non lo spiegano. Va tenuto d'occhio in CI.
- L'impaginazione a 375 px dei comandi alti 44 px non è provata in jsdom: i test fissano solo le classi.

**Da decidere col titolare**

- Una scheda aperta prima del rilascio manda subito le foto programmate messe in coda da un'altra scheda (solo il giorno del
  rilascio): far ricaricare le schede vecchie?
- «Pubblica N file» e «Programma N contenuti»: stessa parola nei due bottoni?
