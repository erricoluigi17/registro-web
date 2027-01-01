# Animazioni di marchio, consegna 2 di 4: la scritta — piano

> **Per chi esegue:** SUB-SKILL RICHIESTA: superpowers:executing-plans, un compito alla volta. I passi usano le caselle `- [ ]`.

**Obiettivo:** la scritta Kidville racconta conferme, caricamenti, ricerche vuote, errori, assenza di rete e pagina non trovata.

**Architettura:** un componente `<Scritta scena>` disegna i nove tracciati ufficiali già in `src/lib/marchio/logo.ts` e li muove col
motore della prima consegna (`anima` in `movimento.ts`). Le schermate scelgono la scena e non conoscono tempi né curve. La pagina
`/offline`, che vive senza il codice dell'app, ha la sua versione in CSS.

**Tecnologie:** quelle di oggi. Nessuna dipendenza, nessuna migrazione.

**Progetto:** `docs/superpowers/specs/2027-01-01-animazioni-di-marchio-design.md` (approvato il 01/01/2027)

**Formule:** scene `conferma`, `avanzamento`, `cerca`, `errore`, `offline`, `persa` di `catalogo.js`
(`~/.claude/projects/-Users-lerri-kidville-web/memory/brand-sorgenti/movimento/catalogo/`). Si **portano da lì**, non si reinventano.

## Vincoli che valgono per ogni compito

- Le lettere sono quelle di `LETTERE`: mai ridisegnate. Colori solo da token o `currentColor`.
- Ogni scena va **una volta** e si ferma in una posa leggibile. Nel catalogo girano in ciclo solo per farsi vedere.
- «Fatto» solo dopo la risposta riuscita del server. Un successo parziale non è «Fatto».
- Testi e pulsanti restano quelli di oggi e si leggono subito: la scritta è `aria-hidden` e non ritarda niente.
- Riduci movimento: posa ferma. Fuori schermo o in secondo piano: pausa.
- Il Sindaco non compare in nessuna di queste schermate. Il `PageLoader` non si tocca.
- In `src/` niente `console.*`; i log di `error.tsx` restano dove sono.
- Ramo `animazioni-scritta`. Unione solo col sì scritto del titolare.

## Cosa può andare storto (ognuno ha il suo test)

1. Anagrafica salvata ma un genitore no: «Fatto» sarebbe falso (Compito 2).
2. La percentuale torna indietro o manca: la scritta non deve svuotarsi né inventare un numero (Compito 3).
3. «Riprova» premuto durante l'inciampo deve funzionare al primo tocco (Compito 4).
4. La rete torna mentre si guarda `/offline`: nessuna attesa aggiunta per mostrare l'animazione (Compito 5).
5. I telefoni con la vecchia pagina in memoria non vedono quella nuova (Compito 5, `VERSIONE`).

---

### Compito 1: il componente `Scritta`

**File**
- Crea: `src/lib/marchio/scritta.ts`, `src/components/marchio/Scritta.tsx`
- Test: `__tests__/lib/marchio/scritta.test.ts`, `__tests__/components/marchio/Scritta.test.tsx`

**Interfacce prodotte**
```ts
// scritta.ts
export type Scena = 'fatto' | 'cerca' | 'inciampo' | 'persa'
/** Per ogni lettera (indice di LETTERE) la posa al secondo t; `extra` è la spunta o il puntino della i. */
export const SCENE: Record<Scena, { durata: number; lettere: (i: number, t: number) => Posato; extra?: (t: number) => Posato }>
// Scritta.tsx
export function Scritta(p: { scena: Scena; className?: string }): JSX.Element
export function ScrittaCheSiRiempie(p: { percentuale: number; className?: string }): JSX.Element
```

Durata e posa finale, in secondi del catalogo:

| Scena | Si ferma a | Come resta |
|---|---|---|
| `fatto` | 1,3 | la «v» è una spunta, le altre lettere chiare |
| `cerca` | 3,2 | scritta intera, il puntino è tornato sulla «i» |
| `inciampo` | 1,4 | la «d» inclinata, le altre scostate |
| `persa` | 1,6 | la «v» è caduta di lato |

- [x] **Passo 1 — test che falliscono.** In `scritta.test.ts`, per ogni scena: `lettere(i, 0)` è la scritta intera; i valori sono numeri
  finiti per `t` da 0 a `durata` a passi di 1/30; vengono toccati solo `transform` e `opacity`. In `Scritta.test.tsx`: 9 tracciati uguali a
  `LETTERE`; contenitore `aria-hidden="true"`; con riduci movimento nessuna chiamata a `animate` e posa finale applicata; smontando,
  ogni animazione è annullata.
- [x] **Passo 2 —** `npx vitest run __tests__/lib/marchio __tests__/components/marchio`. Atteso: falliscono solo i due file nuovi.
- [x] **Passo 3 —** scrivi i due file. Visibilità, secondo piano e riduci movimento: la stessa logica di `Sindaco.tsx`, estratta in
  `src/lib/marchio/use-animazione.ts` e usata da entrambi.
- [x] **Passo 4 —** stesso comando. Atteso: tutti verdi, compresi quelli del Sindaco.
- [x] **Passo 5 —** commit `feat(marchio): la scritta che si muove`.

### Compito 2: «Fatto»

**File — modifica**
- `src/components/features/account/CambiaPasswordCard.tsx:387` (password cambiata)
- `src/components/features/parent/forms/WizardContainer.tsx:250` (modulo inviato)
- `src/components/features/admin/FamilyRegistryManager.tsx:163` (anagrafica salvata)
- `src/app/(dashboard)/admin/protocolli/page.tsx:891` (documento generato)
- `src/app/(dashboard)/parent/attendance/page.tsx:762` (assenza comunicata)
- Test: `__tests__/components/marchio/fatto.test.tsx`

Le spunte da 34 px negli elenchi vuoti della segreteria («nessun codice da verificare») **non** sono conferme: restano.

- [ ] **Passo 1 — test che falliscono.** Per ognuna delle cinque: con risposta 200 compare `[data-scritta="fatto"]`; con risposta 500 no.
  Per `FamilyRegistryManager`: con `savedSummary.failed.length > 0` **non** compare e resta l'icona di oggi.
- [ ] **Passo 2 —** esegui il file. Atteso: falliscono i casi 200, passano i casi 500.
- [ ] **Passo 3 —** sostituisci l'icona con `<Scritta scena="fatto">`, larga 160 px. Titoli, `role="status"` e spostamento del fuoco non cambiano.
- [ ] **Passo 4 —** esegui il file e i test esistenti dei cinque componenti. Atteso: verdi.
- [ ] **Passo 5 —** commit `feat(marchio): «Fatto» nelle conferme`.

### Compito 3: «Si riempie»

**File — modifica:** `src/components/features/gallery/VideoInLavorazione.tsx:237`, `src/components/features/admin/news/NewsVideoAllegati.tsx:610`.
Sono i due soli caricamenti con una percentuale vera. Foto e documenti non ne hanno una: ricevono i tre puntini nella consegna 4,
perché una percentuale finta sarebbe una bugia.

- [ ] **Passo 1 — test che falliscono.** `percentuale` 0, 40 e 100: la parte gialla è spostata di −100%, −60% e 0%. Da 40 a 30 resta a 40.
  `NaN` vale 0. `role="progressbar"`, `aria-valuenow` e il numero scritto restano quelli di oggi.
- [ ] **Passo 2 —** esegui. Atteso: fallisce.
- [ ] **Passo 3 —** `ScrittaCheSiRiempie`: scritta chiara sotto, scritta gialla sopra scoperta con due `translateX` opposti; passaggio di
  200 ms fra un valore e l'altro. Al posto della barretta, larga 96 px, dentro lo stesso `role="progressbar"`.
- [ ] **Passo 4 —** esegui anche `__tests__/components/news-video-allegati.test.tsx`. Atteso: verdi.
- [ ] **Passo 5 —** commit `feat(marchio): il caricamento riempie la scritta`.

### Compito 4: «Cerca cerca», «Inciampo», «Manca la v»

**File — modifica**
- `src/components/ui/StatoElenco.tsx`: stati `senzaRisultati` e `errore` (25 schermate in un colpo)
- `src/components/features/admin/AdminSearchPanel.tsx:89` (ricerca vuota, larga 96 px: è una tendina)
- `src/app/error.tsx` (inciampo), `src/app/not-found.tsx` (manca la v)
- riquadri «lettura non riuscita» fatti a mano: `admin/students/page.tsx:768`, `admin/students/sezioni/[id]/page.tsx:568`,
  `AlunniInArrivoView.tsx:94`, `CodiciFiscaliDaVerificare.tsx:738`, `AlunniArchiviatiView.tsx:702`, `ScadenzeDocumenti.tsx:945`,
  `CandidatureInsegnanti.tsx:1829`, `PratichePersonale.tsx:1247`, `SchedeVotazione.tsx:100`, `SchedaAlunnoLettura.tsx:176`,
  `ElencoAlunniDocente.tsx:98` e `:106`

`src/app/global-error.tsx` **non si tocca**: compare quando è caduta l'app intera e non deve dipendere da niente.

- [ ] **Passo 1 — test che falliscono.** `StatoElenco`: `senzaRisultati` mostra `cerca`, `errore` mostra `inciampo`, `vuoto` e
  `caricamento` nessuna scritta. `error.tsx`: un clic su «Riprova» subito dopo il montaggio chiama `reset` una volta; `logClient` è
  chiamato come oggi e il codice d'errore è visibile. `not-found`: scena `persa`, link di ritorno presente.
- [ ] **Passo 2 —** esegui. Atteso: falliscono le scene, passano clic e log.
- [ ] **Passo 3 —** sostituisci le icone; larghezza 140 px nei riquadri, 220 px nelle due pagine intere.
- [ ] **Passo 4 —** esegui i test toccati e `npx vitest run __tests__/a11y`. Atteso: verdi.
- [ ] **Passo 5 —** commit `feat(marchio): ricerca vuota, errore e pagina non trovata`.

### Compito 5: «Senza rete»

**File — modifica:** `src/app/offline/ContenutoOffline.tsx`, `public/sw.js:234`, `mobile/www/offline.html`,
`src/components/ui/OfflineBadge.tsx` e i suoi tre usi (`parent/avvisi`, `parent/diary`, `MensaCalendar`).

**Interfaccia prodotta:** `OfflineBadge({ offline: boolean; className?: string })`. I tre usi passano da `{offline && <OfflineBadge/>}` a
`<OfflineBadge offline={offline} />`, così il componente sa quando la rete torna.

- [ ] **Passo 1 — test che falliscono.** `OfflineBadge`: `offline` mostra il testo di oggi; da `true` a `false` mostra «Di nuovo in linea»
  per 2 secondi e poi niente; montato con `false` non mostra niente. `/offline`: la scritta è già nell'HTML del server, le animazioni
  sono solo CSS, nessuno script nuovo; con `prefers-reduced-motion` gli archi sono fermi e visibili.
- [ ] **Passo 2 —** `npx vitest run __tests__/offline` più il test nuovo. Atteso: falliscono solo i casi nuovi.
- [ ] **Passo 3 —** scritta grigia con puntino giallo e tre archi che pulsano in CSS. Quando torna la rete la pagina fa quello che fa oggi,
  subito. Alza `VERSIONE` a `v23` e aggiorna la nota sopra. Aggiungi `dinuovoInLinea` in `messages/it` e `messages/en`.
- [ ] **Passo 4 —** stessa grafica in `mobile/www/offline.html`. Esce solo con la prossima versione sugli store.
- [ ] **Passo 5 —** `npx vitest run __tests__/offline __tests__/architecture`. Atteso: verdi.
- [ ] **Passo 6 —** commit `feat(marchio): senza rete e ritorno in linea`.

### Compito 6: prove, PRD, anteprima

- [ ] Suite in tre parti insieme, `eslint`, `tsc`, `build`: tutti verdi.
- [ ] Nel browser a 360×640, 390×844 e 1280×800, contrasto normale e alto: le sei scene; con processore rallentato 4 volte nessun
  fotogramma oltre 33 ms.
- [ ] `/offline` con la rete staccata davvero, e poi riattaccata.
- [ ] Revisione finale con un revisore nuovo su `sonnet`; correzioni con test rosso e poi verde.
- [ ] PRD: voce datata, stato 🟡. PR verso `main`, anteprima al titolare. **Nessuna unione senza il suo sì scritto.**

## Scelte fatte da chi scrive, da confermare leggendo

- Le scene si fermano invece di ripetersi: in un riquadro d'errore un movimento continuo distrae da «Riprova».
- «Inciampo» resta inciampato finché non si riprova: raddrizzarsi da solo direbbe «risolto».
- «Si riempie» solo sui due caricamenti di video, gli unici con una percentuale vera.
- La conferma di assenza usa la scritta e non il Sindaco.
