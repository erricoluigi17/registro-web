# Pagina delle visite `/visita` · piano di dettaglio

> **Per chi esegue:** sotto-skill richiesta: superpowers:executing-plans (eseguito in linea, nella stessa sessione).
> I passi usano le caselle (`- [ ]`).

**Obiettivo:** una pagina leggera per tutte le sedi su `app.kidville.it/visita` che convince il genitore, raccoglie
sede, età, nome e cellulare anche senza JavaScript, crea la scheda nel CRM con origine «sito» e la passa agli agenti di
vendita tramite `GET /api/crm/ai/contatti/nuovi`.

**Architettura:** HTML puro reso da due Route Handler statici (`force-static`), senza layout radice né React sul
telefono. Il rendering è una funzione pura (dati → stringa) con i contenuti in un file a parte. Il modulo posta a
`POST /api/public/visita`, che risponde sempre 303 (grazie, o grazie con l'avviso d'errore): scrive con una funzione
SQL nuova `crm_sito_richiesta` e avvisa la segreteria per posta. Pixel di Meta solo dopo «Accetto»; Conversions API dal
server solo col consenso e solo se il gettone c'è.

**Tecnologie:** Next 16.3 (Route Handler), zod, Supabase (RPC), Resend (`src/lib/email/send.ts`), sharp, vitest,
Playwright.

**Spec:** brain di Luigi, `30 MARKETING/2026-10 campagna-iscrizioni-2027-28/49_piano-pagina-visita_marketing_2026-12_TUTTE-LE-SEDI.md`
(sezioni 1, 2, 4, «Parte tecnica»: Vincoli, Tappa 1, primo punto della Tappa 2, Verifica). Il brain non è nel repo:
questo piano ne riporta le decisioni che servono.

## Aggiornamento del 10/12/2026, sera: pagina rifatta sul modello del sito

Il titolare ha bocciato aspetto e contenuti della prima versione. La pagina è rifatta sulla struttura e sull'estetica
della landing dell'anno scorso (`kidville.it/kidville-iscrizioni-26-27-aperte`), con tredici fasce approvate una per
una (file 49 del brain, «Stato dei lavori»). Cosa cambia rispetto a questo piano, che resta come storia:

- **Modulo** come quello del sito, uno solo, in fondo: nome, cognome (facoltativo), telefono, email, sede (menu,
  scelta dal link), messaggio (facoltativo), casella della privacy obbligatoria con «…e accetto di essere ricontattato,
  anche su WhatsApp». L'età non si chiede: arriva solo da `?per=` come campo nascosto, altrimenti `eta` è `null`.
- **`crm_sito_richiesta(uuid, text, text, text, text, text, text, jsonb)`**: in più `p_email`, `p_email_norm`,
  `p_messaggio`. Nome e cognome vanno in `genitore_nome`; l'email in `email1`/`email_norm` solo sulla scheda nuova
  (una scheda già esistente non si tocca, l'email resta nella mail a info@); il messaggio è il `testo` dell'evento
  `richiesta_sito`, che lo storico della scheda mostra come una nota.
- **Conversions API**: anche l'email come impronta SHA-256 (`em`); `eta` nei `custom_data` solo se c'è.
- **Aspetto**: caratteri del marchio (Barlow Condensed 400/700/800, Maven Pro) serviti dalla pagina; logo giallo,
  Sindaco 3D, casette e icone dagli elementi del sito (`scripts/landing-marchio.mjs`); bollino 2027/28 in SVG; il
  video dell'anno scorso parte solo al tocco. Fuori le stanze coi disegni Disney, la foto del personale, la fascia dei
  numeri, le schede delle sedi col pulsante, i titoli per età, i due moduli a passi.

## Vincoli globali

- Lavoro in una copia staccata (`git worktree add --detach`); ramo `landing-visita` solo alla fine, per l'anteprima.
  Niente merge, niente push su `main`, niente migrazioni applicate: le fa il titolare.
- Repository pubblico: **mai nomi, numeri di telefono o testi di famiglie veri in codice, prove, commit.** Le prove
  usano dati sintetici (`333 000 0001`, `Nome Prova`). Le recensioni Google sulla pagina sono testi pubblici, ma
  senza il nome di chi le ha scritte (si firma con sede e stelle): i nomi li aggiunge il titolare se li vuole.
- Mai dati personali negli indirizzi: la pagina di grazie riceve solo `sede`, `per` e un identificativo casuale `r`.
- Testi in italiano, col voi, mai prezzi, mai la statale o altre scuole, paure solo con fatti veri. Sono bozze: i fatti
  da verificare (sezione 5 della spec) si mettono e si elencano nel rapporto.
- Peso: CSS scritto a mano dentro la pagina, script ≤ 8 KB in tutto, un font del marchio (Barlow Condensed 700) e
  testo col font di sistema, colori `#006A5F` `#FDC400` `#FEF1E4`. Prima foto con `preload` e `fetchpriority=high`, le
  altre `loading=lazy` con `width`/`height`. Video `preload="none"`, mai autoplay. Obiettivi: primo caricamento ≤ 350 KB,
  Lighthouse mobile ≥ 90.
- Pixel `1652256406137396`, eventi `PageView`, `Lead` (pagina di grazie), `Contact` (tocco su WhatsApp), con `sede` ed
  `eta` come parametri; tutto solo dopo «Accetto».
- Regole del repo (AGENTS.md): ogni route in `withRoute`, log con `logOk`/`logErrore`/`logEvento`, provider esterni
  solo con `externalFetch`, PostgREST controllato sul valore di ritorno, PRD aggiornato.

## Decisioni prese qui (non nella spec)

1. **Sedi per nome, non per uuid.** `giugliano|aversa|cesa` → `Kidville Giugliano|Aversa|Cesa` dentro
   `sediReali(...).reali`; `prova` → la sede di prova (`isScuolaE2E` e nome con «demo», altrimenti la prima E2E). Nessun
   uuid nel codice.
2. **Il modulo risponde sempre con un 303.** Riuscito (scheda nel CRM *o* posta partita) → `/visita/grazie?sede=&per=&r=`.
   Tutto fallito, tetto superato → `/visita/grazie?sede=&per=#non-riuscito`. Dati non validi →
   `/visita?sede=&per=#modulo-errore`. I due avvisi si accendono col CSS `:target`, quindi anche senza JavaScript.
   Esca (`sito_web` pieno) → grazie, senza scrivere niente.
3. **`creato_via` ha una lista sua.** `VIA_SCHEDA = ['segreteria','ai','sito']` per `crm_schede.creato_via`; `VIA` resta
   `['segreteria','ai']` per `crm_appuntamenti.fissato_via` (una visita «fissata dal sito» oggi non esiste).
4. **L'età sta nell'evento.** `crm_bambini` non ha una colonna età: `richiesta_sito.dati.eta` è la fonte, e
   `contatti/nuovi` la legge da lì.
5. **Stesso lucchetto dell'assistente.** `crm_sito_richiesta` prende `pg_advisory_xact_lock` sulla stessa chiave di
   `crm_ai_scheda` (`crm_ai|<sede>|t|<numero>`): richiesta dal sito e messaggio WhatsApp nello stesso istante non
   creano due schede.
6. **Numero già nel CRM:** nessuna scheda nuova, solo l'evento `richiesta_sito` sulla scheda trovata. Due schede con lo
   stesso numero: `AMBIGUITA_CONTATTO`, niente scritture, la posta alla segreteria dice «da inserire a mano».
7. **Consenso:** la frase WhatsApp è nei contenuti; il server registra testo e ora nell'evento, mai quello che manda il
   browser. Cookie di prima parte `kv_consenso=si|no` (180 giorni), letto anche dal server per la Conversions API.
8. **WhatsApp della scuola:** il numero pubblico generale dei biglietti da visita, nei contenuti; da confermare.

## Contratto con il motore (`GET /api/crm/ai/contatti/nuovi`)

Filtro `creato_via IN ('segreteria','sito')`. Ogni contatto ha in più `via: 'segreteria' | 'sito'`. Solo quelli con
`via: 'sito'` hanno anche `nome` (la prima parola di `genitore_nome`, o `null`) ed `eta`
(`'nido' | 'infanzia' | 'primaria' | null`, dall'ultimo evento `richiesta_sito`). Stesso permesso `contatti_nuovi`.

## Mappa dei file

| File | Cosa fa |
|---|---|
| `supabase/migrations/20261210120000_crm_richiesta_sito.sql` | vincoli allargati + `crm_sito_richiesta` |
| `src/lib/crm/tipi.ts` | `VIA_SCHEDA`, `richiesta_sito` in `TIPI_EVENTO` |
| `src/lib/landing/contenuti.ts` | tutti i testi, le sedi, le foto, le recensioni (dati, nessuna logica) |
| `src/lib/landing/pagina.ts` | `paginaVisita(c)`, `paginaGrazie(c)`, `escapeHtml(s)` |
| `src/lib/landing/stile.ts` | il CSS della pagina (stringa) |
| `src/lib/landing/script.ts` | gli script del browser (stringhe): testa, modulo, consenso, grazie |
| `src/lib/landing/richiesta.ts` | schema zod del modulo, slug → sede, `primoNome`, indirizzi di ritorno |
| `src/lib/landing/avviso.ts` | testo della mail alla segreteria |
| `src/lib/landing/meta.ts` | Conversions API (`inviaLeadMeta`) |
| `src/app/visita/route.ts`, `src/app/visita/grazie/route.ts` | GET statici |
| `src/app/api/public/visita/route.ts` | POST del modulo |
| `src/app/api/crm/ai/contatti/nuovi/route.ts` + `src/lib/crm/ai/contatti.ts` | contratto col motore |
| `scripts/landing-foto.mjs` | foto ritoccate → `public/visita/foto/*.webp` (480, 828, 1200) |
| CRM: `DettaglioScheda.tsx`, `messages/{it,en}/crmShell.json`, `crmSchede.json` | la storia mostra la richiesta |
| `src/lib/auth/middleware-rules.ts` | `/visita` pubblico |
| Prove: `__tests__/lib/landing/*.test.ts`, `__tests__/api/public-visita.test.ts`, `__tests__/api/crm-ai-contatti.test.ts`, lock, `e2e/public-visita.spec.ts` | |
| Documenti: `docs/env.md`, `docs/crm-ai-porte.md` §11, `PRD REGISTRO ELETTRONICO.md` | |

## Punti da guardare in revisione

1. **Instagram/Facebook in-app browser senza JavaScript pieno:** il modulo deve inviarsi e arrivare a grazie lo stesso
   (Task 3, prova e2e senza JS).
2. **Database E2E non migrato:** `crm_sito_richiesta` manca (`PGRST202`): niente 500, la posta parte, la famiglia vede
   grazie (Task 4, prova dedicata).
3. **Numero scritto in mille modi** (`+39 333…`, `0039`, spazi, trattini): accettato se `normalizzaTelefono` lo
   riconosce; troppo corto → avviso sul modulo, non una pagina d'errore (Task 3 e Task 4).
4. **Aversa e primaria:** il link `?sede=aversa&per=primaria` non deve produrre un invio impossibile: il server lo
   respinge (303 al modulo) e lo script toglie la scelta (Task 3, Task 4).
5. **Doppio tocco su «Prenotate la visita»:** due POST uguali → una sola scheda (lucchetto + riuso della scheda, Task 1),
   e il pulsante si disattiva dopo il primo invio (Task 3).

---

### Task 1: Migrazione, vocabolari e storia della scheda

**Files:** Create `supabase/migrations/20261210120000_crm_richiesta_sito.sql`. Modify `src/lib/crm/tipi.ts`,
`__tests__/lib/crm/vocabolari-allineati.test.ts`, `src/components/features/crm/schede/DettaglioScheda.tsx`,
`messages/{it,en}/crmShell.json` (in fondo a `tipiEvento`), `messages/{it,en}/crmSchede.json`.

**Interfaces — Produces:** `VIA_SCHEDA`, `type ViaScheda`, `SchedaRow.creato_via: ViaScheda`; SQL
`public.crm_sito_richiesta(p_scuola_id uuid, p_telefono text, p_telefono_norm text, p_genitore_nome text, p_dati jsonb) RETURNS jsonb`
→ `{"scheda_id": uuid, "creata": boolean}`; eccezioni `22023` (dati mancanti), `AMBIGUITA_CONTATTO`.

- [ ] Prova che fallisce: in `vocabolari-allineati` il filtro dei file accetta `crm_richiesta_sito`, `FILE` ha 4 voci,
  `crm_eventi.tipo` ne ha 30 con `richiesta_sito` in coda, `crm_schede.creato_via` → `VIA_SCHEDA`.
- [ ] Migrazione: `DROP/ADD CONSTRAINT crm_schede_creato_via_check` con `('segreteria','ai','sito')`,
  `crm_eventi_tipo_check` con i 29 valori + `'richiesta_sito'`; funzione `SECURITY INVOKER`, `search_path` fisso,
  `REVOKE … FROM PUBLIC, anon, authenticated`, `GRANT … TO service_role`, `COMMENT`. Corpo: validazione come
  `crm_ai_scheda`, lucchetto `crm_ai|<sede>|t|<numero>`, ricerca per `telefoni_norm` sulle schede non anonimizzate
  (`LIMIT 2 FOR NO KEY UPDATE`); una → evento `richiesta_sito` (`autore_via 'sistema'`, `dati = p_dati`); nessuna →
  scheda (`origine 'sito'`, `creato_via 'sito'`) + evento `creata` + evento `richiesta_sito`.
- [ ] `tipi.ts`, storia della scheda («Creata dal sito», «Richiesta dal sito» con l'età), cataloghi it/en.
- [ ] `npx vitest run __tests__/lib/crm` verde; `npx tsc --noEmit` verde. Commit.

### Task 2: Contenuti e rendering

**Files:** Create `src/lib/landing/{contenuti,pagina,stile,script}.ts`, `__tests__/lib/landing/pagina.test.ts`.

**Interfaces — Produces:** `type SedeSlug = 'giugliano'|'aversa'|'cesa'`, `type Eta = 'nido'|'infanzia'|'primaria'`,
`SEDI_SLUG`, `ETA`, `CONTENUTI: ContenutiVisita`, `paginaVisita(c: ContenutiVisita): string`,
`paginaGrazie(c: ContenutiVisita): string`, `escapeHtml(s: string): string`, `VERSIONE_PAGINA` (stringa, in
`contenuti.ts`), `FRASE_CONSENSO`.

- [ ] Prove: i 12 blocchi in ordine (id `testata`, `primo-schermo`, `modulo`, `giornata`, `cosa-trovate`, `genitori`,
  `dubbi`, `numeri`, `sedi`, `come-funziona`, `modulo-fine`, `piede`) e il pulsante fisso; quattro titoli presenti;
  `form method="post" action="/api/public/visita"` due volte, con radio `sede` (3) e `per` (3), `nome`, `cellulare`
  `type="tel"`, esca `sito_web`, `v`; frase del consenso e link all'informativa sotto il cellulare, nessuna checkbox;
  `noindex`, `og:title`, `og:image`; nessun `€`, nessun «statale»; nessun `<script src` esterno prima del consenso;
  script inline in tutto ≤ 8 KB; testo dannoso nei contenuti esce con escape; Aversa senza primaria nella scheda;
  prima immagine con `fetchpriority="high"`, tutte le altre `loading="lazy"` con `width` e `height`.
- [ ] Implementare. Commit.

### Task 3: Le due route di pagina e la parte pubblica

**Files:** Create `src/app/visita/route.ts`, `src/app/visita/grazie/route.ts`. Modify `src/lib/auth/middleware-rules.ts`,
`__tests__/architecture/prefissi-pubblici.test.ts` (una `route.ts` che rende HTML vale come pagina, ragione scritta),
`__tests__/architecture/logging-coverage.test.ts` (anche le route di pagina fuori da `api/`, nome `visita:GET`).

- [ ] Prove: `GET` risponde 200 `text/html`, `X-Robots-Tag: noindex`, `dynamic === 'force-static'`; `isPublicPath('/visita')`
  e `'/visita/grazie'` veri; lock aggiornati verdi.
- [ ] Implementare. Commit.

### Task 4: `POST /api/public/visita`

**Files:** Create `src/lib/landing/{richiesta,avviso,meta}.ts`, `src/app/api/public/visita/route.ts`,
`__tests__/api/public-visita.test.ts`, `__tests__/lib/landing/richiesta.test.ts`. Modify
`__tests__/architecture/gate-coverage.test.ts` (voce in `PUBBLICHE`, tetto 24 → 25 con la ragione),
`__tests__/architecture/corpo-letto-dopo-il-gate.test.ts` (il tetto per IP si consuma prima del corpo), `docs/env.md`.

**Interfaces — Consumes:** Task 1 (RPC), Task 2 (`SedeSlug`, `Eta`, `FRASE_CONSENSO`, `VERSIONE_PAGINA`).
**Produces:** `richiestaVisitaSchema`, `sedeDaSlug(esito: EsitoSedi, slug: SedeSlug | 'prova'): SedeMinima | null`,
`primoNome(s: string | null): string | null`, `indirizzoGrazie(...)`, `indirizzoModuloErrore(...)`,
`testoAvviso(...)`, `inviaLeadMeta(...)`.

- [ ] Prove (dati sintetici): invio buono → RPC con numero normalizzato, `p_dati` con `eta`, UTM, `fbclid`, versione,
  testo e ora del consenso; mail a info@ con chiave d'idempotenza; 303 a grazie con `r` uuid e senza nome/numero.
  Numero già noto → stessa risposta. `PGRST202` → mail con «da inserire a mano», 303 a grazie. RPC e mail falliti →
  `#non-riuscito`. Numero corto, sede sconosciuta, Aversa+primaria → 303 `#modulo-errore`, nessuna scrittura. Esca →
  grazie senza scritture. Tetto superato → `#non-riuscito` prima di leggere il corpo. `prova` → sede di prova.
  Conversions API: chiamata solo con `kv_consenso=si` e `META_CAPI_TOKEN`, numero in sha256, stesso `event_id`.
  Nessun nome o numero nei log.
- [ ] Implementare; `META_CAPI_TOKEN` in `docs/env.md` (facoltativa). Commit.

### Task 5: Contratto col motore

**Files:** Modify `src/app/api/crm/ai/contatti/nuovi/route.ts`, `src/lib/crm/ai/contatti.ts`
(`etaRichiesteSito(supabase, scuolaId, schedaIds, op): Promise<{ perScheda: Map<string, Eta | null> } | { response }>`),
`__tests__/api/crm-ai-contatti.test.ts`, `docs/crm-ai-porte.md` §11.

- [ ] Prove: schede `segreteria` e `sito` restituite, `ai` no; `via` su tutte; `nome` solo la prima parola ed `eta`
  dall'ultimo evento solo per `sito`; nessun altro dato della famiglia; errore di lettura degli eventi → 500 senza testo.
- [ ] Implementare. Commit.

### Task 6: Foto

**Files:** Create `scripts/landing-foto.mjs`, `public/visita/foto/*.webp`, `public/visita/barlow-700.woff2`.

- [ ] `node scripts/landing-foto.mjs <cartella delle ritoccate>`: per ogni foto usata dai contenuti tre WebP (480, 828,
  1200) col nome `kidville-<sede>-<servizio>-<cosa>-<larghezza>.webp`; nessun percorso personale nel codice (la
  cartella è un argomento). Prova: ogni `foto.file` dei contenuti ha i tre file su disco.
- [ ] Commit.

### Task 7: Playwright e misure

**Files:** Create `e2e/public-visita.spec.ts`; Modify `playwright.config.ts` solo se serve un progetto telefono.

- [ ] Telefono (`devices['Pixel 7']`): con e senza JavaScript, con e senza `?sede=`; il modulo si compila e arriva a
  grazie (o all'avviso `#non-riuscito` sul database della CI non migrato: tutte e due sono uscite valide, mai una pagina
  bianca o JSON); il pulsante fisso compare e sparisce; il banner dei cookie non carica il Pixel finché non si accetta.
- [ ] `npm run gate`, `npx eslint . --max-warnings 0`, `npm run build`; Lighthouse mobile e peso sul server locale e
  sull'anteprima. PRD aggiornato. Ramo `landing-visita`, push, anteprima.
