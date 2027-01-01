# Animazioni di marchio, consegna 4 di 4: le rotelline — piano

> **Per chi esegue:** SUB-SKILL RICHIESTA: superpowers:executing-plans, un compito alla volta. I passi usano le caselle `- [ ]`.

**Obiettivo:** nell'app non resta nessuna rotellina generica, e un controllo automatico impedisce che ne tornino.

**Architettura:** si sostituiscono le 199 `animate-spin` in 110 file con `Puntini` e `Scheletro` della consegna 3. Un test legge `src/` e
tiene l'elenco dei file ancora da fare: si accorcia a ogni lotto e alla fine è vuoto.

**Progetto:** `docs/superpowers/specs/2027-01-01-animazioni-di-marchio-design.md` (approvato il 01/01/2027)

**Viene dopo** la consegna 3, unita e in produzione.

## Vincoli che valgono per ogni compito

- Cambia **solo** il disegno dell'attesa. Condizioni, `disabled`, testi, `role="status"`, `aria-busy` ed etichette restano identici.
- Un'attesa senza testo riceve un testo per il lettore di schermo (`sr-only`, chiave già esistente `caricamento`).
- Il pulsante non cambia larghezza mentre lavora. La spunta c'è solo dove oggi c'è già una conferma.
- Nessuna spunta o scheletro su un errore.
- Ramo nuovo da `main` aggiornato: `animazioni-rotelline`. Unione solo col sì scritto del titolare.

## La regola, per non decidere 199 volte

| Oggi | Diventa |
|---|---|
| rotellina dentro un pulsante (80) | `<Puntini />` al suo posto |
| rotellina al centro di una pagina o di un riquadro che sta per mostrare un **elenco** | 3 `<Scheletro />` alti come le righe vere |
| le altre attese fuori dai pulsanti, e quelle accanto a un testo | `<Puntini />`, con il testo che c'è |
| freccia «aggiorna» o «ripristina» che gira mentre lavora | la freccia resta ferma e, durante il lavoro, al suo posto `<Puntini />` |

## I lotti

| Lotto | File | Nei pulsanti | Fuori |
|---|---|---|---|
| Comuni | 17 | 12 | 14 |
| Genitori | 21 | 10 | 22 |
| Insegnanti | 16 | 5 | 20 |
| Segreteria | 56 | 53 | 63 |
| **Totale** | **110** | **80** | **119** |

Il progetto diceva 82 e 117: contati meglio sono 80 e 119. Il totale è sempre 199. La riga
dell'appello (`StudentAttendanceRow.tsx`) arriva già fatta dalla consegna 3: si riconta prima di cominciare.

## Cosa può andare storto (ognuno ha il suo test)

1. Un'icona importata e non più usata fa fallire lo stile (ogni lotto: `eslint`).
2. Un test esistente riconosce l'attesa da `.animate-spin` e diventa verde senza provare più niente (Compito 1).
3. Lo scheletro resta quando la lettura fallisce (Compiti 2–5).
4. Qualcuno rimette una rotellina fra un mese (Compito 1, il controllo).
5. Un pulsante si allarga e sposta quello accanto (Compito 6).

---

### Compito 1: il controllo e i test ciechi

**File**
- Crea: `__tests__/architecture/niente-rotelline.test.ts`
- Modifica: `GuardiaSenzaFigli-ingresso-futuro.test.tsx:123`, `scarica-media-grid.test.tsx:411`,
  `FieldRenderer-stati-visivi.test.tsx:1438`, `parent-zero-figli-attivi.test.tsx:58`

- [x] **Passo 1 —** scrivi il controllo: cerca `animate-spin` e `<Loader2` in `src/**/*.{ts,tsx,css}` e confronta con `DA_FARE`, l'elenco dei
  file rimasti (109 dopo la consegna 3). Fallisce se un file fuori elenco ne ha una, **e** se un file dell'elenco non ne ha più. Fallisce anche se legge meno di 500
  file: un controllo che non legge niente sarebbe sempre verde.
- [x] **Passo 2 —** `npx vitest run __tests__/architecture/niente-rotelline.test.ts`. Atteso: verde con 109 file. Aggiungi una rotellina finta a
  un file fuori elenco: atteso rosso. Toglila.
- [x] **Passo 3 —** i quattro test passano da `.animate-spin` a `[data-attesa]`, attributo che `Puntini` e `Scheletro` portano. Atteso: rossi
  finché il loro lotto non è fatto; si correggono nello stesso commit del lotto.
- [x] **Passo 4 —** commit `test(marchio): controllo sulle rotelline`.

### Compiti 2, 3, 4, 5: un lotto ciascuno (comuni, genitori, insegnanti, segreteria)

`StatoElenco.tsx` è nel lotto dei comuni e da solo sistema 25 elenchi: si parte da lì. La segreteria si divide in tre commit:
`admin/iscrizioni` con `personale`, `admin/pagamenti` con `settings`, tutto il resto.

Per ogni lotto:
- [x] **Passo 1 —** togli i file del lotto da `DA_FARE`. Esegui il controllo. Atteso: rosso, con l'elenco esatto dei file.
- [x] **Passo 2 —** applica la tabella della regola, file per file, leggendo il punto: niente sostituzione automatica.
- [x] **Passo 3 —** dove nasce uno scheletro, test: presente durante il caricamento, assente con risposta 500 e con elenco vuoto.
- [x] **Passo 4 —** esegui il controllo, `npx eslint` sui file toccati e i loro test. Atteso: verdi.
- [x] **Passo 5 —** commit `feat(marchio): niente rotelline, lotto <nome>`.

### Compito 6: prove, PRD, anteprima

- [ ] `DA_FARE` è vuoto e si toglie: da qui in poi il controllo non ammette eccezioni.
- [ ] `grep -rn "animate-spin\|<Loader2" src` non trova niente.
- [ ] Suite in tre parti insieme, `eslint`, `tsc`, `build`: tutti verdi.
- [ ] Nel browser, a 360 e 1280 px, con rete lenta: tre pulsanti per area (salva, invia, elimina) non cambiano larghezza; tre elenchi per
  area passano dallo scheletro ai dati senza salti.
- [ ] Revisione finale con un revisore nuovo su `sonnet`; correzioni con test rosso e poi verde.
- [ ] PRD: voce datata, stato 🟡. PR verso `main`, anteprima al titolare. **Nessuna unione senza il suo sì scritto.**

## Scelte fatte da chi scrive, da confermare leggendo

- Una PR sola per 110 file: il cambiamento è uno e si annulla tutto insieme. I commit restano divisi per lotto.
- L'attesa di pagina (`PageLoader`) resta com'è, come deciso.
- Le frecce «aggiorna» non girano più.
