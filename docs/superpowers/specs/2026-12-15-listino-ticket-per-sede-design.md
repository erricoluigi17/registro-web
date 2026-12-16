# Listino ticket mensa per sede — progetto

**Approvato dal titolare il 15/12/2026** (pagina «Listino ticket mensa per sede», risposta «Sì, approvo»).

## Perché

Il prezzo del ticket singolo non è scritto da nessuna parte: la segreteria lo batte a mano a ogni vendita, e
fra le voci di Giugliano ci sono importi che non corrispondono a nessun prezzo (4,01 € · 2,50 €). Parole del
titolare: «i ticket singoli 4 euro, il pacchetto da 20 ticket 3 euro ciascuno. ma queste devono essere voci
che ogni sede puo modificare per se dalle impostazioni».

## Cosa deve succedere

- **Impostazioni della sede.** «Pacchetti ticket mensa» diventa «Listino ticket mensa»: in cima il prezzo del
  ticket singolo, sotto i pacchetti (nome, pezzi, costo totale) con il prezzo a ticket calcolato. Legge e
  salva la sede scelta; un caricamento fallito si vede.
- **Vendita.** «Nuovo acquisto» in Mensa e il pannello «Ticket mensa» mostrano le voci del listino e
  propongono l'importo secondo la quantità. «Componi il pagamento» propone il costo a ticket secondo la
  quantità.
- **L'importo è proposto e si può correggere.** Il listino è quello della sede del bambino. Senza listino non
  si propone niente.

## Regole

1. Il ticket singolo è la voce del listino con `pezzi = 1` (`admin_settings.ticket_pacchetti`). `costo` resta
   il prezzo dell'INTERA voce. Nessuna migrazione.
2. Proposta: prima i pacchetti, dal più grande, poi i singoli. Con 4 € e 20 a 60 €: 5 → 20 €, 20 → 60 €,
   21 → 64 €, 40 → 120 €. Se resta un avanzo e il singolo non ha prezzo, nessuna proposta.
3. Se una quantità maggiore costa uguale o meno, un avviso lo dice (18 → «20 ticket costano 60,00 €»).
   L'importo non cambia da solo.
4. Un importo scritto a mano non viene toccato cambiando la quantità. Accanto compare il prezzo di listino,
   con un pulsante per usarlo.
5. Il server controlla il listino al salvataggio (pezzi interi ≥ 1, costo ≥ 0 con due decimali, un solo
   prezzo per il singolo). Non blocca una vendita per l'importo.
6. Il listino lo cambia chi oggi può aprire le impostazioni di quella sede.
7. Al rilascio si scrive 4,00 € per il singolo di Giugliano. Aversa e Cesa restano vuote.

## Non cambia

Accredito dei pasti, schermate delle famiglie (il listino lo leggono solo quelle della segreteria), vendite e
saldi già registrati. Le 17 voci con importi insoliti e i 61 incassi doppi restano fuori.

## Strade valutate

- **Voce da 1 pezzo nel listino che c'è già (scelta).** Nessuna modifica al database.
- Campo nuovo nel database per il singolo: identico a schermo, più rischio al rilascio.
- Pacchetti a prezzo unitario («3 €»): cambierebbe il significato dei dati esistenti, lo stesso equivoco
  fra prezzo del pacchetto e prezzo unitario corretto con la PR 342.

## Decisioni di chi scrive

- Il pannello «Ticket mensa» si apriva su 10 pezzi a 50 €, un prezzo di nessuna sede. Ora parte da 1 ticket;
  l'importo è quello del listino, oppure vuoto. Vuoto non si registra: per una ricarica in omaggio si scrive 0.
- In «Componi il pagamento» una riga ha un costo unitario solo: 21 ticket si scrivono su due righe (20 e 1),
  e la schermata lo dice.
