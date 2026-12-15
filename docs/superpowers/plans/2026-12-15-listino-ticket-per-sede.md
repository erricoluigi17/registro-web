# Listino ticket mensa per sede — piano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ogni sede scrive nelle impostazioni il prezzo del ticket singolo e dei pacchetti, e le tre schermate di vendita propongono l'importo, sempre correggibile.

**Architecture:** una libreria pura calcola la proposta dal listino; un caricatore unico legge il listino di una sede; un componente mostra voci, composizione e avviso. Impostazioni, «Nuovo acquisto», pannello «Ticket mensa» e «Componi il pagamento» li usano. L'importo a schermo è DERIVATO: `importoScritto ?? proposta`, senza effetti che copiano stato.

**Tech Stack:** Next.js, React, next-intl, zod 4, vitest 4, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-listino-ticket-per-sede-design.md`

## Global Constraints

- Nessuna migrazione: `admin_settings.ticket_pacchetti` resta `[{ label, pezzi, costo }]`, `costo` = prezzo dell'intera voce; `pezzi = 1` è il ticket singolo.
- Conti in centesimi interi.
- Testi in `messages/it` e `messages/en`, stesse chiavi. Mai `console.*`: `logClient` / `logEvento`. Nei log solo codici, numeri e uuid.
- Ogni richiesta alle impostazioni porta `scuola_id`.
- Gate: `npx eslint . --max-warnings 0` · `npx tsc --noEmit` · `npx vitest run` · `npm run build`. E2E solo in CI.

## Review Focus

- Il listino arriva DOPO che la segreteria ha già scritto un importo: il suo importo resta (Compito 4).
- Listino non caricato (403, rete): nessun importo preimpostato, avviso e «Riprova» (Compiti 3, 4, 5).
- Impostazioni non caricate: il modulo non si mostra, così un salvataggio non cancella il listino vero (Compito 3).
- Si passa a un bambino di un'altra sede: quantità e importo ripartono dal listino nuovo (Compiti 5, 6).
- Importo vuoto: non parte una ricarica gratuita per sbaglio (Compito 5).

---

### Compito 1: calcolo della proposta

**Files:** Create `src/lib/pagamenti/listino-ticket.ts` · Test `__tests__/lib/listino-ticket.test.ts`

**Produces:**
- `interface VoceListino { label: string; pezzi: number; costo: number }`
- `leggiListino(grezzo: unknown): VoceListino[]` — scarta ciò che non ha pezzi interi ≥ 1 e costo finito ≥ 0; il singolo per primo, poi l'ordine salvato
- `interface Proposta { totale: number; pacchetti: { label: string; pezzi: number; volte: number }[]; singoli: number }`
- `proponiImporto(listino: VoceListino[], quantita: number): Proposta | null`
- `quantitaConveniente(listino: VoceListino[], quantita: number): { quantita: number; totale: number } | null`
- `costoUnitarioProposto(listino: VoceListino[], quantita: number): string` — `''` se non esatto al centesimo

- [ ] Test rosso: con `[{ '', 1, 4 }, { 'TICKET MENSA', 20, 60 }]` totali 1→4, 5→20, 18→72, 20→60, 21→64, 40→120; quantità 0, 1.5, NaN → `null`; senza singolo 20→60 e 21→`null`; listino vuoto → `null`; 3 × 0,1 € = 0,3; due pacchetti (10 a 35 €, 20 a 60 €) 30→95. `quantitaConveniente`: 14→`null`, 15→20/60, 18→20/60, 20→`null`, 35→40/120. `costoUnitarioProposto`: 1→'4', 20→'3', 40→'3', 21→''. `leggiListino`: `null`, oggetto, voci con pezzi 0 / 1.5 / costo mancante → scartate.
- [ ] `npx vitest run __tests__/lib/listino-ticket.test.ts` → rosso, modulo assente
- [ ] Implementare; stesso comando → verde
- [ ] Commit

### Compito 2: il server controlla il listino

**Files:** Create `src/lib/validation/listino-ticket.ts` · Modify `src/app/api/admin/settings/route.ts` (schema PATCH, log dopo l'upsert) · Test `__tests__/api/settings-listino-ticket.test.ts` (impianto di `settings-scope-sede.test.ts`)

**Produces:** `zListinoTicket` (array ≤ 50 di `{ label: string ≤ 80, pezzi: intero 1–1000, costo: 0–100000 con al massimo due decimali }`, una sola voce con `pezzi = 1`).

- [ ] Test rosso: listino valido → 200 e scritto sulla sede dichiarata; pezzi 1.5, pezzi 0, costo −1, costo 3,333, costo `null`, due voci da 1 pezzo → 400 e nessuna scrittura; PATCH senza `ticket_pacchetti` invariata; salvataggio riuscito → `logEvento('config', 'info', { esito: 'listino-ticket-salvato', scuola_id, n })`
- [ ] Rosso, implementare (`ticket_pacchetti: zListinoTicket.optional()` fra gli override), verde, commit

### Compito 3: impostazioni della sede

**Files:** Create `src/components/features/admin/pagamenti/carica-listino-ticket.ts` · Modify `src/components/features/admin/settings/SettingsPanel.tsx` (`TicketSettings`), `messages/{it,en}/adminSettings.json` · Test `__tests__/components/SettingsPanel-listino-ticket.test.tsx`

**Produces:** `caricaListinoTicket(o: { userId: string; sede: string; contesto: string }): Promise<{ ok: true; listino: VoceListino[] } | { ok: false }>` — non rigetta mai; registra `${contesto}-non-caricati`, `${contesto}-risposta-inattesa`, `${contesto}-sede-diversa` con gli stessi livelli di `TicketMensaPanel.loadPacchetti`.

- [ ] Test rosso: la GET porta `scuola_id`; singolo e pacchetto compaiono con «3,00 € l'uno»; salvando dopo aver scritto 4 la PATCH porta `scuola_id` e `[{ label: 'Ticket singolo', pezzi: 1, costo: 4 }, { label: 'TICKET MENSA', pezzi: 20, costo: 60 }]`; singolo vuoto → nessuna voce da 1; pacchetto senza costo, con pezzi 1 o 1.5 → messaggio e nessuna PATCH; GET 403 → avviso con «Riprova», nessun campo e nessun «Salva»; cambio di sede → si rilegge
- [ ] Rosso, implementare, verde, commit

### Compito 4: «Nuovo acquisto» in Mensa

**Files:** Create `src/components/features/admin/pagamenti/PropostaListino.tsx` · Modify `QuickAcquistoModal.tsx`, `messages/{it,en}/adminContabilita.json` · Test `__tests__/components/QuickAcquistoModal.test.tsx`

**Produces:** `PropostaListino(props: { listino: VoceListino[]; quantita: number; importo: number | null; onScegli: (pezzi: number) => void; onUsaListino: () => void })` — pulsanti delle voci; riga «Da listino: …»; «Usa il prezzo di listino» quando `importo` è scritto e diverso; avviso di convenienza.

- [ ] Test rosso: listino di Giugliano → importo 4 all'apertura; 21 → 64; pulsante del pacchetto → 20 e 60; importo 3,50 poi quantità 20 → resta 3,50 e «Usa il prezzo di listino» porta a 60; 18 → avviso con 20 e 60,00; importo scritto prima che il listino arrivi → resta; GET 403 → importo vuoto, avviso e «Riprova»; la ricarica parte con `pezzi` e `costo` mostrati; altre categorie → nessuna GET del listino
- [ ] Rosso, implementare, verde, commit

### Compito 5: pannello «Ticket mensa»

**Files:** Modify `TicketMensaPanel.tsx`, messaggi · Test `TicketMensaPanel.test.tsx`, `TicketMensaPanel-multisede.test.tsx`

- [ ] Test rosso: si apre su 1 ticket al prezzo del singolo; 21 → 64; senza listino importo vuoto e «Ricarica» si ferma con un messaggio, senza POST; 0 scritto → POST con `costo: 0`; cambio di sede → si riparte dal listino nuovo
- [ ] I test che codificavano 10 pezzi a 50 € si aggiornano scrivendo quantità e importo
- [ ] Rosso, implementare (`loadPacchetti` usa `caricaListinoTicket` con `contesto: 'ticket-mensa-pacchetti'`), verde, commit

### Compito 6: «Componi il pagamento»

**Files:** Modify `ComposizioneBonifico.tsx`, messaggi · Test `ComposizioneBonifico.test.tsx`, `ComposizioneBonifico-dall-alunno.test.tsx`

- [ ] Test rosso: scelto il bambino con quantità 1 → costo 4; quantità 20 → 3; 21 → vuoto con la nota «usa due righe»; costo scritto a mano → non cambia con la quantità; bambino di un'altra sede → costo della sede nuova se non scritto a mano
- [ ] Rosso, implementare (campo `costoManuale: boolean` nella riga), verde, commit

### Compito 7: PRD, gate, PR

- [ ] Voce datata nel PRD · gate completi · revisione dell'intero ramo · PR · attesa dei controlli in background
- [ ] Dopo il sì del titolare: merge, attesa di `main`, poi il listino di Giugliano (istruzione mostrata prima):

```sql
UPDATE public.admin_settings
SET ticket_pacchetti = '[{"label":"Ticket singolo","pezzi":1,"costo":4},{"label":"TICKET MENSA","pezzi":20,"costo":60}]'::jsonb
WHERE scuola_id = (SELECT id FROM public.schools WHERE nome = 'Kidville Giugliano')
  AND ticket_pacchetti = '[{"label":"TICKET MENSA","pezzi":20,"costo":60}]'::jsonb;
```
