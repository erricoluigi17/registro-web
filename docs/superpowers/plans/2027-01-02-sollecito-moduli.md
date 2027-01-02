# Sollecito vero dal semaforo dei consensi · Piano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** la campanella del semaforo consensi (`/teacher/modulistica`) manda davvero ai genitori una notifica, e dice la verità sull'esito.

**Architecture:** una rotta nuova, `POST /api/teacher/modulistica/sollecito`, controlla chi chiede, il bambino e il modulo, poi accoda con `enqueueNotifiche`. Il dispatcher che gira già ogni 5 minuti spedisce la push; la riga resta nella campanella del genitore. Nessuna migrazione, nessuna libreria, nessuna email.

**Tech Stack:** Next.js 16, zod, Supabase, next-intl, vitest 4.

**Spec:** la sezione «Progetto» qui sotto.

## Progetto

**Oggi.** Il pulsante chiama solo `onToast(t('modulisticaSollecitoInviato'))`: nessuna richiesta parte. Il promemoria automatico (`notifiche/promemoria`) copre gli avvisi con `form_model_id` (`form_submissions`), non i moduli del semaforo (`forms_templates` / `forms_submissions`): per questi non esiste alcun sollecito.

**Strade valutate**

| Strada | Pro | Contro |
|---|---|---|
| **Notifica nell'app (scelta proposta)** | usa il motore che c'è, costo zero, arriva entro circa 5 minuti | non raggiunge chi non ha un account |
| Notifica più email | raggiunge anche chi non apre l'app | consuma la quota email, serve un testo e un tetto |
| Messaggio in chat | il genitore può rispondere | riempie le chat delle insegnanti |

**Regole**

- Destinatari: tutti i genitori del bambino con un account.
- Al massimo **un sollecito al giorno** per genitore, modulo e bambino (giorno di Roma).
- Un modulo scaduto **si può sollecitare**: oggi i genitori possono firmare anche dopo la scadenza, e lo fanno.
- Il tocco della notifica apre `/parent/modulistica`.
- Tipo nuovo `modulo_sollecito`, non `modulo_promemoria`: quell'interruttore dice «Sollecito automatico dopo i giorni impostati», e chi lo spegne non deve spegnere anche questo senza saperlo.
- Fuori dal lavoro: email, «sollecita tutti», storico dei solleciti a schermo.

## Global Constraints

- Testi a schermo in `messages/it` e `messages/en`; mai `console.*`; rotta in `withRoute`; corpo validato con `zod`.
- Nei log solo uuid, conteggi ed esiti: mai nomi, mai il titolo del modulo.
- `{ error }` di PostgREST sempre controllato. Un guasto non diventa mai «inviato».
- Repository pubblico: nei test solo nomi inventati.
- PRD aggiornato nella stessa PR. Unione solo dopo il sì scritto del titolare, con i controlli verdi.

## Review Focus

- Doppio tocco, o due insegnanti sullo stesso bambino: una sola notifica, il secondo legge «già sollecitato oggi».
- Il genitore firma mentre l'elenco è aperto: nessuna notifica, l'elenco si aggiorna.
- Nessun genitore con account: lo si dice, non si finge l'invio.
- Modulo di un'altra sede o di un'altra classe: rifiutato, il titolo non arriva a chi non c'entra.
- Interruttore della sede spento: lo si dice all'insegnante.

---

### Task 1: il tipo di notifica

**Files:**
- Modify: `src/lib/notifiche/tipi.ts`, `messages/it/etichette.json`, `messages/en/etichette.json`
- Test: `__tests__/lib/modulo-sollecito-tipo.test.ts`

**Interfaces:**
- Produces: `TIPI_NOTIFICA.modulo_sollecito`, gruppo `genitore`.

- [ ] **Step 1: test rosso.** `TIPI_NOTIFICA.modulo_sollecito.gruppo` è `'genitore'`; `tipoCanonico('modulo_sollecito')` è `'modulo_sollecito'`; le chiavi `notifica_modulo_sollecito_label` e `_desc` esistono e non sono vuote in it ed en.
- [ ] **Step 2:** `npx vitest run __tests__/lib/modulo-sollecito-tipo.test.ts` → FAIL.
- [ ] **Step 3: aggiungere il tipo e i testi.**
  - it: «Sollecito di un modulo» / «Quando la scuola ti ricorda un modulo ancora da firmare»
  - en: «Form reminder from school» / «When the school reminds you of a form still to be signed»
- [ ] **Step 4:** stesso comando → PASS. Commit `feat(modulistica): tipo di notifica del sollecito`.

### Task 2: la rotta

**Files:**
- Create: `src/app/api/teacher/modulistica/sollecito/route.ts`
- Test: `__tests__/api/teacher-modulistica-sollecito.test.ts`
- Modify: gli elenchi dei lucchetti in `__tests__/architecture/` che chiedono di classificare la rotta nuova

**Interfaces:**
- Consumes: `modulo_sollecito` (Task 1); `requireDocente`, `assertAlunnoScrivibile`, `getGenitoriDiAlunno`, `isNotificaAbilitata`, `enqueueNotifiche`, `dataCivile`, `STATI_CON_CANALE_FAMIGLIA`.
- Produces: `POST` con corpo `{ form_id: uuid, student_id: uuid }` → `200 { esito: EsitoSollecito }`, con `export type EsitoSollecito = 'inviato' | 'gia_inviato' | 'gia_firmato' | 'senza_account' | 'notifiche_spente'` in `src/lib/modulistica/esito-sollecito.ts`.

Ordine dei controlli:

1. `requireDocente`, poi `zod` (400 se non sono uuid), poi `assertAlunnoScrivibile` prima di ogni altra lettura.
2. Lettura del bambino (`nome, section_id, scuola_id, classe_sezione, stato`). Stato fuori da `STATI_CON_CANALE_FAMIGLIA` (ritirato, in arrivo) → 404; un bambino sospeso resta sollecitabile.
3. Lettura del modulo. Deve avere la stessa `scuola_id` e contenere la sezione (`target_section_ids`; se vuoto, il nome in `target_classes`) → altrimenti 404.
4. Esiste una risposta `is_signed` per modulo e bambino → `gia_firmato`.
5. `isNotificaAbilitata('modulo_sollecito', scuola_id)` falso → `notifiche_spente`.
6. Genitori vuoti → `senza_account`.
7. Chiave `modulo_sollecito:${form_id}:${student_id}:${uid}:${oggi}`. Se tutte le chiavi sono già in `notifiche` → `gia_inviato`.
8. `enqueueNotifiche` con `bufferMin: 0`, `entitaTipo: 'forms_templates'`, `entitaId: form_id`, `destinatario: 'genitore'`, `link: '/parent/modulistica'`. Ritorna `false` → 500, altrimenti `inviato`.

Testi: titolo «Modulo da firmare»; corpo «Il modulo «{titolo}» per {nome} è ancora da firmare.» (senza nome: «per tuo figlio»).

- [ ] **Step 1: test rossi**, uno per riga: i cinque esiti; 403 per un bambino di un'altra sede senza nessuna lettura del modulo; 404 per modulo di un'altra sede, di un'altra classe, bambino ritirato o in arrivo; bambino sospeso → `inviato`; modulo scaduto → `inviato`; due genitori → due righe con chiavi diverse; seconda chiamata → `gia_inviato` e nessuna riga nuova; un fratello con lo stesso modulo → `inviato`; errore nella lettura delle firme o nell'accodamento → 500 e mai `inviato`; uuid malformato → 400.
- [ ] **Step 2:** `npx vitest run __tests__/api/teacher-modulistica-sollecito.test.ts` → FAIL (rotta assente).
- [ ] **Step 3: scrivere la rotta**, con `logEvento('modulistica', 'info', { operazione: 'teacher/modulistica/sollecito:POST', esito, n })` per ogni esito, anche quello riuscito, e `logErrore` sui guasti.
- [ ] **Step 4:** stesso comando → PASS; poi `npx vitest run __tests__/architecture` → PASS, classificando la rotta dove un lucchetto lo chiede, senza abbassare soglie.
- [ ] **Step 5:** commit `feat(modulistica): il sollecito parte davvero`.

### Task 3: il pulsante

**Files:**
- Modify: `src/components/features/teacher/PannelloSemaforo.tsx:251-262`, `messages/it/teacherServizi.json`, `messages/en/teacherServizi.json`, `__tests__/components/marchio/avvisi-schermate.test.tsx`
- Test: `__tests__/components/semaforo-sollecito.test.tsx`

**Interfaces:**
- Consumes: la rotta e `EsitoSollecito` (Task 2).

Esiti a schermo (avviso, tono):

| Esito | Testo italiano | Tono |
|---|---|---|
| `inviato` | Sollecito inviato ai genitori di {nome} | `fatto` |
| `gia_inviato` | I genitori di {nome} sono già stati sollecitati oggi | `nota` |
| `gia_firmato` | Il modulo di {nome} è già firmato | `nota`, e l'elenco si ricarica |
| `senza_account` | I genitori di {nome} non hanno ancora un account: avvisali a voce | `errore` |
| `notifiche_spente` | La scuola ha spento questi solleciti nelle impostazioni | `errore` |
| ogni altro caso | Sollecito non inviato. Riprova | `errore` |

- [ ] **Step 1: test rossi.** Il tocco fa una sola `POST` con `form_id` e `student_id`; l'avviso riuscito compare **solo dopo** la risposta `inviato`; una prova per ogni riga della tabella; rete staccata → «Sollecito non inviato»; durante l'attesa il pulsante di quel bambino è disabilitato con `Puntini`, gli altri restano attivi.
- [ ] **Step 2:** `npx vitest run __tests__/components/semaforo-sollecito.test.tsx` → FAIL.
- [ ] **Step 3: collegare il pulsante** con `inviaSollecito(alunno: RigaSemaforo): Promise<void>` e lo stato `inInvio: ReadonlySet<string>`; `logClient` su ogni guasto. Dopo `inviato` o `gia_inviato` la campanella di quel bambino resta disabilitata finché il pannello è aperto su quel modulo.
- [ ] **Step 4:** stesso comando più `avvisi-schermate.test.tsx` → PASS. Commit `feat(modulistica): la campanella dice l'esito vero`.

### Task 4: PRD e controlli

- [ ] **Step 1:** nel PRD la voce datata del sollecito, e la riga delle rotelline (#359) da 🟡 a ✅.
- [ ] **Step 2:** `npx eslint . --max-warnings 0`, `tsc --noEmit`, `npx vitest run`, `npm run build` → tutti verdi.
- [ ] **Step 3:** revisione indipendente di tutto il ramo, correzione di ciò che è serio, poi PR.
- [ ] **Step 4:** dopo il rilascio, prova sulla sede Demo: sollecito, riga nella campanella del genitore di prova, secondo tocco «già sollecitati oggi». Mai su famiglie vere.
