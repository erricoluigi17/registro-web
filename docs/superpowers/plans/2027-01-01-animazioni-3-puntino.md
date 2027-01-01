# Animazioni di marchio, consegna 3 di 4: il puntino — piano

> **Per chi esegue:** SUB-SKILL RICHIESTA: superpowers:executing-plans, un compito alla volta. I passi usano le caselle `- [ ]`.

**Obiettivo:** il puntino giallo della «i» anima i componenti condivisi: finestre, scheletri, menu, campanella, avvisi, elenchi, passi,
appello e chat.

**Architettura:** quattro componenti piccoli (`Puntini`, `Spunta`, `Avviso`, `Scheletro`) e un solo foglio di stile,
`src/components/marchio/marchio.module.css`, con tempi e curve. Quasi tutto è CSS; solo il salto nel menu usa `anima`, perché parte da
un punto che cambia.

**Tecnologie:** quelle di oggi. Nessuna dipendenza, nessuna migrazione.

**Progetto:** `docs/superpowers/specs/2027-01-01-animazioni-di-marchio-design.md` (approvato il 01/01/2027)

**Formule:** scene `pulsante`, `appello`, `scheletro`, `menu`, `notifica`, `avviso`, `finestra`, `elenco`, `passi`, `messaggio` di
`catalogo.js` (stessa cartella del piano 2). `molla` diventa una sequenza di `@keyframes` calcolata da quella funzione.

**Viene dopo** la consegna 2, unita e in produzione.

## Vincoli che valgono per ogni compito

- Nessun gesto dura più di oggi: stato, colore e dati cambiano **nello stesso momento di oggi**; il puntino arriva dopo e non blocca i tocchi.
- Spunta di conferma solo dopo la risposta riuscita del server. Gli errori non hanno mai la spunta.
- Solo `transform` e `opacity`, e a fine animazione `transform: none`: un `transform` che resta rompe i menu `fixed` dentro le finestre.
- Riduci movimento: posa finale subito. Colori da token; provare anche l'alto contrasto.
- Ruoli, etichette, ordine del fuoco e tasto Indietro di Android restano quelli di oggi.
- Ramo nuovo da `main` aggiornato: `animazioni-puntino`. Unione solo col sì scritto del titolare.

## Cosa può andare storto (ognuno ha il suo test)

1. Un menu a tendina dentro una finestra si apre nel posto sbagliato (Compito 2).
2. Il numero della campanella cresce solo perché la pagina si è appena caricata: non è una novità (Compito 5).
3. Un errore mostrato in verde con la spunta: oggi cinque schermate scrivono in verde anche gli errori (Compito 6).
4. Si filtra un elenco e tutte le righe ballano di nuovo (Compito 7).
5. L'insegnante segna venti presenze di corsa: nessuna attesa fra un tocco e l'altro (Compito 9).

---

### Compito 1: `Puntini`, `Spunta`, `Scheletro`

**File**
- Crea: `src/components/marchio/{Puntini,Spunta,Scheletro}.tsx`, `src/components/marchio/marchio.module.css`
- Modifica: `src/components/ui/SaveConfirmation.tsx` (`SaveCheck`)
- Test: `__tests__/components/marchio/puntino.test.tsx`

**Interfacce prodotte**
```ts
/** Tre puntini che saltano, colore `currentColor`. Larghezza 1.6em: sta dove stava una rotellina. Sempre aria-hidden. */
export function Puntini(p: { className?: string }): JSX.Element
/** Il puntino giallo arriva e diventa una spunta. */
export function Spunta(p: { size?: number; className?: string }): JSX.Element
/** Un riquadro in attesa con la fascia gialla inclinata. Misure e angoli si danno con `className`. */
export function Scheletro(p: { className?: string }): JSX.Element
```
`SaveCheck` tiene la sua interfaccia (`size`, `stroke`, `className`) e la sua etichetta «Salvato»: dentro usa `Spunta`. Le 9 schermate
che la usano non si toccano.

- [x] **Passo 1 — test che falliscono:** tre punti; `aria-hidden`; `SaveCheck` ha ancora `role="img"` e nome «Salvato»; `Scheletro` non
  ha testo; il foglio di stile non contiene proprietà animate diverse da `transform` e `opacity`.
- [x] **Passo 2 —** `npx vitest run __tests__/components/marchio`. Atteso: fallisce solo il file nuovo.
- [x] **Passo 3 —** scrivi i componenti. Tempi: salto 0,45 s ogni 0,72 s con ritardi di 0,14 s; spunta 0,45 s; fascia 1,8 s.
- [x] **Passo 4 —** stesso comando. Atteso: verdi. **Passo 5 —** commit `feat(marchio): puntini, spunta e scheletro`.

> Fatto il 01/01/2027 sul ramo `animazioni-scritta`: è la base comune delle tre consegne, costruite in parallelo (decisione del titolare). Gli
> stili degli altri compiti vanno in un file accanto al loro componente, non in `marchio.module.css`, così i rami non si pestano.

### Compito 2: la finestra che si apre

**File:** `src/components/ui/Modal.tsx` (66 schermate). Test: `__tests__/components/marchio/modal-apertura.test.tsx`

- [x] **Passo 1 — test che falliscono:** all'apertura il pannello ha la classe d'entrata e il fuoco è già sul primo controllo; un
  aggiornamento a finestra aperta non la fa ripartire; `onClose` toglie la finestra nello stesso giro, senza attesa; finita
  l'animazione (`animationend`) la classe non c'è più.
- [x] **Passo 2 —** esegui. Atteso: fallisce.
- [x] **Passo 3 —** pannello che sale di 24 px e si raddrizza da −2° in 0,35 s, con `animation-fill-mode: backwards`; lo sfondo si scurisce in 0,2 s. Nel catalogo
  dura 0,6 s e parte dal fondo: qui è più corta perché si aprono decine di finestre al giorno.
- [ ] **Passo 4 —** *(test fatti: 65 file, 1209 prove verdi; resta la prova nel browser)* esegui il test e tutti quelli che contengono `Modal`. Nel browser: una finestra con un campo data e una con un
  elenco a tendina, aperti subito dopo l'apertura. **Passo 5 —** commit `feat(marchio): finestre`.

### Compito 3: scheletri

**File:** i 24 con `animate-pulse`, tranne quelli dove il lampeggio non è un'attesa: `ui/cockpit.tsx:247` (pallino «dal vivo»),
`teacher/tasks/page.tsx:78` e `tasks/TaskCard.tsx` (numeri e scadenze), `MensaReport.tsx:238` (allarme allergie),
`MonthlyAttendanceTable.tsx:478` (pallino «dal vivo»). Questi cinque restano.

- [x] **Passo 1 — test che fallisce:** `__tests__/architecture/scheletri-di-marchio.test.ts`, che legge `src/` e accetta
  `animate-pulse` solo in quei cinque file, con il motivo accanto. Deve anche fallire se uno dei cinque non lo usa più.
- [x] **Passo 2 —** esegui. Atteso: elenca 19 file.
- [x] **Passo 3 —** `<Scheletro className="…">` con le stesse misure e gli stessi angoli di oggi; `role="status"` ed etichette restano.
- [x] **Passo 4 —** esegui il lock e i test delle schermate toccate. **Passo 5 —** commit `feat(marchio): scheletri`.

### Compito 4: il menu in basso

**File:** `parent/BottomNav.tsx`, `teacher/TeacherBottomNav.tsx`, `admin/AdminBottomNav.tsx`; crea `src/components/marchio/PuntinoMenu.tsx`.

**Interfaccia:** `PuntinoMenu({ indice }: { indice: number | null })`, dentro il `<nav>`; `null` lo nasconde.

- [x] **Passo 1 — test che falliscono:** al montaggio nessun salto; da 0 a 2 una sola animazione; il collegamento naviga al primo tocco
  anche mentre il puntino salta; `aria-current` resta com'è; con `indice` `null` il puntino non c'è.
- [x] **Passo 2 —** esegui. Atteso: fallisce. **Passo 3 —** arco di 0,37 s dalla vecchia voce alla nuova, `pointer-events: none`.
- [x] **Passo 4 —** esegui il test e quelli delle tre barre (`bottom-nav-badge-chat` compreso). **Passo 5 —** commit `feat(marchio): menu in basso`.

### Compito 5: qualcosa di nuovo

**File:** `shell/NotificationsPanel.tsx:212-221`, `chat/BadgeChatNonLetti.tsx`; crea `src/lib/marchio/use-cresciuto.ts`.

**Interfaccia:** `useCresciuto(n: number | null): number`, un contatore che aumenta **solo** quando `n` cresce rispetto a un valore già letto.

- [x] **Passo 1 — test che falliscono:** `null → 3` non conta; `3 → 4` conta; `4 → 2` e `4 → 4` no; lettura fallita e poi riuscita con lo
  stesso numero, no.
- [x] **Passo 2 —** esegui. Atteso: fallisce. **Passo 3 —** la campanella dondola e il numero cade e rimbalza, 0,9 s, una volta.
  L'etichetta letta ad alta voce non cambia.
- [x] **Passo 4 —** esegui. **Passo 5 —** commit `feat(marchio): campanella e numeri`.

### Compito 6: il messaggio a comparsa

**File:** crea `src/components/marchio/Avviso.tsx`; modifica gli 11 punti del progetto: segreteria `compiti`, `modulistica`, `protocolli`,
`students`, `students/[id]`, `FamilyRegistryManager`; genitori `locker`, `modulistica`, `LockerTodayCard`; insegnanti `modulistica`, `tasks`.

**Interfaccia prodotta**
```ts
export type TipoAvviso = 'fatto' | 'errore' | 'nota'
export function Avviso(p: { messaggio: string | null; tipo: TipoAvviso }): JSX.Element
```
`fatto`: verde con spunta, `role="status"`. `errore`: rosso con «!», `role="alert"`. `nota`: verde col solo puntino, `role="status"`.

- [ ] **Passo 1 — test che falliscono:** i tre tipi con ruolo e icona; `errore` non contiene una spunta; `tipo` è obbligatorio. In ogni
  schermata: il messaggio di un salvataggio fallito è di tipo `errore`.
- [ ] **Passo 2 —** esegui. Atteso: falliscono.
- [ ] **Passo 3 —** un solo posto per tutti: in basso al centro, sopra la barra del menu e la zona di sicurezza del telefono, `z-[130]`, cioè sopra le
  finestre. I tempi di ogni schermata restano (da 2,5 a 4,5 s). Ogni chiamata dichiara il tipo leggendo **l'esito**, non il testo; un
  successo parziale è `nota`.
- [ ] **Passo 4 —** esegui, e aggiorna il lock delle superfici fisse (`AvvisoForm-a11y-modale.test.tsx`). **Passo 5 —** commit
  `feat(marchio): un solo messaggio a comparsa`.

### Compito 7: l'elenco che entra

**File:** crea `src/lib/marchio/use-entrata.ts`; applicalo ad avvisi (genitori, insegnanti, segreteria), compiti e note dei genitori,
`NewsFeedList`, modulistica genitori, `admin/students`, `teacher/tasks`, `admin/compiti`.

**Interfaccia:** `useEntrata(pronto: boolean): string`, la classe da mettere sul contenitore: piena al primo `pronto`, vuota dopo 1 s.

- [ ] **Passo 1 — test che falliscono:** classe presente al primo caricamento; assente dopo un filtro, un aggiornamento automatico o una
  riga nuova; il foglio di stile muove solo `:nth-child(-n + 8)`.
- [ ] **Passo 2 —** esegui. Atteso: fallisce. **Passo 3 —** righe che salgono di 12 px, 0,35 s, una ogni 0,04 s: tutto finito in 0,65 s. Dove oggi c'è una
  dissolvenza di `framer-motion` sulle stesse righe, si toglie: mai due insieme.
- [ ] **Passo 4 —** esegui. **Passo 5 —** commit `feat(marchio): elenchi`.

### Compito 8: un passo alla volta

**File:** crea `src/components/marchio/Passi.tsx`; modifica `EnrollmentWizard.tsx:676`, `wizard/pezzi-wizard-pubblico.tsx:91` (candidatura
e anagrafica del personale), `parent/forms/WizardContainer.tsx:222`.

**Interfaccia:** `Passi({ totale, corrente }: { totale: number; corrente: number })`, `corrente` da 0. Fino a 6 passi: cerchi con spunta e
puntino che salta al prossimo. Più di 6: la barra di oggi, col puntino in punta.

- [ ] **Passo 1 — test che falliscono:** 4 passi, 4 cerchi, i precedenti con la spunta; 7 passi, la barra; tornando indietro la spunta
  sparisce; 0 passi non divide per zero. In ogni modulo: «Avanti» cambia passo anche se l'animazione non parte mai.
- [ ] **Passo 2 —** esegui. Atteso: fallisce. **Passo 3 —** scrivi e sostituisci; `aria-hidden` sul disegno, il testo «Passo 2 di 5» resta dove c'è.
- [ ] **Passo 4 —** esegui i test dei quattro moduli. **Passo 5 —** commit `feat(marchio): passi`.

### Compito 9: appello e chat

**File:** `teacher/StudentAttendanceRow.tsx:307-340`, `chat/ChatMessageArea.tsx:285-300`.

- [x] **Passo 1 — test che falliscono:** appello: con risposta 200 i pulsanti tornano già col colore e `aria-pressed` giusti, e il puntino
  cade su quello; con risposta 500 nessun puntino; si può toccare il bambino dopo mentre il puntino cade; l'appello già fatto, aperto
  di nuovo, non anima niente. Chat: la bolla **mia e nuova** entra una
  volta; storico, messaggi ricevuti e ricarichi no; nessun doppione.
- [x] **Passo 2 —** esegui. Atteso: falliscono.
- [x] **Passo 3 —** appello: oggi, mentre salva, i tre pulsanti lasciano il posto a una rotellina e tornano dopo la risposta. Resta
  così, con `<Puntini />` al posto della rotellina; al ritorno il puntino cade sul pulsante scelto, 0,3 s. Chat: la bolla si apre dall'angolo, 0,35 s, poi la spunta.
  La bolla continua a comparire **quando il server ha confermato**, come oggi: anticiparla riaprirebbe il difetto dei messaggi doppi.
- [x] **Passo 4 —** esegui i test di appello e chat. **Passo 5 —** commit `feat(marchio): appello e chat`.

### Compito 10: prove, PRD, anteprima

- [ ] Suite in tre parti insieme, `eslint`, `tsc`, `build`: tutti verdi.
- [ ] Nel browser e sui simulatori iPhone e Android: finestra, menu, avviso sopra la barra, appello. Processore rallentato 4 volte:
  nessun fotogramma oltre 33 ms.
- [ ] Revisione finale con un revisore nuovo su `sonnet`; correzioni con test rosso e poi verde.
- [ ] PRD: voce datata, stato 🟡. PR verso `main`, anteprima al titolare. **Nessuna unione senza il suo sì scritto.**

## Scelte fatte da chi scrive, da confermare leggendo

- Finestre ed elenchi sono più veloci che nel catalogo (circa 0,35 s invece di 0,6): si vedono decine di volte al giorno.
- I messaggi a comparsa vanno tutti in basso al centro. Oggi alcuni stanno in alto, altri in basso a destra.
- Gli errori a comparsa diventano rossi. Oggi sono verdi in cinque schermate: modulistica (segreteria e genitori), protocolli, alunni,
  armadietto dei genitori.
- Nell'appello il puntino arriva dopo la conferma del server. Il progetto diceva «subito, come oggi», ma oggi non è così.
- In chat la bolla non anticipa la conferma del server, a differenza di quanto diceva il progetto.
