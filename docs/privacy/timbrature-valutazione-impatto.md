# Timbrature delle insegnanti — valutazione d'impatto (breve)

> **Bozza da confermare con la consulente del lavoro.** Le misure indicate sono quelle che il codice del ramo applica oggi; le parti fra parentesi quadre sono da completare.

## 1. Descrizione

Le insegnanti timbrano entrata e uscita col telefono: leggono un QR mostrato su uno schermo all'ingresso (il PC della segreteria) oppure scrivono un codice a 6 cifre. QR e codice cambiano di continuo. Il server scrive la timbratura con la **propria** ora (`timbratura_registra`, migrazione `20261216120902_timbrature_insegnanti.sql`), mai quella del telefono. Ogni mattina un controllo (`timbrature_controllo_tick`, ogni 5 minuti) manda una notifica al responsabile e alla segreteria su chi non è entrata. Il quadro del mese lo vede solo il responsabile della sede e si esporta in Excel.

Dati: persona, sede, verso, ora, modo, correzioni con firma, assenze ed entrate concordate (senza motivo), decisione «comunicato / non comunicato» con firma. Niente posizione, immagini, biometria, motivi di salute. Conservazione: 12 mesi (rischio 7). Informativa: `docs/privacy/timbrature-informativa-personale.md`; senza presa visione non si timbra.

## 2. Necessità e proporzionalità

- **Scopo**: sapere la mattina stessa di un ritardo e avere a fine mese il quadro dei non comunicati. [Base giuridica e garanzie dell'art. 4 L. 300/1970: da confermare con la consulente.]
- **Alternative scartate** (progetto 2026-12-16): posizione (dice dove sei, non che sei entrata), riconoscimento del volto (biometria, sproporzionato), QR stampato (si fotografa una volta e vale per sempre).
- **Meno dati possibili**: solo entrate e uscite; nessun pulsante «farò tardi»; assenze senza motivo.
- **Nessuna decisione automatica**: «non comunicato» lo decide una persona, firmata; niente trattenute né richiami.
- **Telefono personale facoltativo**: chi non vuole viene segnata dalla segreteria, senza conseguenze.

## 3. Rischi e misure

| # | Rischio per le persone | Misura adottata (dove) | Rischio che resta |
|---|---|---|---|
| 1 | Ritardo segnato per errore (PC spento, telefono scarico, rete assente) | Chi non timbra è «non timbrato», mai «in ritardo» (`src/lib/timbrature/giornata.ts`); nessuna timbratura in coda offline; correzione a mano con ragione da elenco, firmata, che non cancella l'originale (`timbrature_personale`, colonna `annulla_id`, trigger `timbrature_non_si_modifica`); «da decidere» finché una persona non sceglie | Una persona deve accorgersi dell'errore: basso, ma non nullo |
| 2 | Controllo a distanza dell'attività | Nessuna posizione, nessuna immagine; solo ora e sede di una timbratura volontaria; informativa e presa visione prima di timbrare (`src/lib/timbrature/informativa.ts`, tabella `informative_personale_viste`) | Registro delle presenze, per sua natura. [Accordo o autorizzazione ex art. 4: da confermare] |
| 3 | Quadro dei ritardi visto da chi non deve | Il quadro è del solo responsabile indicato per la sede, nessun ruolo basta da solo (`src/lib/timbrature/accesso.ts`, `eResponsabile`); tabelle chiuse a `anon` e `authenticated` (RLS senza policy, privilegi solo a `service_role`); notifiche e log senza nomi | Un responsabile che inoltra il quadro: organizzativo |
| 4 | Timbratura fatta per conto di un'altra | QR e cifre a rotazione, valgono pochi secondi (`src/lib/timbrature/codice.ts`); il QR non si può dettare a voce; tetto ai tentativi per persona (`src/app/api/teacher/timbrature/route.ts`, rate limit, 429); tentativi sbagliati tracciati senza il codice | Un'amica che timbra col **proprio** telefono davanti allo schermo: non impedibile |
| 5 | Cookie dello schermo copiato | Il cookie `kv_schermo` ha 32 byte casuali, nel database c'è solo l'impronta SHA-256 e il segreto dei codici sta in una tabella a parte (`timbrature_schermi`, `src/lib/timbrature/schermo.ts`); un nuovo abbinamento sostituisce il vecchio; `visto_il` mostra l'uso | Chi copia il cookie legge i codici finché la segreteria non ri-abbina lo schermo |
| 6 | Videochiamata col QR in diretta | Nessuna misura tecnica lo impedisce (dichiarato nel progetto); la finestra utile è di pochi secondi; ogni timbratura ha ora, sede e modo, e può essere contestata e corretta | Resta possibile: è un rischio organizzativo, non tecnico |
| 7 | Conservazione oltre il dovuto | `timbrature_pulizia()` ogni notte (job `timbrature-pulizia`, migrazione `20261216123200_timbrature_cron.sql`); un trigger vieta di cancellare prima dei 12 mesi (`timbrature_cancella_solo_vecchie`) e di svuotare il registro (`timbrature_non_si_svuota`) | La pulizia **non** tocca presa visione, orari, turni, chiusure, regole e schermi; e tiene una riga vecchia finché una recente la corregge. Da decidere se e quando cancellarle [decisione del titolare] |
| 8 | Excel scaricato sul PC di chi lo esporta | L'esportazione la può fare solo il responsabile (`src/app/api/admin/timbrature/esporta/route.ts`); le celle di testo non diventano mai formule (`src/lib/timbrature/esporta.ts`); l'esportazione è registrata nel log (senza nomi) | Il file vive sul PC di chi lo scarica, fuori dal controllo del sistema: istruzioni al responsabile di cancellarlo dopo l'uso e di non inoltrarlo [da inserire] |
| 9 | Prove e dati di test in produzione | La sede di prova (uuid `e2e00000…`) si ripulisce con `demo_ripristina_timbrature`, che rifiuta ogni altra sede | Basso |

## 4. Parere e consultazioni

[Parere della consulente del lavoro; eventuale accordo sindacale o autorizzazione: da inserire.]

## 5. Decisione da prendere

Il titolare decide, prima dell'accensione nelle tre sedi:

1. se la base giuridica e le garanzie sono sufficienti [da confermare con la consulente];
2. se le tabelle che la pulizia non tocca (presa visione, orari, turni, chiusure, regole) vanno conservate senza limite o pulite anche loro;
3. chi è il responsabile di ogni sede e come si istruisce sull'uso del file Excel;
4. se la prova di due settimane (giorni visibili ma fuori dai totali) basta a verificare i rischi 1 e 4 prima dell'accensione vera.

Decisione: [accendere / accendere con modifiche / non accendere] · Data: [data] · Firma: [firma]
