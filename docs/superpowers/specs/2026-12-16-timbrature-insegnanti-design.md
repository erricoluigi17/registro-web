# Timbrature delle insegnanti — progetto

Data: 2026-12-16 · Stato: approvato dal titolare il 2026-12-16 · Piano: `docs/superpowers/plans/2026-12-16-timbrature-insegnanti.md`

## Perché

Un ritardo oggi si conosce solo se qualcuno lo scrive sul calendario. Il titolare vuole sapere la mattina stessa chi non è
entrata, e a fine mese avere un quadro dei ritardi **non comunicati**. Un avviso dato la mattina stessa non è congruo anticipo.

**Non è** uno strumento di sanzione automatica: niente trattenute, niente richiami, nessuna decisione presa dal programma.

## Decisioni del titolare

| Tema | Scelta |
|---|---|
| Come si timbra | QR su uno schermo all'ingresso (iPhone e Android) oppure codice a 6 cifre |
| Contro il passaparola | QR e codice cambiano di continuo |
| Schermo | il PC della segreteria |
| Orario | 8-16 per tutte, con eccezioni per persona |
| Tolleranza | 10 minuti |
| App dell'insegnante | registra **solo** entrate e uscite; nessun «Farò tardi», nessuna comunicazione |
| Comunicato o no | lo decide segreteria o direzione, aprendo quel giorno |
| Ritardi concordati prima | li registra la segreteria o la direzione |
| Avviso del mattino | titolare (responsabile della sede) e segreteria, solo notifica dell'app |
| Quadro mensile | solo il responsabile; ogni insegnante vede il proprio |
| Partenza | tre sedi insieme, due settimane di prova senza conseguenze |

## Regole del calcolo

1. I minuti si contano dall'inizio del turno: ingresso alle 8:17 = 17 minuti. Sotto la tolleranza la giornata è puntuale.
2. Il programma non decide mai che un ritardo è «non comunicato»: finché nessuno sceglie è «da decidere».
3. Chi non timbra è «non timbrato», mai «in ritardo».
4. Un'entrata concordata sposta l'ora attesa di quel giorno. Entro ora concordata + tolleranza il ritardo è già «comunicato»;
   oltre, è «da decidere». Una decisione esplicita prevale sempre.
5. L'assenza la segna la segreteria, senza motivo e senza testo libero. Se la persona ha timbrato, vince la timbratura.
6. Ogni decisione è firmata (chi, quando) e quella precedente resta leggibile. Vale l'ultima.
7. Una timbratura non si modifica: la correzione è una riga nuova che indica quella sostituita.
8. Orario e tolleranza hanno una **data di inizio validità**: cambiarli non ricalcola i giorni passati.
9. I giorni prima dell'accensione non contano. I giorni di prova si vedono, ma restano fuori dai totali.
10. La funzione nasce spenta e si accende e si spegne per sede da Impostazioni → Timbrature insegnanti, oltre che dalla pagina Timbrature.

## Codici a rotazione

QR ogni 10 secondi, cifre ogni 20; vale anche il valore appena passato (QR al massimo 20 secondi, cifre 40). I secondi si
regolano per sede. Il QR porta 16 caratteri (`KVT1:` + 16), le cifre sono un valore diverso: il QR non si può dettare a voce.
Una videochiamata in diretta con chi sta davanti allo schermo resta possibile: nessun codice a schermo la impedisce.

## Riservatezza

- Conservazione 12 mesi. Solo entrate e uscite: niente GPS, niente biometria, niente immagini (la fotocamera legge il QR sul
  telefono e non invia né salva niente).
- Prima della prima timbratura l'insegnante vede l'informativa; senza presa visione non si timbra (art. 4, c. 3, L. 300/1970).
- Notifiche e log senza nomi. Tabelle chiuse ai ruoli `anon` e `authenticated`.
- L'uso del telefono personale è facoltativo: chi non vuole viene segnata dalla segreteria.

## Strade scartate

- **GPS/geofence**: più invasivo, e dice dove sei, non che sei entrata.
- **Face ID**: dato biometrico, sproporzionato.
- **QR stampato**: si fotografa una volta e vale per sempre.
- **Pulsante «Farò tardi»**: scartato dal titolare.

## Criteri di accettazione della prova

Almeno 95% degli ingressi entro 2 minuti dal foglio alla porta, nessuna puntuale segnata in ritardo; stesso risultato nel
ricalcolo alla cieca dai dati grezzi; nessun codice accettato nei 10 tentativi di passaparola; almeno 95% dei QR letti al primo
colpo; meno di 1 avviso sbagliato su 10 nella seconda settimana.
