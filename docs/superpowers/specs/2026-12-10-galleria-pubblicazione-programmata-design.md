# Galleria — pubblicazione programmata di foto e video

Progetto approvato dal titolare il 10/12/2026. Piano di dettaglio:
`docs/superpowers/plans/2026-12-10-galleria-pubblicazione-programmata.md`.

## Perché

Oggi foto e video della galleria escono **subito**: `galleria_media_v2` non ha né bozza né data di
uscita, e l'avviso «Nuovi contenuti in galleria» parte al caricamento. Insegnanti e segreteria
vogliono caricare quando hanno tempo e far uscire i contenuti a un **giorno e un'ora** scelti:

- più tardi nello stesso giorno (carico al mattino durante l'attività, esce all'uscita da scuola);
- un giorno futuro preciso (una festa, una sorpresa per le famiglie, la fine di una gita).

## Che cosa deve succedere

1. Al caricamento si sceglie «Subito» oppure «Programma»; con «Programma» si indicano giorno e ora.
   La scelta vale per tutte le foto e i video di quel caricamento.
2. Fino a quell'ora le famiglie non vedono niente e non ricevono avvisi.
3. All'ora scelta i contenuti escono e parte l'avviso alle famiglie.
4. Chi ha caricato trova i contenuti in una sezione «Programmate», raggruppati per orario, e può
   **cambiare orario**, **pubblicare subito**, **eliminare**.

## Decisioni del titolare

| # | Decisione |
|---|---|
| 1 | Giorno **e ora** a ogni caricamento. Niente orario fisso di sede. |
| 2 | Il contenuto resta nascosto finché un controllo **ogni minuto** non lo sblocca; nello stesso passo ricontrolla la liberatoria, lo fa uscire e avvisa. Se il controllo si ferma, il contenuto resta nascosto. |
| 3 | Si programma al massimo **60 giorni** avanti. |
| 4 | Sezione «Programmate» con le tre azioni. Agisce chi oggi può eliminare quel media. |
| 5 | All'uscita **un solo avviso** per famiglia. Per la famiglia il contenuto è «di quel momento»: in cima alla galleria e in «Foto di oggi». |
| 6 | Foto di gruppo a cui nel frattempo manca una liberatoria: **non esce**, resta ferma, chi l'ha caricata viene avvisata. |
| 7 | Un video non ancora pronto all'ora scelta esce appena è pronto. |

## Scelte dell'assistente (dichiarate al titolare con il piano, non corrette)

- La decisione 6 vale anche per i **video programmati**; i video «Subito» restano come oggi.
- Un contenuto di classe o di sede programmato lo vede **chi è in classe il giorno dell'uscita**.
- «Un solo avviso» è **per insegnante**, come oggi.
- La push arriva 2-7 minuti dopo l'ora scelta (2 di raccolta, più il giro delle push ogni 5).
- Si può programmare a cavallo del cambio d'anno scolastico; il contenuto resta dell'anno di
  caricamento.
- Ripristinare dal cestino un contenuto programmato **non lo pubblica**: resta fermo.
- Un orario già passato all'arrivo (telefono senza rete, video lento) fa uscire il contenuto al giro
  successivo; mai un rifiuto.
- Programmazione e data di competenza passata insieme: 400.
- Un video ancora in conversione ha solo «Elimina».
- «Cambia orario» chiede un orario futuro; per uscire prima c'è «Pubblica subito».
- L'insegnante vede in «Programmate» lo stesso perimetro della sua galleria; la segreteria tutta la
  sede, da `/admin/gallery`.

## Che cosa NON si fa

- Orario fisso di sede, approvazione della segreteria prima dell'uscita, album.
- Modifiche al codice nativo (Swift/Java) o un rilascio sugli store.
- Unire in un solo avviso i contenuti di insegnanti diverse.
- Ritiro selettivo delle notifiche già spedite.

## Che cosa non deve MAI succedere

- Una famiglia vede un contenuto prima dell'ora scelta, da qualunque strada (galleria, «Foto di
  oggi», diario, link firmato, segnalazione, query diretta col proprio token).
- Un avviso alle famiglie nasce prima dell'uscita (la campanella non filtra l'ora di invio).
- Una foto di gruppo esce senza la liberatoria di tutti i bambini taggati.
- Chi ha chiesto «Programma» ottiene un'uscita immediata perché manca una colonna, una funzione o
  il server è una versione vecchia.

## Strade considerate

| Strada | Esito |
|---|---|
| **Stato nascosto + giro ogni minuto** (lo schema delle News) | **Scelta.** Fail-closed; liberatoria ricontrollata prima dell'uscita; uscita e avviso insieme. |
| Filtro a tempo in lettura (`<= now()`), come `pagamenti.visibile_dal` | Scartata: la liberatoria non si può ricontrollare prima dell'uscita, e a giro fermo i contenuti escono senza avviso. |
| Tabella d'attesa separata | Scartata: cestino, diritto all'oblio e pulizia dei file orfani andrebbero rifatti per i contenuti in attesa. |

## Disegno

### Dati

`galleria_media_v2` prende cinque colonne, tutte NULL sulle righe esistenti (che restano visibili):

| Colonna | Significato |
|---|---|
| `programmata_per timestamptz` | Non NULL = in attesa, **nascosta** alle famiglie. |
| `pubblicata_il timestamptz` | Quando è uscita. Data effettiva per le famiglie: `coalesce(pubblicata_il, created_at)`. |
| `annuncio_il timestamptz` | Quando l'avviso alle famiglie è stato accodato. Serve a ritentare. |
| `trattenuta_il timestamptz` | Ferma: non esce da sola. |
| `trattenuta_motivo text` | `'liberatoria'` oppure `'ripristino'`. |

Due CHECK di coerenza (`trattenuta_il` solo con `programmata_per`; `pubblicata_il` solo senza) e due
indici parziali (in attesa; uscite senza annuncio). `video_intents.programmata_per` porta l'orario
fino alla pubblicazione del video. Le colonne nuove entrano in
`anno_colonne_esenti('galleria_media_v2')`.

### Porta unica d'uscita

Un contenuto con `programmata_per` nasce sempre nascosto ed esce solo da
`galleria_programmate_rilascia(p_media_id, p_subito, p_limite)`: prende le righe scadute con
`FOR UPDATE SKIP LOCKED`, ricontrolla la liberatoria (≥2 taggati ⇒ tutti con `consenso_privacy` e
nella sede del media), poi fa uscire oppure trattiene. La chiamano il giro e «Pubblica subito».

### Letture

- La guardia vera è in SQL: `media_visibili_genitore` esclude le righe con `programmata_per`, e la
  policy RLS del genitore la chiama già. `galleria_pagina_genitore` ordina e filtra sulla data
  effettiva.
- Le letture col service-role passano da `src/lib/gallery/cestino.ts`: `soloVive` diventa «viva e
  uscita», così ogni lettura già dichiarata eredita il filtro. Chi deve vedere anche le programmate
  lo dichiara con `soloProgrammate` o `viveAncheProgrammate(q, motivo)`.
- Al genitore la proiezione espone la data effettiva al posto di `created_at`.

### Scritture

- Foto: `POST /api/gallery` con `programmata_per`; RPC nuova a nome distinto
  `gallery_publish_photo_programmata`. Nessun overload e nessun DEFAULT aggiunto a firme esistenti.
- Video: `POST /api/video-uploads` con `programmata_per`; RPC nuova
  `video_galleria_intent_apri_programmata`; un trigger copia l'orario dall'intento alla riga.
- `PATCH /api/gallery/programmate` (route propria, permessi del DELETE riusati): `{ ids, azione }` con
  `azione` = `cambia_orario` (più `programmata_per`) oppure `pubblica_subito`; un esito per ogni id.
- Per un video programmato la pubblicazione automatica non avvisa le famiglie: lo fa il giro, all'uscita.
- A funzione o colonna assente (DB della CI non migrato) «Programma» risponde 503; «Subito»
  funziona come oggi.

### Giro e avvisi

- Job `galleria-programmate`, ogni minuto, con chiamata HTTP solo se c'è lavoro; route
  `POST /api/gallery/programmate/cron`.
- L'avviso alle famiglie nasce solo all'uscita, con `notificaGenitoriGalleria`.
- L'autore di un contenuto fermo riceve un avviso del tipo nuovo
  `galleria_programmata_trattenuta`, senza nomi di bambini.

### Schermate

- `/teacher/gallery`, passo di caricamento: «Subito / Programma», giorno e ora, riga che dice
  quando usciranno, bottone «Programma N contenuti».
  La riga dice «Fino ad allora le famiglie non li vedono» (una collega della stessa classe li vede
  fra le programmate).
- `/teacher/gallery`, sezione «Programmate» sopra la griglia: gruppi per orario con le tre azioni;
  gruppo «Ferme» con il motivo e «Apri e correggi», che apre i contenuti fermi e fa ritentare,
  cambiare orario o eliminare (non c'è un editor dei tag: in galleria oggi non esiste).
- `/admin/gallery`: filtro «Programmate» per la sede.

## Vincoli

- Ramo secondario; PRD aggiornato; log su ogni percorso nuovo; `withRoute`, zod, gate di ruolo.
- Le migrazioni le applica l'integrazione al merge. Il DB della CI non è migrato: il codice degrada
  pulito su `PGRST204` / `42703` / `PGRST202`.
- Mai dati personali in log, test, commit: il repository è pubblico.

## Lasciato a chi costruisce

Nomi dei messaggi i18n, forma esatta dei componenti, dettaglio dei test, e i punti elencati in «Da
verificare prima di scrivere codice» nel piano.
