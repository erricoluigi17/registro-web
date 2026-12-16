# Timbrature delle insegnanti — piano di esecuzione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** registrare entrate e uscite delle insegnanti con un codice a rotazione sullo schermo all'ingresso, avvisare la mattina chi non ha timbrato, dare al responsabile un quadro mensile dei ritardi non comunicati.

**Architecture:** tabelle nuove chiuse a tutti tranne al server; calcolo dei ritardi in funzioni pure in `src/lib/timbrature/`; un giro ogni 5 minuti che usa le notifiche esistenti. Tutto nasce **spento** per ogni sede.

**Tech Stack:** Next.js 16.3 (leggere `node_modules/next/dist/docs/` prima di scrivere), React 19, Supabase, `node:crypto`, `exceljs`, `qrcode` e `jsqr` (già in `package.json`).

**Spec:** `docs/superpowers/specs/2026-12-16-timbrature-insegnanti-design.md`

**Esecuzione:** codice scritto da agenti Sonnet 5.5, controllo di ogni compito con agenti Opus, revisione finale della sessione principale (scelta del titolare del 2026-12-16).

## Global Constraints

- Lingua di codice, commenti, log e testi: **italiano**. Il repository è **pubblico**: mai nomi veri, indirizzi, uuid di sede, chiavi.
- Route: `withRoute('gruppo/route:METODO', …)`, poi gate, poi `zod` (`parseBody`/`parseQuery` da `@/lib/validation/http`). Il gate viene prima di leggere il corpo. Errori con `{ error, codice }`.
- PostgREST non lancia: controllare sempre `{ error }`. Letture che possono superare **1.000 righe** passano da `src/lib/db/leggi-a-blocchi.ts`.
- Log solo con `@/lib/logging/logger`: successo, rifiuti ed errori; solo uuid, numeri e motivi da elenco. **Mai il codice, mai il segreto, mai nomi.** Nessun `catch` muto.
- Ora di Roma solo da `src/lib/format/confini-giorno.ts` (`istanteCivile`) e `src/i18n/config.ts` (`dataCivile`). Mai `new Date().getHours()`.
- Le tabelle nuove **mancano** nel database della CI e in produzione fino al merge: tabella o funzione assente (`PGRST205`, `PGRST202`, `42P01`, `42883`, `42703`, `PGRST204`) = funzione spenta, mai 500.
- Testi in `messages/it/timbrature.json` e `messages/en/timbrature.json`, stesse chiavi nei due file.
- Nessun uuid di sede cablato. Ogni scrittura dichiara la sua sede. `utenti.role` è generata: si legge `ruolo`, non si scrive mai `role`.
- «Insegnante della sede» = ruolo docente del repo (usare le costanti o i predicati esistenti in `src/lib/auth/predicati-ruolo.ts`), `utenti.scuola_id` = sede, `archiviato_il` nullo. `utenti_scuole` contiene solo le sedi **aggiuntive**. Il turno atteso vale nella sede madre; la timbratura vale in qualunque sede.
- Un lock di `__tests__/architecture/` rosso si soddisfa **dichiarando** la cosa nuova con la sua ragione, mai abbassando una soglia o togliendo un controllo.
- Commit con percorsi espliciti (`git commit -m … -- <percorsi>`), mai `git add -A`, mai `git push`, mai `git stash`, mai cambiare ramo. Altri agenti possono lavorare nella stessa cartella su altri file, e un automatismo del Mac può creare commit «auto: lavoro salvato»: non annullarli.

## Review Focus

1. Doppio tocco sul pulsante con rete lenta: una sola timbratura (Task 2 e 4).
2. QR o codice cambiano mentre li si usa: vale anche quello precedente (Task 1).
3. Telefono senza rete alla porta: messaggio chiaro, nessuna timbratura in coda e nessun falso «fatto» (Task 4).
4. Passaggio all'ora legale: il turno resta alle 8 di Roma (Task 1).
5. Orario o tolleranza cambiati a metà mese: i giorni vecchi usano i valori vecchi (Task 1).
6. Una sede con 38 persone in un mese supera le 1.000 timbrature: il quadro non deve perdere righe in silenzio (Task 3).
7. Uscita del giorno prima dimenticata: il mattino dopo si può entrare (Task 2).
8. Entrata dimenticata, e alle 16 si apre l'app: non deve nascere un'entrata alle 16 (Task 4).

## Decisioni sul modello dati (prevalgono su versioni precedenti)

- **Orario base e tolleranza stanno in `timbrature_orari_sede`**, una riga per data di inizio validità. Così cambiarli non ricalcola il passato.
- **La prova finisce con una data** (`prova_fino_al`), non con un interruttore: spegnerlo avrebbe trasformato in giorni «veri» tutti quelli di prova.
- **L'accensione ha una data** (`attiva_dal`): i giorni prima non sono «non timbrati».
- **Il segreto dello schermo sta in una tabella sua** (`timbrature_schermi`): nessuna lettura delle regole può portarselo dietro.

---

### Task 1: Il calcolo, senza database

**Files:**
- Create: `src/lib/timbrature/codice.ts`, `src/lib/timbrature/giornata.ts`, `src/lib/timbrature/riepilogo.ts`
- Test: `__tests__/lib/timbrature/codice.test.ts`, `giornata.test.ts`, `riepilogo.test.ts`

**Interfaces — Produces:**

```ts
// codice.ts
export type Canale = 'qr' | 'cifre'
export const PREFISSO_QR = 'KVT1:'
export function finestraDi(secondi: number, adesso: Date): number            // floor(epoch in secondi / secondi)
export function codiceSchermo(segreto: string, canale: Canale, finestra: number): string
// HMAC-SHA256(segreto, `${canale}:${finestra}`): 'cifre' = 6 cifre con zeri davanti (troncamento dinamico RFC 4226), 'qr' = primi 16 caratteri base64url
export function codiceValido(segreto: string, canale: Canale, codice: string, secondi: number, adesso: Date): boolean
// finestra attuale e precedente, confronto a tempo costante; lunghezza diversa = false, mai eccezione

// giornata.ts
export interface OrarioSede { dal: string; inizio: string; fine: string; giorni: number[]; tolleranzaMin: number }  // giorni ISO 1-6, ore 'HH:MM'
export interface TurnoPersonale { giornoSettimana: number; inizio: string | null; fine: string | null; dal: string; al: string | null }
export interface Turno { inizio: string; fine: string; tolleranzaMin: number }
export interface Timbratura { id: string; verso: 'entrata' | 'uscita'; avvenutaIl: string; metodo: 'qr' | 'cifre' | 'manuale'; scuolaId: string; annullaId: string | null; soloAnnulla: boolean }
export interface Variazione { id: string; tipo: 'entrata_concordata' | 'assenza'; dal: string; al: string; ora: string | null }
export type EsitoDecisione = 'comunicato' | 'non_comunicato'
export interface Decisione { esito: EsitoDecisione; decisaDa: string; decisaIl: string }
export type StatoGiornata = 'riposo' | 'in_attesa' | 'puntuale' | 'ritardo_da_decidere' | 'ritardo_comunicato' | 'ritardo_non_comunicato' | 'assente' | 'non_timbrato'
export interface EsitoGiornata { stato: StatoGiornata; minutiRitardo: number; oraAttesa: string | null; entrata: string | null; uscita: string | null }
export function timbratureValide(righe: Timbratura[]): Timbratura[]           // toglie le sostituite e le righe soloAnnulla, in ordine di ora
export function turnoDelGiorno(orari: OrarioSede[], turni: TurnoPersonale[], giorno: string): Turno | null
export function statoGiornata(p: { giorno: string; turno: Turno | null; timbrature: Timbratura[]; variazioni: Variazione[]; decisioni: Decisione[]; adesso: Date }): EsitoGiornata

// riepilogo.ts
export interface RiepilogoMese { giorniLavorati: number; ritardiNonComunicati: number; minutiNonComunicati: number; ritardiComunicati: number; minutiComunicati: number; daDecidere: number; assenze: number; nonTimbrate: number }
export function riepilogoMese(giornate: Array<EsitoGiornata & { inProva: boolean }>): RiepilogoMese   // i giorni di prova restano fuori
```

Regole:
- `turnoDelGiorno`: orario di sede = quello con `dal` più recente non successivo al giorno; nessuno = `null`. Se il giorno ISO non è in `giorni` e non c'è eccezione = `null`. Eccezione personale valida (giorno della settimana uguale, `dal <= giorno`, `al` nullo o `>= giorno`): vince quella con `dal` più recente; `inizio` nullo = non lavora = `null`. La tolleranza è sempre quella di sede.
- `statoGiornata`: `entrata` = prima entrata valida, `uscita` = ultima uscita valida. I minuti si contano dall'inizio del turno, arrotondati per difetto. `turno` nullo = `riposo`. Puntuale se `minuti < tolleranzaMin`. In ritardo: se c'è almeno una decisione vale quella con `decisaIl` più recente; altrimenti, con entrata concordata e ingresso prima di ora concordata + tolleranza = `ritardo_comunicato`; altrimenti `ritardo_da_decidere`. Senza entrata: assenza del giorno = `assente`; prima di `oraAttesa` + tolleranza = `in_attesa`; dopo = `non_timbrato`. `oraAttesa` = ora concordata se c'è, altrimenti inizio turno. Assenza con timbratura: vince la timbratura.
- `giorniLavorati` = giornate con un'entrata.

- [ ] **Step 1: test prima del codice.** Turno 8:00-16:00, tolleranza 10, ore di Roma:

| Caso | Atteso |
|---|---|
| entrata 08:09:59 | `puntuale` |
| entrata 08:10:00, nessuna decisione | `ritardo_da_decidere`, 10 min |
| entrata 08:17, deciso «non comunicato» | `ritardo_non_comunicato`, 17 min |
| entrata 08:17, «comunicato» e poi «non comunicato» (anche con le righe in ordine inverso) | `ritardo_non_comunicato` |
| concordata 09:00, entrata 08:55 | `ritardo_comunicato`, 55 min |
| concordata 09:00, entrata 09:15 | `ritardo_da_decidere`, 75 min |
| concordata 09:00, entrata 08:55, deciso «non comunicato» | `ritardo_non_comunicato`, 55 min |
| nessuna timbratura, ore 08:09 / 08:10 | `in_attesa` / `non_timbrato` |
| assenza segnata, ma ha timbrato alle 08:00 | `puntuale` |
| entrata delle 08:00 corretta con una riga che la sostituisce alle 08:20 | `ritardo_da_decidere`, 20 min |
| entrata annullata con `soloAnnulla` e nessun'altra, ore 12:00 | `non_timbrato` |
| entrata alle 08:17 del 26/03/2027 e del 29/03/2027 (ora legale dal 28) | stesso stato, 17 min |
| eccezione 9-13 dal giorno 15 | il 14 vale 8-16, il 15 vale 9-13 |
| orario di sede 8:30 dal giorno 15, tolleranza 5 | il 14 vale 8:00 con 10, il 15 vale 8:30 con 5 |
| QR (10 s) emesso alle 08:00:00, usato alle 08:00:19 / 08:00:20 | valido / rifiutato |
| cifre (20 s) emesse alle 08:00:00, usate alle 08:00:39 / 08:00:40 | valide / rifiutate |
| cifre presentate sul canale `qr`, stringa vuota, stringa lunghissima | rifiutate senza eccezioni |
| codice giusto di un altro segreto | rifiutato |
| riepilogo con 2 giorni di prova e 3 veri | contano solo i 3 veri |

- [ ] **Step 2:** `npx vitest run __tests__/lib/timbrature` → rosso per moduli mancanti.
- [ ] **Step 3:** implementare. Niente dipendenze da Supabase o da `next` in questi file.
- [ ] **Step 4:** stesso comando → verde, controllando la riga `Test Files 3 passed`. Poi `npx tsc --noEmit` ed `npx eslint` sui file toccati.
- [ ] **Step 5:** commit.

---

### Task 2: Database

**Files:**
- Create: `supabase/migrations/<date -u +%Y%m%d%H%M%S>_timbrature_insegnanti.sql`
- Test: `__tests__/db/timbrature.test.ts` (PGlite, come gli altri test di `__tests__/db/`)
- Modify: ogni lock che chiede di dichiarare una tabella, una funzione o una migrazione nuova (`__tests__/architecture/soglia-fotografia.ts` `MIGRAZIONI_ATTESE_AL_MERGE`, `src/lib/personale/tracce-docente-voci.ts`, e quelli che diventano rossi)

**Interfaces — Produces** (nomi esatti):

| Tabella | Colonne |
|---|---|
| `timbrature_regole` | `scuola_id` pk → schools, `attiva` bool false, `attiva_dal` date, `prova_fino_al` date, `qr_secondi` smallint 10, `cifre_secondi` smallint 20 (CHECK fra 5 e 60), `responsabile_id` → utenti, `aggiornata_da` → utenti, `aggiornata_il` |
| `timbrature_orari_sede` | `id`, `scuola_id`, `dal` date, `inizio` time 08:00, `fine` time 16:00, `giorni` smallint[] {1,2,3,4,5}, `tolleranza_min` smallint 10 (0-60), `creato_da`, `creato_il`; unico (`scuola_id`,`dal`); `fine > inizio` |
| `timbrature_schermi` | `scuola_id` pk, `impronta` text unico, `segreto` text, `abbinato_da`, `abbinato_il`, `visto_il` |
| `turni_personale` | `id`, `utente_id`, `scuola_id`, `giorno_settimana` 1-6, `inizio`, `fine` (entrambi nulli o entrambi presenti con `fine > inizio`), `dal`, `al` (`>= dal`), `creato_da`, `creato_il` |
| `timbrature_personale` | `id`, `utente_id`, `scuola_id`, `verso` (entrata, uscita), `avvenuta_il` timestamptz, `metodo` (qr, cifre, manuale), `registrata_da`, `registrata_il`, `motivo` (dimenticata, telefono_non_disponibile, senza_rete, schermo_spento, errore_di_timbratura), `annulla_id` unico → stessa tabella, `solo_annulla` bool false |
| `variazioni_personale` | `id`, `utente_id`, `scuola_id`, `tipo` (entrata_concordata, assenza), `dal`, `al` (`>= dal`), `ora` (obbligatoria solo per entrata_concordata), `registrata_da`, `registrata_il`, `annullata_da`, `annullata_il` |
| `ritardi_decisioni` | `id`, `utente_id`, `scuola_id`, `giorno`, `esito` (comunicato, non_comunicato), `decisa_da`, `decisa_il` |
| `timbrature_chiusure` | `id`, `scuola_id`, `dal`, `al` (`>= dal`), `creata_da`, `creata_il` |
| `informative_personale_viste` | `utente_id`, `versione`, `vista_il`; pk (`utente_id`,`versione`) |

- `metodo` manuale se e solo se `registrata_da` e `motivo` sono presenti; `solo_annulla` richiede `annulla_id`.
- RLS attiva senza policy, tutti i privilegi tolti ad `anon` e `authenticated`. Ogni chiave esterna ha il suo indice. Indici (`utente_id`,`avvenuta_il`) e (`scuola_id`,`avvenuta_il`).
- `timbrature_personale` e `ritardi_decisioni`: un trigger rifiuta ogni modifica di riga; la cancellazione passa solo per righe più vecchie di 12 mesi, o della sede di prova secondo la convenzione già usata da `demo_ripristina`. **Nessun interruttore di sessione** per scavalcarlo.
- Chiavi verso `utenti` senza cascata: chi ha timbrature si archivia, non si elimina. Controllare `src/lib/gdpr/` e il percorso di eliminazione del personale: devono continuare a dare un esito previsto, non un 500.
- `timbratura_registra(p_utente uuid, p_scuola uuid, p_verso text, p_metodo text)`, che restituisce una riga `(id uuid, avvenuta_il timestamptz, gia_registrata boolean)`: blocco consultivo di transazione per persona; guarda l'ultima timbratura **valida** della persona nel giorno di Roma; stesso verso entro 2 minuti = riga esistente con `gia_registrata` vero; stesso verso più tardi = eccezione `GIA_TIMBRATO`; altrimenti inserisce con l'ora del server. `SECURITY DEFINER`, `search_path` fisso, esecuzione concessa solo a `service_role`.
- `timbrature_pulizia()`, che restituisce `jsonb`: toglie timbrature, decisioni e variazioni oltre 12 mesi (variazioni secondo `al`), rispettando il legame `annulla_id`; scrive in `app_log` quante ne ha tolte. La programmazione sta nel Task 7.

- [ ] **Step 1:** test: doppia chiamata = 1 riga; entrata, uscita, rientro = 3 righe; stesso verso dopo 5 minuti = `GIA_TIMBRATO`; uscita dimenticata ieri = oggi si entra; modifica di riga rifiutata; cancellazione di una riga recente rifiutata; correzione con `annulla_id` lascia leggibile l'originale; seconda correzione della stessa riga rifiutata; `anon` e `authenticated` senza privilegi; pulizia: 13 mesi fa sparisce, 11 resta; manuale senza motivo rifiutata.
- [ ] **Step 2:** rosso. **Step 3:** migrazione. **Step 4:** `npx vitest run __tests__/db/timbrature.test.ts __tests__/architecture` verde.
- [ ] **Step 5:** commit.

---

### Task 3: Lettura dei dati, accessi e schermo all'ingresso

**Files:**
- Create: `src/lib/timbrature/dati.ts`, `src/lib/timbrature/accesso.ts`, `src/lib/timbrature/schermo.ts`
- Create: `src/app/api/schermo/codice/route.ts` (GET), `src/app/api/admin/timbrature/schermo/route.ts` (POST abbina, DELETE scollega)
- Create: `src/app/schermo/page.tsx` e il suo componente client
- Modify: `src/lib/auth/middleware-rules.ts` (`PUBLIC_PREFIXES`), `__tests__/architecture/gate-coverage.test.ts` (`PUBBLICHE` e tetto), `messages/{it,en}/timbrature.json` (chiave `schermo`)
- Test: `__tests__/lib/timbrature/dati.test.ts`, `__tests__/api/schermo-codice.test.ts`, `__tests__/api/admin-timbrature-schermo.test.ts`, `__tests__/ui/schermo-timbrature.test.tsx`

**Interfaces — Consumes:** Task 1 (tipi, `codiceSchermo`, `codiceValido`, `finestraDi`, `statoGiornata`, `turnoDelGiorno`), Task 2 (tabelle).

**Produces:**

```ts
// dati.ts
export type Esito<T> = { ok: true; data: T } | { ok: false; motivo: 'funzione-assente' | 'errore'; error: unknown }
export interface RegoleSede { scuolaId: string; attiva: boolean; attivaDal: string | null; provaFinoAl: string | null; qrSecondi: number; cifreSecondi: number; responsabileId: string | null }
export function inProva(regole: RegoleSede, giorno: string): boolean          // provaFinoAl nullo = ancora in prova
export async function leggiRegole(db: SupabaseClient, scuolaIds?: string[]): Promise<Esito<RegoleSede[]>>
export interface PersonaSede { utenteId: string; nome: string; cognome: string; scuolaId: string; dal: string; al: string | null }
export async function personaleSede(db: SupabaseClient, scuolaId: string): Promise<Esito<PersonaSede[]>>
export interface GiornataPersona extends EsitoGiornata { utenteId: string; giorno: string; inProva: boolean; chiusura: boolean; turno: Turno | null; timbrature: Timbratura[]; variazione: Variazione | null; decisione: Decisione | null }
export async function leggiGiornate(db: SupabaseClient, p: { regole: RegoleSede; dal: string; al: string; utenteIds?: string[]; adesso: Date }): Promise<Esito<GiornataPersona[]>>
// accesso.ts
export function eResponsabile(regole: RegoleSede, utenteId: string): boolean
// schermo.ts
export const COOKIE_SCHERMO = 'kv_schermo'
export async function verificaCodice(db: SupabaseClient, p: { canale: Canale; codice: string; sedeMadre: string; adesso: Date }): Promise<Esito<{ scuolaId: string } | null>>  // prima la sede madre, poi le altre attive
```

- `leggiGiornate` legge le timbrature **per persona, in qualunque sede**, a blocchi; salta i giorni prima di `attivaDal`, prima della creazione dell'utente e dopo la sua archiviazione; una chiusura rende `turno` nullo.
- Abbinamento: solo direzione o segreteria **di quella sede**. Crea una credenziale casuale di 32 byte, mette in `timbrature_schermi` la sola impronta SHA-256 e un segreto HMAC nuovo, e la restituisce in un cookie `httpOnly`, `secure`, `sameSite=strict`, `path=/`, un anno. Un nuovo abbinamento sostituisce il precedente. Modello: `src/lib/crm/ai/token.ts`.
- `GET /api/schermo/codice` (cookie, niente sessione, tetto di richieste): `{ sede, qr, cifre, qrScadeTraMs, cifreScadeTraMs, oraServer }`, `Cache-Control: no-store`. Senza cookie valido 401; sede spenta 409 `TIMBRATURE_SPENTE`. Non restituisce mai il segreto né valori futuri. Aggiorna `visto_il` al massimo una volta al minuto. Viene chiamata ogni 10 secondi: **nessuna riga di log per ogni successo**.
- Pagina `/schermo`: nome della sede, ora, QR grande (disegnato con `qrcode`, import dinamico), sotto le 6 cifre ben leggibili da due metri, tempo rimasto di ciascuno. Richiede i valori quando scade il primo dei due. Senza rete o con errore **nasconde** QR e cifre e mostra «Codice non disponibile, avvisa la segreteria»; riprova da sola. Fra le 20 e le 6 di Roma chiede ogni 5 minuti e mostra «Fuori orario». Se il browser lo permette tiene acceso lo schermo (Wake Lock).

- [ ] Test: `leggiGiornate` con più di 1.000 timbrature non ne perde; tabella assente = `funzione-assente`; timbratura in un'altra sede conta; senza cookie 401; nuovo abbinamento revoca il vecchio; la risposta non contiene il segreto; segreteria di un'altra sede 403; codice della seconda sede riconosciuto con la sede giusta; schermo senza rete nasconde il codice.
- [ ] Implementare, verde, commit.

---

### Task 4: L'insegnante timbra

**Files:**
- Create: `src/app/api/teacher/timbrature/route.ts` (GET mese, POST), `src/app/api/teacher/timbrature/oggi/route.ts` (GET), `src/app/api/teacher/timbrature/informativa/route.ts` (POST)
- Create: `src/lib/timbrature/informativa.ts`, `src/components/features/teacher/SchedaTimbratura.tsx`, `src/app/(dashboard)/teacher/timbrature/page.tsx`
- Modify: `src/app/(dashboard)/teacher/page.tsx` (sotto `HeroCard`, accanto ad `AvvisoNotificheDocente`), `TeacherBottomNav.tsx`, `messages/{it,en}/timbrature.json` (chiave `insegnante`)
- Test: `__tests__/api/teacher-timbrature.test.ts`, `__tests__/ui/scheda-timbratura.test.tsx`

**Interfaces — Consumes:** Task 1, Task 3 (`leggiRegole`, `leggiGiornate`, `verificaCodice`), Task 8 (`LettoreQr`).

**Produces:**
- `GET oggi` → `{ attiva: false }` oppure `{ attiva: true, inProva, informativa: { versione, vista }, turno, prossimo: 'entrata' | 'uscita' | null, entrataMancante: boolean, timbrature: [{ verso, avvenutaIl, sedeNome }] }`.
  `prossimo`: nessuna timbratura = `entrata`; nessuna timbratura ma il turno è già finito = `uscita` con `entrataMancante: true`; ultima = entrata → `uscita`; ultima = uscita → `entrata` prima della fine del turno, `null` dopo.
- `POST` `{ verso, canale, codice }` → 201 `{ id, verso, avvenutaIl, sedeNome, giaRegistrata }`.
- `GET ?mese=YYYY-MM` → `{ giornate, riepilogo }` **solo della persona in sessione**.

- L'informativa ha una versione (`VERSIONE_INFORMATIVA = '2026-12'` in `src/lib/timbrature/informativa.ts`) e il testo sta nei messaggi. Senza presa visione il POST dà 409 `INFORMATIVA_DA_LEGGERE`.
- Un pulsante alla volta. Apre il lettore QR, con sotto «Scrivi il codice»; a lettore non disponibile mostra direttamente le 6 caselle. Nessun'altra azione, nessuna comunicazione.
- Il pulsante si blocca mentre la richiesta è in volo. Senza rete: «Non sei in rete, la timbratura non è stata registrata». Mai mettere in coda.
- `rateLimit('timbratura:' + userId, { limit: 5, windowMs: 60_000 })`, poi 429.
- La pagina del mese è in sola lettura e dice che gli errori li corregge la segreteria.

- [ ] Test route: codice giusto 201; scaduto 422 `CODICE_NON_VALIDO`; sesto tentativo 429; genitore 403; sede spenta 409; senza informativa 409; un'ora mandata dal telefono viene ignorata; `GIA_TIMBRATO` 409; tabella assente = `{ attiva: false }`; il mese di un'altra persona non si può chiedere.
- [ ] Test scheda: sede spenta = non compare; entrata, uscita, giornata completa, entrata mancante, informativa, senza rete, doppio tocco = una richiesta.
- [ ] Implementare, verde, commit.

---

### Task 5: Le route della segreteria e del responsabile

**Files:**
- Create: `src/app/api/admin/timbrature/{giorno,decisione,variazioni,manuale,turni,chiusure,regole,mese,esporta}/route.ts`, `src/lib/timbrature/esporta.ts`
- Test: `__tests__/api/admin-timbrature-*.test.ts`, `__tests__/lib/timbrature/esporta.test.ts`
- Modify: i contatori di `isolamento-sede-coverage` e gli altri lock che diventano rossi

**Interfaces — Consumes:** Task 1, Task 3. **Produces** (tutte con `scuola_id`, verificata contro le sedi dell'utente):

| Route | Chi | Contratto |
|---|---|---|
| `GET giorno?giorno=` | segreteria, direzione | `{ attiva, inProva, chiusura, schermo: { abbinato, vistoIl }, daDecidere, persone: [{ utenteId, nome, cognome, stato, minutiRitardo, oraAttesa, turno, timbrature: [{ id, verso, avvenutaIl, metodo, sedeNome }], decisione, variazione }] }`, dove `decisione` è nulla o `{ esito, decisaDaNome, decisaIl }` |
| `POST decisione` | segreteria, direzione | `{ utente_id, giorno, esito }` → 201; giornata non in ritardo 409 `GIORNATA_NON_IN_RITARDO` |
| `POST variazioni` · `DELETE variazioni?id=` | segreteria, direzione | `{ utente_id, tipo, dal, al, ora? }` → 201; entrata concordata solo da oggi in poi, un giorno solo, `ora` dopo l'inizio del turno; il metodo `DELETE` scrive `annullata_il`, non toglie la riga |
| `POST manuale` | segreteria, direzione | `{ utente_id, giorno, ora, verso, motivo, sostituisce_id? }` oppure `{ sostituisce_id, solo_annulla: true, motivo }` → 201; non nel futuro, non oltre 60 giorni fa |
| `GET/POST/PATCH turni` | segreteria, direzione | eccezioni per persona; `PATCH { id, al }` la chiude |
| `GET/POST/DELETE chiusure` | segreteria, direzione | `{ dal, al }` |
| `GET regole` | segreteria, direzione | regole, orari, responsabile (nome), mai il segreto |
| `PUT regole` | solo direzione | `{ attiva?, prova_fino_al?, qr_secondi?, cifre_secondi?, orario?: { dal, inizio, fine, giorni, tolleranza_min } }`; `orario.dal` da oggi in poi; accendere scrive `attiva_dal` = oggi e, se manca, la prima riga di orario. `responsabile_id` lo cambia solo il responsabile in carica, o la direzione se è vuoto (403 `SOLO_RESPONSABILE`); deve essere una persona della direzione |
| `GET mese?mese=` · `GET esporta?mese=` | **solo il responsabile** | `{ persone: [{ utenteId, nome, cognome, riepilogo, giornate }] }`; Excel con tre fogli: «Timbrature» (grezze, comprese le sostituite), «Turni e decisioni», «Risultato» |

- Ogni persona indicata deve appartenere alla sede (403 altrimenti). Ogni scrittura porta la firma di chi la fa, presa dalla sessione.
- L'Excel deve bastare a rifare i conti senza il programma: ore di Roma, turno e tolleranza del giorno, variazioni, tutte le decisioni con data. Nessuna formula dalle stringhe dei nomi (celle come testo).

- [ ] Test: segreteria 403 su `mese` ed `esporta`; altro account di direzione 403; segreteria di un'altra sede 403; persona di un'altra sede 403; manuale senza motivo 400; insegnante 403 ovunque; decisione su giornata puntuale 409; segreteria 403 su `PUT regole`; responsabile cambiato da altri 403; il nome che comincia con `=` non diventa formula; Excel riletto e ricalcolato a mano dà lo stesso risultato.
- [ ] Implementare, verde, commit.

---

### Task 6: La pagina della segreteria

**Files:**
- Create: `src/app/(dashboard)/admin/timbrature/page.tsx`, componenti in `src/components/features/admin/timbrature/`
- Modify: `src/components/features/admin/admin-nav-config.ts` (gruppo Segreteria), `messages/{it,en}/timbrature.json` (chiave `admin`)
- Test: `__tests__/ui/admin-timbrature-*.test.tsx`, `__tests__/ui/admin-nav-config.test.ts`

**Interfaces — Consumes:** Task 5 (contratti), Task 3 (`POST`/`DELETE schermo`).

- Quattro schede: **Giorno**, **Orari e chiusure**, **Schermo e regole**, **Quadro mensile** (visibile solo al responsabile). Stesso aspetto delle altre pagine admin, usabile da telefono.
- **Giorno** si apre su oggi; `?sede=` e `?giorno=` la aprono dalla notifica. In alto quanti ritardi restano da decidere. Per ogni ritardo: ora d'ingresso, minuti, «Comunicato» e «Non comunicato», con chi e quando ha deciso. Ogni timbratura mostra il metodo (QR, codice, a mano). Da ogni riga: «Entrata concordata», «Assente», «Inserisci a mano», «Annulla timbratura».
- Con la prova in corso un avviso fisso dice che quei giorni non contano nei totali.
- «Usa questo computer come schermo» spiega cosa succede, abbina e apre `/schermo`. Accendere la sede chiede conferma e ricorda l'informativa.

- [ ] Test: decisione inviata e riga aggiornata; scheda mensile assente per chi non è responsabile; errore del server mostrato e nessun falso successo; apertura dal link con sede e giorno.
- [ ] Implementare, verde, commit.

---

### Task 7: L'avviso del mattino

**Files:**
- Create: `src/lib/timbrature/controllo.ts`, `src/app/api/timbrature/controllo/cron/route.ts`, `supabase/migrations/<date -u>_timbrature_cron.sql`
- Modify: `src/lib/notifiche/tipi.ts`, `TIPI_PUSH_STAFF` in `src/lib/push/dispatch.ts`, `CHIAMANTI_CRON` nel lock `cron-max-duration`, elenco «a coda vuota» di `salute_cron_esiti()` (copia intera della versione di `20261210194105_galleria_programmata_cron.sql`)
- Test: `__tests__/lib/timbrature/controllo.test.ts`, `__tests__/api/timbrature-controllo-cron.test.ts`, `__tests__/lib/timbrature-tick-sql.test.ts`

**Interfaces — Consumes:** Task 1, Task 2 (`timbrature_pulizia`), Task 3. **Produces:** `eseguiControlloTimbrature(db: SupabaseClient, adesso: Date): Promise<{ ok: boolean; sedi: number; avvisi: number; promemoria: number }>`.

- `timbrature_controllo_tick()` ogni 5 minuti: chiama il server solo se una sede attiva non è chiusa e a Roma sono fra le 6:30 e le 19:30 di un giorno da lunedì a sabato. `timbrature_pulizia()` una volta al giorno, direttamente da `pg_cron`.
- Per ogni sede attiva e aperta, dati letti con `leggiGiornate` di oggi:
  1. Da 15 minuti prima del primo turno alla fine dell'ultimo: schermo mai abbinato o non visto da più di 3 minuti → `timbrature_schermo_spento` allo staff, e **nessun messaggio sulle persone** in questo giro.
  2. Da inizio turno + 5: almeno 3 attese e **nessuna** ha timbrato → niente promemoria; a inizio turno + tolleranza un solo avviso `timbrature_nessuna`.
  3. Inizio turno + 5: `timbrature_promemoria` a chi è attesa a quell'ora e non ha timbrato. Fine turno + 15: promemoria per l'uscita a chi è entrata e non è uscita.
  4. `oraAttesa` + tolleranza: un avviso `timbrature_non_timbrate` allo staff per ogni `oraAttesa`, con il **numero** e la sede, link `/admin/timbrature?sede=…&giorno=…`.
- Ogni messaggio parte al massimo entro 60 minuti dal suo momento: accendere la sede alle 14 non manda gli avvisi delle 8. Se le persone rimaste senza timbratura diventano zero prima del giro, niente avviso.
- Staff = responsabile + `staffScuola(db, sede, ['segreteria'])`. `notificaEvento` con `bufferMin: 0` e `chiaveDedup` `timbrature:<tipo>:<sede>:<giorno>:<ora>:<utente>`, poi `eseguiDispatch`. `prendiPresaCron` per non sovrapporsi. Battito nel log a ogni giro.

- [ ] Test con orologio finto: 08:04 niente; 08:05 promemoria; 08:10 avviso; secondo giro = nessun doppione; giro saltato e ripreso alle 08:15 = avviso; schermo spento = un avviso e zero sulle persone; nessuna timbratura con 3 attese = un avviso solo; chiusura = niente; entrata concordata alle 9 = niente alle 8:10, avviso alle 9:10; assente = niente; nessun nome in titolo e corpo; tabella assente = giro vuoto con esito ok.
- [ ] Implementare, verde, commit.

---

### Task 8: Il lettore QR e l'app Android 1.3

**Files:**
- Create: `src/components/features/teacher/LettoreQr.tsx`, `messages/it/timbrature.json`, `messages/en/timbrature.json` (chiave `lettore`), namespace registrato dove il repo registra gli altri (`src/i18n/request.ts` e i tipi)
- Modify: `android/app/src/main/AndroidManifest.xml`, `android/app/build.gradle` (`versionCode 5`, `versionName "1.3"`), `__tests__/architecture/native-privacy-lock.test.ts` e i lock collegati
- Test: `__tests__/ui/lettore-qr.test.tsx`

**Interfaces — Produces:**

```tsx
export type MotivoNonDisponibile = 'negato' | 'assente' | 'non_supportato' | 'errore'
export function LettoreQr(p: { attivo: boolean; onCodice: (codice: string) => void; onNonDisponibile: (motivo: MotivoNonDisponibile) => void }): JSX.Element
```

- Chiede la fotocamera (posteriore) **solo quando `attivo` diventa vero**, cioè dopo il tocco. Legge con `jsqr` (import dinamico) circa 8 fotogrammi al secondo, ridotti a 640 px di lato massimo. Accetta solo `KVT1:` + 16 caratteri base64url, restituisce i 16 caratteri una volta sola, poi si ferma. Spegne la fotocamera allo smontaggio, quando `attivo` torna falso e quando l'app va in secondo piano. Nessuna immagine salvata o inviata.
- `uses-permission android.permission.CAMERA` e `uses-feature android.hardware.camera` (e `autofocus`) con `required="false"`.
- **Regressione foto su Android:** con il permesso dichiarato Capacitor cambia strada (`BridgeWebChromeClient.isMediaCaptureSupported`, `LegacyCameraFlow`): se la persona nega, lo scatto torna vuoto in silenzio. Trovare i punti dell'app che aprono la fotocamera o un `input capture`, e far comparire una spiegazione con il modo di riattivarla.
- `VERSIONE_MINIMA_PERSONALE` **non si tocca** in questo lavoro: si alza solo quando la 1.3 è visibile sul Play Store.

- [ ] Test lettore: permesso negato, fotocamera assente, API assente, QR estraneo ignorato, QR giusto consegnato una volta, tracce fermate allo smontaggio.
- [ ] Implementare, verde, commit. Poi prova sull'emulatore Android con una build di prova: lettura e foto, con permesso concesso, negato e revocato.

---

### Task 9: Chiusura

**Files:** `docs/privacy/timbrature-informativa-personale.md`, `docs/privacy/timbrature-valutazione-impatto.md`, `e2e/timbrature.spec.ts`, `PRD REGISTRO ELETTRONICO.md`, `docs/superpowers/simulazione/anno-intero-demo.md` se serve

- [ ] Informativa (cosa si registra, perché, chi lo vede, per quanto, niente GPS né immagini, uso del telefono facoltativo, i dati alimentano il quadro dei ritardi) e valutazione d'impatto breve, segnate «bozza da confermare con la consulente del lavoro».
- [ ] `demo_ripristina` copre le tabelle nuove, o lo dichiara chi le esclude.
- [ ] E2E: abbina lo schermo, timbra in ritardo, la segreteria segna «non comunicato». Se nel database della CI le tabelle mancano, la prova verifica che la scheda non compaia e che niente risponda 500.
- [ ] PRD: changelog datato e tabella di stato 🟡.
- [ ] Gate: `npx eslint . --max-warnings 0`, `npx tsc --noEmit`, `npx vitest run`, `npm run build`.
- [ ] Revisione finale, PR, **sì scritto del titolare** al merge. Dopo il rilascio: PR di pulizia (fotografie del database, `JOB_CRON`, PRD ✅).
