# Animazioni di marchio — progetto

Data: 2027-01-01 · Stato: approvato dal titolare il 2027-01-01 · Piani: `docs/superpowers/plans/2027-01-01-animazioni-{1-sindaco,2-scritta,3-puntino,4-rotelline}.md`; la prima consegna è in produzione (PR #356)

## Perché

Oggi l'app si muove come mille altre: rotelline che girano, riquadri grigi che lampeggiano, finestre in dissolvenza. Il titolare
vuole che ogni movimento sia riconoscibile come Kidville, come già fatto per Pastellio.

**Riesce se** chi apre l'app riconosce Kidville dal movimento, e nessun gesto dentro l'app dura più di oggi.
**Fallisce se** un'animazione rallenta un gesto quotidiano (appello, diario, salvataggi), dice «fatto» prima che sia vero, o
mostra un Sindaco diverso da quello ufficiale.

## Decisioni del titolare (01/01/2027)

| Tema | Scelta |
|---|---|
| Sindaco | il 3D fatto con i pixel di `sindaco_3d.png`; il modello rifatto è bocciato |
| Cappello | **non si alza mai** |
| Attesa di pagina | c'è già (`PageLoader`): non si rifà |
| Animazioni | tutte e 23 quelle del catalogo |

Il catalogo che gira dal vivo è la pagina privata «Animazioni di Kidville». È il riferimento per forme, tempi e testi.

## Approcci considerati

| Approccio | Pro | Contro |
|---|---|---|
| **Pezzi dell'immagine mossi dal browser (scelto)** | 112 KB per tutte e 23, 60 fotogrammi, nitido a ogni misura | poche pose: saluta, respira, inclina la testa, si sposta |
| Filmati | qualunque posa | circa 120 KB **l'uno**, non seguono i colori dello sfondo, si sgranano |
| Disegno piatto | leggerissimo | non è il Sindaco ufficiale; il titolare ha scelto il 3D |

Dentro l'app: le animazioni piccole (finestre, elenchi, puntini, scheletri) sono CSS; il Sindaco e la scritta usano il piccolo
motore del catalogo. `framer-motion` resta dov'è già usato e non serve alle animazioni nuove.

## Regole che valgono per tutte

1. **Mai far aspettare.** Un'animazione non ritarda dati, tocchi o cambi di pagina. Se l'operazione finisce prima, l'animazione si
   interrompe. Un'animazione non decide mai se un passo può avanzare: l'app ha già avuto un guasto così, nei passi delle domande.
   L'unica eccezione è l'apertura, descritta sotto.
2. **Mai dire il falso.** La spunta «salvato» o «inviato» compare solo dopo la risposta del server.
3. **Il Sindaco solo nei momenti belli.** Mai su errori, assenze, rette in ritardo, senza rete.
4. **Si ferma quando non serve.** Fuori dallo schermo o con l'app in secondo piano, niente si muove.
5. **«Riduci movimento»** attivo sul telefono: posa ferma e leggibile, niente salti.
6. **Alto contrasto:** colori dai token dell'app; il Sindaco resta nascosto dove lo è già oggi (accesso).
7. **Chi usa il lettore di schermo** sente gli stessi testi di oggi; i disegni sono muti.
8. **Se un'immagine non si carica**, compare ciò che c'è oggi e il guasto finisce nei log.

## Le 23 animazioni, e dove vanno

### Il Sindaco (7)

| Animazione | Dove | Comportamento |
|---|---|---|
| Apertura completa | app installata, primo avvio del giorno | 2,6 s; un tocco la salta |
| Apertura veloce | app installata, avvii successivi | 1,2 s; un tocco la salta |
| Accesso | pagina di accesso | spunta da dietro la scheda e saluta, al posto della foto ferma |
| Benvenuto in home | `HeroCard`: home di genitori, insegnanti e segreteria | respira e saluta ogni 6 secondi |
| Evviva | `SaveCelebration`, 3 usi: pasto prenotato dal genitore; ticket mensa e acquisti in segreteria | una volta sola, 1,6 s come oggi; non blocca i tocchi |
| In marcia | domanda di iscrizione o candidatura inviata | entra una volta, poi resta fermo e saluta |
| Tutto a posto | quattro elenchi, elencati sotto | si affaccia una volta, poi fermo |

**Intestazioni delle pagine interne.** In `PageHeaderCard` il Sindaco è piccolo (92 px) e si vede in molte pagine: lì resta la foto
ferma di oggi. Un saluto a ogni pagina stancherebbe.

**Apertura.** Parte solo nell'app installata, a un avvio vero: non al ritorno da un'altra app e non nel browser. L'immagine fissa del
telefono ha già la scritta al centro su crema; appena la pagina è pronta a disegnare, l'animazione prende il suo posto e le lettere
partono da lì. Sotto, intanto, la pagina continua a caricarsi.
- **Quanto costa:** se la pagina è pronta prima, si aspetta la fine, cioè al massimo 1,2 s (2,6 s una volta al giorno). Un tocco in
  qualunque punto la chiude subito; quel tocco non preme niente di ciò che c'è sotto.
- Se alla fine la pagina non è pronta, subentra l'attesa che c'è già, senza lampi in mezzo.
- La data dell'ultima apertura completa resta sul telefono; se non si può leggere, parte quella veloce. Chi apre da una notifica ha
  sempre la veloce.

**Elenchi vuoti.** Il Sindaco compare solo dove «vuoto» è una buona notizia:
1. avvisi dei genitori (`parent/avvisi`);
2. avvisi degli insegnanti (`teacher/avvisi`);
3. note disciplinari della primaria (`parent/primaria/note`);
4. pannello delle notifiche.

Dove invece manca qualcosa (nessun documento, nessun certificato, nessuna lezione) resta il disegno di oggi.

### La scritta (6)

| Animazione | Dove |
|---|---|
| Fatto | riquadri interi di conferma (modulo inviato, password cambiata) |
| Si riempie | caricamento di foto, video e documenti, legata alla percentuale vera |
| Cerca cerca | ricerche e filtri senza risultati |
| Inciampo | pagina di errore e riquadri «qualcosa non ha funzionato», con «Riprova» subito attivo |
| Senza rete | pagina fuori linea; `OfflineBadge` resta piccolo e prende solo il puntino con gli archi; «Di nuovo in linea» per 2 secondi |
| Manca la v | pagina non trovata |

La pagina `/offline` funziona senza il codice dell'app (solo uno script scritto dentro la pagina): la sua scritta animata va fatta lì, in
CSS, e non con il componente comune. Toccarla impone di alzare `VERSIONE` in `public/sw.js`.

La pagina fuori linea **chiusa dentro** l'app (`mobile/www/offline.html`) cambia solo con una versione nuova sugli store: la si
prepara, ed esce con la prossima versione. Tutto il resto arriva senza passare dagli store.

### Il puntino della «i» (10)

| Animazione | Dove | Nota |
|---|---|---|
| Pulsante che lavora | le 82 rotelline dentro un pulsante | tre puntini; la spunta solo dove oggi c'è già una conferma |
| Presente! | appello dell'insegnante; `SaveCheck` (9 schermate di segreteria) | colore e stato cambiano subito, come oggi; l'appello oggi non ha un componente comune |
| Sta arrivando | riquadri che lampeggiano (24 file) | fascia gialla inclinata |
| Menu in basso | barre di genitori, insegnanti e segreteria | il puntino salta sulla voce toccata |
| Qualcosa di nuovo | campanella e numeri | solo quando il numero **cresce** |
| Messaggio a comparsa | 11 punti che oggi lo scrivono a mano, elencati sotto | un componente unico; gli errori non hanno la spunta |
| Finestra che si apre | `Modal` (66 file) | anima solo l'apertura; la chiusura resta immediata |
| Elenco che entra | schede e righe all'apertura della pagina | prime 8 righe, una volta; non quando si filtra o si aggiorna |
| Un passo alla volta | iscrizione, candidature, moduli | si aggiunge alla barra di oggi, non la sostituisce se i passi sono più di 6 |
| Messaggio inviato | chat | la bolla entra all'invio, la spunta dopo la conferma del server |

**Le altre 117 rotelline**, fuori dai pulsanti, sono attese dentro un riquadro: diventano lo scheletro dove si sta per vedere un
elenco, i tre puntini negli altri casi. Così non resta nessuna rotellina.

**Messaggi a comparsa**, gli 11 punti: segreteria `compiti`, `modulistica`, `protocolli`, `students`, `students/[id]`,
`FamilyRegistryManager`; genitori `locker`, `modulistica`, `LockerTodayCard`; insegnanti `modulistica`, `tasks`.

## Come è fatto

- **`src/components/marchio/`**: `Sindaco`, `Scritta`, `Puntini`, `Spunta`, `Avviso`, `Scheletro`, `Apertura`. Una schermata usa il
  componente e non conosce tempi né curve, che stanno in un solo file.
- **Immagini**: quattro pezzi in un WebP solo (68 KB, `public/marchio/sindaco.webp`), tagliati dall'originale e già pronti. Si caricano solo dove
  il Sindaco compare. L'originale grande resta fuori dal repository. `mascot-hero.png` resta come riserva.
- **Niente di nuovo da installare**, nessuna tabella, nessuna migrazione, nessun dato personale.
- **Testi** in `messages/`, in tutte le lingue dell'app.

## Ordine di consegna: quattro PR

1. **Base e Sindaco** (7). Il titolare la prova sul suo telefono prima di passare alla seconda.
2. **Scritta** (6).
3. **Puntino**: componenti condivisi (finestre, menu, elenchi, scheletri, avvisi, passi, appello, notifiche, chat).
4. **Rotelline**: la sostituzione delle 199 rotelline in 110 file, più un controllo automatico che blocca le rotelline nuove.

Ogni PR si può annullare da sola, aggiorna il PRD e si unisce solo col sì scritto del titolare.

## Come si controlla

- **Fedeltà:** il Sindaco fermo, ricomposto dai pezzi, resta uguale all'originale (99,64% dei pixel identici prima della
  compressione). Nel repository entra una copia ridotta dell'originale, che il test usa come confronto. Un test ferma una rotazione della testa oltre 5 gradi e qualunque pezzo «cappello» separato.
- **Velocità:** peso totale sotto 130 KB; 60 fotogrammi col processore rallentato 4 volte; primo contenuto della home e
  dell'accesso non più lento di oggi, misurato prima e dopo.
- **Verità:** test che la spunta **non** compare se il server risponde con un errore.
- **Accessibilità:** riduci movimento, alto contrasto, lettore di schermo, fuoco dentro le finestre come oggi.
- **Apparecchi:** simulatore iPhone ed emulatore Android, poi il telefono del titolare. Finora è stato provato solo sul Mac.
- I controlli soliti del progetto (`eslint`, `tsc`, `vitest`, `build`, E2E).

## Fuori da questo progetto

Email, CRM, siti pubblici, suoni e vibrazioni, immagine fissa di avvio del telefono, l'app da vendere (`gestionale-scuole`, che ha
le animazioni di Pastellio).

## Scelte fatte da chi scrive, da confermare leggendo

- L'apertura col Sindaco solo nell'app installata, non nel browser.
- Il giallo è quello dell'app (`#FDC400`); nel catalogo era `#FFC94C`, un po' più chiaro.
- L'apertura dura sempre fino in fondo, salvo un tocco: fino a 1,2 s in più, 2,6 s una volta al giorno.
- Il Sindaco si muove nelle tre home, segreteria compresa, e resta fermo nelle pagine interne.
- Il Sindaco solo nei quattro elenchi vuoti che sono una buona notizia.
- Le finestre si animano in apertura e si chiudono subito.
