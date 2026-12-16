# Timbrature delle insegnanti — valutazione d'impatto (breve)

> **Bozza da confermare con la consulente del lavoro.** Le misure sono quelle del codice del ramo oggi; dove una misura manca o è da verificare è scritto. Parti fra parentesi quadre da completare.

## 1. Descrizione

Le insegnanti timbrano entrata e uscita col telefono: leggono un QR mostrato su uno schermo all'ingresso (il PC della segreteria) o scrivono un codice a 6 cifre; QR e codice cambiano di continuo. Il server scrive l'ora **sua**, mai quella del telefono (`timbratura_registra`, migrazione `20261216120902_timbrature_insegnanti.sql`).

Un controllo ogni 5 minuti (job `timbrature-controllo`, da lunedì a sabato, con una sede accesa) gira **tutto il giorno**, non solo la mattina: manda il promemoria all'insegnante (5 minuti dopo l'ora attesa senza entrata; 15 dopo la fine del turno senza uscita), il numero delle non timbrate a segreteria e responsabile, e un avviso se lo schermo è spento (`src/lib/timbrature/controllo.ts`). Le notifiche non contengono nomi e restano 12 mesi (`20260807215530_notifiche_retention.sql`).

Dati: persona, sede, verso, ora, modo, correzioni con firma, turno, presa visione, assenze ed entrate concordate (senza motivo), decisione «comunicato / non comunicato» con firma. Niente posizione, immagini, biometria, motivi di salute. Informativa: `docs/privacy/timbrature-informativa-personale.md`; senza presa visione non si timbra.

Regole che contano per i rischi: chi non timbra è «non timbrato», non «in ritardo»; con un'entrata concordata il ritardo entro ora più tolleranza risulta comunicato da solo; una decisione decade se l'entrata viene corretta dopo; le chiusure si annullano con la firma; il posto di responsabile può essere vacante; una sede spenta conserva il passato; dopo 20 codici sbagliati in un giorno si passa dalla segreteria.

## 2. Necessità e proporzionalità

- **Scopo**: sapere durante la giornata di un ritardo e avere a fine mese il quadro dei non comunicati.
- **Base giuridica e articolo 4 dello Statuto dei lavoratori**: da chiedere alla consulente se per gli strumenti di registrazione delle presenze serve un accordo (sindacale o autorizzazione) oppure vale l'esclusione del secondo comma. **Non si dà per scontato in nessun senso**; finché non risponde, la risposta è [da confermare].
- **Alternative scartate**: posizione (dice dove sei, non che sei entrata), volto (biometria, sproporzionato), QR stampato (si fotografa una volta).
- **Meno dati possibili**: solo entrate e uscite; nessun «farò tardi»; assenze senza motivo.
- **Nessuna decisione automatica**: «non comunicato» lo decide una persona; niente trattenute né richiami.
- **Telefono personale facoltativo**: chi non vuole viene segnata dalla segreteria, senza conseguenze disciplinari.

## 3. Rischi e misure

| # | Rischio | Misura (dove) | Rischio che resta |
|---|---|---|---|
| 1 | Ritardo segnato per errore (PC spento, telefono scarico, rete assente) | Non timbrato non è in ritardo (`src/lib/timbrature/giornata.ts`); nessuna timbratura in coda offline; correzione con motivo da elenco e firma, che non cancella l'originale (trigger `timbrature_non_si_modifica`, colonna `annulla_id`); decisione che decade se l'entrata viene corretta dopo; «da decidere» finché una persona non sceglie; avviso di schermo spento alla segreteria | Una persona deve accorgersi dell'errore; le correzioni si fanno entro 60 giorni, dopo [procedura da definire] |
| 2 | Controllo a distanza | Nessuna posizione né immagine; solo ora e sede di una timbratura volontaria; informativa con presa visione (`src/lib/timbrature/informativa.ts`) | È un registro di presenze per sua natura; articolo 4: vedi § 2 |
| 3 | Quadro dei ritardi visto da chi non deve | Il quadro del mese è del solo responsabile indicato per la sede (`src/lib/timbrature/accesso.ts`, `eResponsabile`); tabelle chiuse ad `anon` e `authenticated`; notifiche e log senza nomi | **La segreteria e la direzione, aprendo ogni giorno, anche passato, vedono i minuti di ritardo e possono ricostruire il quadro a mano.** Non è una falla del programma ma una scelta di organizzazione: vedi § 5 |
| 4 | Timbratura per conto di un'altra | QR e cifre a rotazione, valgono pochi secondi (`src/lib/timbrature/codice.ts`); il QR non si detta a voce; tetto ai tentativi (`src/app/api/teacher/timbrature/route.ts`, 429) e 20 codici sbagliati al giorno; ogni timbratura ha ora e metodo | Il **codice a 6 cifre dettato al telefono**, entro la sua validità, a chi è ancora a casa. Resta la traccia di ora e metodo, che permette di contestarla |
| 5 | Cookie dello schermo copiato | Credenziale di 32 byte nel cookie `kv_schermo`; nel database solo l'impronta SHA-256; segreto dei codici in tabella a parte (`timbrature_schermi`, `src/lib/timbrature/schermo.ts`); un nuovo abbinamento sostituisce il vecchio | Chi copia il cookie legge i codici finché la segreteria non ri-abbina lo schermo |
| 6 | Videochiamata col QR in diretta | Nessuna misura tecnica la impedisce; finestra di pochi secondi; la timbratura resta contestabile | Resta possibile, è un rischio organizzativo |
| 7 | Conservazione oltre il dovuto | La misura è `timbrature_pulizia()`, programmata ogni notte (`20261216123200_timbrature_cron.sql`). I trigger che vietano di cancellare prima dei 12 mesi (`timbrature_cancella_solo_vecchie`, `timbrature_non_si_svuota`) **proteggono il registro, non limitano la conservazione** | **Da verificare dopo il rilascio che il job sia davvero programmato e giri** (`cron.job`, `salute_cron_esiti()`). La pulizia non tocca presa visione, orari, turni, chiusure, regole e **schermi**; le notifiche stanno 12 mesi, i registri tecnici 30 giorni (90 gli errori) con un codice che identifica la persona; log della piattaforma [conservazione da verificare] |
| 8 | Excel scaricato sul PC di chi lo esporta | Solo il responsabile lo scarica (`src/app/api/admin/timbrature/esporta/route.ts`); celle di testo mai formule (`esporta.ts`) | Il file contiene timbrature, correzioni e decisioni di **tutte** e non si cancella da solo: [regola di conservazione del file: da decidere]. **Il log dell'esportazione registra sede, esito e numero di righe, non chi ha esportato** (`logRiga`, `route-sede.ts`): lo stato è quello del codice letto oggi, e la correzione è in corso da chi ha scritto la route; da riverificare |
| 9 | Prove in produzione | La sede di prova (`e2e00000…`) si ripulisce con `demo_ripristina_timbrature`, che rifiuta ogni altra sede | Basso |
| 10 | Notifiche a terzi | Le notifiche passano dai servizi di Google e di Apple, senza nomi nel testo | [fornitori e destinatari: da confermare con la consulente] |

## 4. Parere e consultazioni

[Parere della consulente del lavoro; eventuale accordo o autorizzazione: da inserire.]

## 5. Decisioni del titolare

Prima dell'accensione nelle tre sedi:

1. se base giuridica e articolo 4 sono a posto [risposta della consulente];
2. **se la segreteria può aprire ogni giorno senza limiti, o solo fino a 60 giorni indietro**, così che il quadro di mesi interi si ricostruisca solo dal responsabile (rischio 3);
3. se le tabelle che la pulizia non tocca (presa visione, orari, turni, chiusure, regole, schermi) vanno conservate senza limite o pulite;
4. chi è il responsabile di ogni sede, e la regola per il file Excel (dove si salva, per quanto, chi lo cancella);
5. se la prova di due settimane (giorni visibili ma fuori dai totali) basta a verificare i rischi 1 e 4.

Decisione: [accendere / accendere con modifiche / non accendere] · Data: [data] · Firma: [firma]
