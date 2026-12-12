# «No» dopo l'invio e spunta «non comunicare» · piano breve

> Per chi esegue: prove rosse prima del codice, una tappa alla volta. Richiesta della regia dell'11/12/2026, sul ramo
> `landing-visita` (PR verso `main` già aperta, niente unione).

**Obiettivo.** Due strade perché una famiglia che non vuole essere comunicata a Meta e Google non lo sia più:
(1) il «No» dato nel riquadro DOPO aver inviato il modulo con «Accetto» arriva alla scheda; (2) la segreteria può
segnare sulla scheda «Non comunicare a Meta e Google», che vince su tutto.

**Spec.** File 51 del brain (approvato il 10/12/2026, «fuori chi sceglie No»), l'informativa `/visita/privacy`
(«chi non vuole può scriverci in qualsiasi momento») e il messaggio della regia dell'11/12/2026. Ricalco:
`non_contattare` (colonna + istante sulla scheda, PATCH della segreteria, evento `modificata` con `dati.campi`).

## Vincoli

- Mai dati personali negli indirizzi né nei log; la famiglia si riconosce solo da `r`, l'identificativo casuale
  della richiesta (già salvato come `dati.evento` della `richiesta_sito`).
- Porta pubblica sotto `/api/public/`, tetto per indirizzo PRIMA del corpo, corpo zod, risposta uguale che `r`
  esista o no.
- Vale solo da «sì» a «no»: un «Accetto» nel riquadro dopo un «No» nel modulo non tocca la scheda.
- Script di ogni pagina entro 8 KB, sintassi vecchia.
- Migrazione additiva. Nessun tipo di evento nuovo (il CHECK resta com'è). NON va in `MIGRAZIONI_ATTESE_AL_MERGE`:
  nessuna delle tre guardie delle fotografie la segnala, e il lucchetto «nessuna voce morta» rifiuta la voce
  (provato l'11/12/2026). La applica comunque l'integrazione al merge, come ogni migrazione.
- Spunta messa dopo che la visita è partita: non si richiama niente.

## Tappe

1. **Migrazione** `20261211094117_crm_non_comunicare_annunci.sql`: `crm_schede.non_comunicare_annunci boolean NOT
   NULL DEFAULT false`, `non_comunicare_annunci_il timestamptz`; indice parziale su `crm_eventi ((dati->>'evento'))
   WHERE tipo = 'richiesta_sito'` (la porta pubblica cerca `r` lì).
2. **Scelta sui cookie della scheda** (`src/lib/crm/scelta-cookie.ts`, pura + lettura): la più recente fra le
   richieste dal sito con `cookie` sì/no e i «No» arrivati dopo (evento `modificata`, `dati.campi = 'cookie'`,
   `autore_via = 'sistema'`). Codici ed età come prima. Usata da `visita-fissata.ts` e dalla porta.
3. **Decisione** (`visita-fissata.ts`): `nonComunicare` è il primo controllo (motivo `non-comunicare`), prima del
   collaudo. Prove: vince su «Accetto», interruttore, collaudo col codice; «No» dopo + visita dall'agenda e
   dall'assistente → niente; «No» dopo e poi un modulo nuovo con «Accetto» → si manda.
4. **Porta** `POST /api/public/visita/ritiro` `{ r }` → sempre 204 (400 corpo storto, 429 tetto). Se `r` è di una
   richiesta di una scheda non anonimizzata e la scelta attuale non è già «no», scrive l'evento. Una riga di log.
5. **Script**: la pagina di grazie ricorda `r` nel cookie tecnico `kv_richiesta` (Path=/visita, 180 giorni); il
   «No» del riquadro o del modulo, se prima non era «No» e `kv_richiesta` c'è, lo manda alla porta e poi lo
   cancella. Prove Playwright: da grazie, da `/visita` giorni dopo (stesso browser), «Accetto» dopo «No» non
   manda niente, senza `kv_richiesta` non manda niente.
6. **Spunta sulla scheda**: `PATCH /api/admin/crm/schede/[id]` `{ nonComunicareAnnunci }` (503 senza colonne),
   evento `modificata` `{campi:'non_comunicare_annunci', acceso}`; riquadro «Meta e Google» nella scheda con
   conferma; righe dello storico per la spunta e per il «No» dalla pagina; testi it/en senza «lead».
7. **Documenti e verifica**: PRD, `docs/env.md` se serve, gate completo, e2e locale, revisione su Sonnet, push,
   controlli della PR.

## Da proporre (non cambiare): l'informativa

«Come dire di no» e la riga sui cookie («resta un solo cookie nostro») vanno riscritte per dire le due strade e
il cookie `kv_richiesta`: il testo si propone alla regia, lo approva Luigi.
