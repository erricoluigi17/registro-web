# Animazioni di marchio, consegna 1 di 4: base e Sindaco — piano

> **Per chi esegue:** SUB-SKILL RICHIESTA: superpowers:executing-plans (o superpowers:subagent-driven-development), un compito alla volta. I passi usano le caselle `- [ ]`.

**Obiettivo:** portare nell'app il Sindaco animato in sette punti: due aperture, accesso, home, festa, domanda inviata, elenchi vuoti.

**Architettura:** un motore piccolo (`src/lib/marchio/`) campiona funzioni del tempo e le consegna a `element.animate`. Il componente
`<Sindaco gesto>` compone quattro WebP e nasconde tempi e curve; le schermate scelgono solo il gesto. L'apertura è una copertura
montata accanto a `GlobalLoader`, decisa solo nel client e solo nell'app installata.

**Tecnologie:** Next 16.3, React 19.2, Web Animations API, Capacitor 8, vitest 4, sharp 0.35 (solo nei test). Nessuna dipendenza nuova.

**Progetto:** `docs/superpowers/specs/2027-01-01-animazioni-di-marchio-design.md` (approvato dal titolare il 01/01/2027)

**Sorgenti del catalogo:** `~/.claude/projects/-Users-lerri-kidville-web/memory/brand-sorgenti/movimento/catalogo/` — `motore.js`,
`catalogo.js`, `box.js`, `logo.js`, `f/*.webp`. Le formule dei gesti si **portano da lì**, non si reinventano.

## Le altre consegne

Avranno un piano ciascuna, scritto dopo che il titolare ha provato questa: **2** la scritta (6) · **3** il puntino nei componenti
condivisi (9) · **4** le 199 rotelline e il controllo che blocca quelle nuove.

## Vincoli che valgono per ogni compito

- Il cappello non si alza mai: testa e cappello sono **un pezzo solo**. Rotazione della testa entro ±5°.
- Il Sindaco non compare su errori, assenze, rette in ritardo, senza rete. Nessuna conferma prima della risposta del server.
- L'attesa `PageLoader` non si modifica.
- Con «riduci movimento» posa ferma. Fuori schermo o con `document.hidden` le animazioni sono in pausa.
- Disegni `aria-hidden`; i testi letti restano quelli di oggi.
- In `src/` niente `console.*`: `logClient`. Mai dati personali nei log.
- Giallo e verde solo da token (`--color-kidville-*`).
- Si lavora su `animazioni-kidville`, mai su `main`. `mascot-hero.png` non si cancella.

## Cosa può andare storto (ognuno ha il suo test)

1. Il caricamento di avvisi o note **fallisce**: il Sindaco non deve dire «tutto a posto» (Compito 6).
2. Il webview ricarica la pagina, o l'accesso cambia pagina: l'apertura non deve ripartire (Compito 7).
3. Un WebP non arriva: si vede la foto di oggi, non un Sindaco senza testa (Compito 2).
4. Chi tocca durante l'apertura non deve premere un pulsante che sta sotto (Compito 7).
5. `localStorage` o `sessionStorage` bloccati: l'app si apre lo stesso (Compito 7).

---

### Compito 1: motore e pezzi

**File**
- Crea: `src/lib/marchio/movimento.ts`, `src/lib/marchio/sindaco.ts`, `public/marchio/sindaco/{mano,braccio,corpo,testa}.webp`
- Test: `__tests__/lib/marchio/movimento.test.ts`, `__tests__/lib/marchio/sindaco-fedele.test.ts`, `__tests__/fixtures/marchio/sindaco-rif.png`

**Interfacce prodotte**
```ts
// movimento.ts
export const liscio: (a: number, b: number, t: number) => number   // `li` del catalogo
export const gobba: (a: number, b: number, t: number) => number    // `go`
export const molla: (a: number, d: number, t: number) => number    // `mo`
export type Traccia = [Element, (t: number) => Keyframe]
export interface Animazione { parti(): void; pausa(): void; riprendi(): void; vaiA(t: number): void; distruggi(): void }
export function anima(tracce: Traccia[], durata: number, opz?: { ciclo?: boolean }): Animazione
// sindaco.ts
export type Gesto = 'saluto' | 'accesso' | 'festa' | 'marcia' | 'affaccio'
export interface Posa { saluto: number; testa: number; respiro: number; sale: number; x: number; salto: number }
export const PEZZI: Record<'mano' | 'braccio' | 'corpo' | 'testa', [number, number, number, number]>  // da box.js, tela 1725×2156
export const PERNI: Record<'mano' | 'braccio' | 'testa' | 'piede', [number, number]>  // 1300,850 · 1120,1130 · 830,1130 · 880,1850
export const GESTI: Record<Gesto, { durata: number; ciclo: boolean; ferma: number; posa: (t: number) => Posa }>
export function trasformazioni(p: Posa): { braccio: string; mano: string; testa: string; corpo: string }
```

- [ ] **Passo 1 — test che falliscono.** `movimento.test.ts`:
```ts
expect(liscio(0, 1, -1)).toBe(0); expect(liscio(0, 1, 2)).toBe(1)
expect(molla(0, 1, 5)).toBe(1)
// jsdom non ha element.animate: niente eccezioni, e vaiA applica lo stile
const e = document.createElement('div')
const a = anima([[e, t => ({ opacity: t })]], 1)
expect(() => a.parti()).not.toThrow()
a.vaiA(0.5); expect(e.style.opacity).toBe('0.5')
// la testa col cappello non si stacca e non si rovescia
for (const g of Object.values(GESTI)) for (let t = 0; t <= g.durata; t += 1 / 30) {
  const gradi = Number(/rotate\((-?[\d.]+)deg/.exec(trasformazioni(g.posa(t)).testa)![1])
  expect(Math.abs(gradi)).toBeLessThanOrEqual(5)
}
expect(Object.keys(PEZZI).sort()).toEqual(['braccio', 'corpo', 'mano', 'testa'])
```
  `sindaco-fedele.test.ts` (`// @vitest-environment node`): sharp compone i quattro WebP a 431×539 nell'ordine mano, braccio, corpo,
  testa e li confronta con `sindaco-rif.png`: su fondo `#FEF1E4`, scarto medio per canale **≤ 1,5/255** (misurato oggi: 0,73) e
  deve diventare rosso spostando `testa` di 20 px; somma dei quattro file **≤ 110.000 byte**.
- [ ] **Passo 2.** `npx vitest run __tests__/lib/marchio` → rosso (moduli assenti).
- [ ] **Passo 3.** Copia i WebP; crea `sindaco-rif.png` riducendo l'originale ufficiale a 431×539; porta `li`, `go`, `mo`, `anima` e le
  pose di `home`, `accesso`, `festa`, `inviata`, `vuoto`. Durate 6 · 6 · 1,6 · 3,6 · 3,7 s; ciclano solo `saluto` e `accesso`;
  `marcia` e `affaccio` finiscono fermi in vista, `accesso` non torna a nascondersi. Senza `element.animate`, `parti()` mostra la posa finale.
- [ ] **Passo 4.** Stesso comando → verde.
- [ ] **Passo 5.** Commit: `feat(marchio): motore delle animazioni e pezzi del Sindaco`.

### Compito 2: componente `<Sindaco>`

**File**
- Crea: `src/components/marchio/Sindaco.tsx`
- Modifica: `src/lib/logging/client.ts:373` (nuovo `EventoNome` `'marchio'`) ; `/api/logs` accetta gli eventi per elenco o per forma: guardare `src/app/api/logs/route.ts` e adeguarlo se serve
- Test: `__tests__/components/marchio/Sindaco.test.tsx`

**Interfacce.** Usa il Compito 1. Produce
`export function Sindaco(p: { gesto: Gesto; className?: string; style?: React.CSSProperties; priority?: boolean })`; riquadro con
`aspect-ratio: 1725/2156`, `data-sindaco={gesto}`, `aria-hidden="true"`.

- [ ] **Passo 1 — test che falliscono:**
  - `quattro pezzi nell'ordine giusto`: i `src` sono mano, braccio, corpo, testa; tutti `alt=""`.
  - `un pezzo che non arriva mostra la foto di oggi`: `fireEvent.error` su `testa` → un solo `<img>` con `/mascot-hero.png`, e
    `logClient` chiamato **una volta** con `{ livello: 'warn', evento: 'marchio' }`.
  - `riduci movimento`: con `matchMedia` che risponde vero, `Element.prototype.animate` (finto) mai chiamato.
  - `in pausa fuori schermo e in secondo piano`: con `IntersectionObserver` e `animate` finti, `pause` a `isIntersecting: false` e a
    `visibilitychange` con `hidden`; `play` al ritorno.
  - `smontato non lascia animazioni`: dopo `unmount`, `cancel` su ognuna.
- [ ] **Passo 2.** `npx vitest run __tests__/components/marchio` → rosso.
- [ ] **Passo 3.** Scrivi il componente. Il server disegna già la posa ferma, quindi senza JavaScript il Sindaco c'è. Si parte solo
  dopo `img.decode()` di tutti e quattro. `priority` → `fetchPriority="high"`, altrimenti `loading="lazy"`.
- [ ] **Passo 4.** Verde anche `npx vitest run __tests__/logging`.
- [ ] **Passo 5.** Commit: `feat(marchio): componente Sindaco`.

### Compito 3: home e accesso

**File**
- Modifica: `src/components/features/shell/HeroMascot.tsx`, `src/components/features/shell/HeroCard.tsx:72`,
  `src/app/auth/login/page.tsx:850-855`, `src/app/auth/login/page.module.css:104-116` e le sue media query
- Test: `__tests__/ui/hero-sindaco.test.tsx`, `__tests__/components/login-contrast.test.tsx`

**Interfacce.** `HeroMascot` riceve `animata?: boolean` (falso se assente). La passa **solo** `HeroCard`.

- [ ] **Passo 1 — test che falliscono:** `HeroCard` contiene `[data-sindaco="saluto"]`; `PageHeaderCard` non contiene `[data-sindaco]` e
  ha ancora la foto; l'accesso contiene `[data-sindaco="accesso"]`; in alto contrasto no (come la foto oggi).
- [ ] **Passo 2.** Rosso.
- [ ] **Passo 3.** Home: stesso riquadro 150×180, cappello che esce in alto, busto tagliato in basso. Accesso: il Sindaco sta **dietro**
  la scheda, tagliato al suo bordo alto, nello stesso spazio della foto; nessuno spostamento della scheda mentre si affaccia.
- [ ] **Passo 4.** Verdi i due file, `__tests__/ui/cockpit-primitives.test.tsx` e `__tests__/ui/admin-dashboard-hero.test.tsx`.
- [ ] **Passo 5.** Commit: `feat(marchio): il Sindaco saluta in home e all'accesso`.

### Compito 4: la festa

**File**
- Modifica: `src/components/ui/SaveConfirmation.tsx` (solo `SaveCelebration`) · Test: `__tests__/components/SaveConfirmation.test.tsx`

**Interfacce.** La firma di `SaveCelebration` non cambia: le tre schermate che la usano non si toccano.

- [ ] **Passo 1 — test che falliscono:** con `show` c'è `[data-sindaco="festa"]`; i `data-particle` ci sono ancora; con riduci movimento
  Sindaco fermo e zero `data-particle`; il messaggio è in `role="status"`. I test di oggi su `onDone` a 1600 ms restano identici.
- [ ] **Passo 2.** Rosso.
- [ ] **Passo 3.** Coriandoli a puntini e spunte, solo giallo, verde e bianco, calcolati come nel catalogo (mai `Math.random`).
  `pointer-events-none` e `z-[120]` restano. `SaveCheck` non si tocca: è della consegna 3.
- [ ] **Passo 4.** Verde. **Passo 5.** Commit: `feat(marchio): il Sindaco festeggia`.

### Compito 5: domanda inviata

**File**
- Modifica: `src/components/features/public/wizard/pezzi-wizard-pubblico.tsx` (`PannelloConferma`),
  `src/components/features/public/EnrollmentWizard.tsx:859-861`
- Test: `__tests__/components/marchio/domanda-inviata.test.tsx`

`PannelloConferma` serve candidatura **e** anagrafica del personale: l'animazione vale per tutte e due.

- [ ] **Passo 1 — test che falliscono:** in `PannelloConferma` e nella conferma di `EnrollmentWizard` c'è `[data-sindaco="marcia"]`;
  `h2`, `role="status"` e fuoco sul titolo come oggi; con risposta 500 all'invio **nessun** `[data-sindaco]`.
- [ ] **Passo 2.** Rosso.
- [ ] **Passo 3.** Sostituisci il riquadro con `PartyPopper` (150 px di larghezza). Il contenitore taglia ai lati, così l'entrata non crea
  scorrimento a 360 px. **Nessun `AnimatePresence`** attorno ai passi.
- [ ] **Passo 4.** Verde. **Passo 5.** Commit: `feat(marchio): il Sindaco porta la domanda`.

### Compito 6: quattro elenchi vuoti

**File**
- Crea: `src/components/marchio/TuttoAPosto.tsx`
- Modifica: `src/app/(dashboard)/parent/avvisi/page.tsx:184`, `src/app/(dashboard)/teacher/avvisi/page.tsx:174`,
  `src/app/(dashboard)/parent/primaria/note/page.tsx:87`, `src/components/features/shell/NotificationsPanel.tsx:242`
- Test: `__tests__/components/marchio/tutto-a-posto.test.tsx`

**Interfacce.** `export function TuttoAPosto(p: { titolo: string; testo?: string; compatto?: boolean })`; `compatto` (96 px) per le notifiche.

- [ ] **Passo 1 — test che falliscono**, per ognuna delle quattro schermate: risposta 200 con elenco vuoto → `[data-sindaco="affaccio"]` e
  il testo di oggi; risposta **500** e **rete assente** → nessun `[data-sindaco]`; durante il caricamento → nessuno.
- [ ] **Passo 2.** Rosso. Se una schermata oggi non distingue «vuoto» da «fallito», il test lo mostra.
- [ ] **Passo 3.** Scrivi il componente e sostituisci i blocchi. Dove manca la distinzione, tieni uno stato `caricato: boolean` messo a vero
  solo su risposta riuscita; col guasto mostra un messaggio d'errore già presente nei testi, e logga.
- [ ] **Passo 4.** Verde. **Passo 5.** Commit: `feat(marchio): il Sindaco negli elenchi vuoti`.

### Compito 7: l'apertura

**File**
- Crea: `src/lib/marchio/logo.ts` (i nove tracciati di `logo.js`, riquadro `129.4 238 534 136`), `src/lib/marchio/apertura.ts`,
  `src/components/marchio/Apertura.tsx`
- Modifica: `src/components/providers/RootProviders.tsx` (subito dopo `<GlobalLoader />`), `src/lib/mobile/native-shell.ts:322`
- Test: `__tests__/lib/marchio/apertura.test.ts`, `__tests__/components/marchio/Apertura.test.tsx`

**Interfacce prodotte**
```ts
export type TipoApertura = 'completa' | 'veloce' | null
export function decidiApertura(a: { nativa: boolean; giaVista: boolean; ultimoGiorno: string | null; oggi: string }): TipoApertura
export function leggiApertura(): TipoApertura   // sessionStorage 'kv:apertura-vista', localStorage 'kv:apertura-giorno'
export function accorciaApertura(): void        // evento 'kv:apertura:accorcia'
```

- [ ] **Passo 1 — test che falliscono.** Decisione: non nativa → `null`; `giaVista` → `null`; giorno diverso da oggi → `'completa'`; stesso
  giorno → `'veloce'`; `localStorage` che lancia → `'veloce'` e **nessuna** eccezione; `sessionStorage` che lancia → `null`. `oggi` è la data di Roma.
  Componente, con orologio finto:
  - nel browser non disegna nulla, e l'HTML del server non contiene `data-apertura`;
  - `veloce` sparisce a 1200 ms, `completa` a 2600 ms;
  - un tocco la chiude, e il `click` **non** arriva a un pulsante che sta sotto;
  - `accorciaApertura()` a 300 ms: la completa finisce a 1200 ms; a 1500 ms: finisce subito;
  - riduci movimento: logo e Sindaco fermi, via dopo 600 ms;
  - smontata e rimontata nella stessa sessione: niente;
  - `RootProviders` la monta davvero (il componente scollegato è un guasto già capitato qui).
- [ ] **Passo 2.** Rosso.
- [ ] **Passo 3.** Posizione e grandezza del primo fotogramma uguali all'immagine fissa: logo centrato, largo `28vmax`. `z-index` 9997, sotto
  errore e sblocco biometrico (9998 e 9999). Si legge con `useClientValue` (mai `setState` in un effetto). Alla chiusura: dissolvenza di
  200 ms e `applicaStiloStatusBar()`. In `native-shell.ts`, al tocco su una notifica, chiama `accorciaApertura()`.
  `logClient` `info` `evento: 'marchio'` a fine apertura, con `campi: { tipo, durata_ms }`: dice se parte davvero, anche quando va bene.
- [ ] **Passo 4.** Verdi i due file, `__tests__/architecture/splash-avvio-nativo.test.ts` e `gate-shell-nativa.test.ts`.
- [ ] **Passo 5.** Commit: `feat(marchio): apertura col Sindaco nell'app installata`.

### Compito 8: collaudo, PRD, PR

- [ ] **Passo 1 — prova per il titolare.** In `leggiApertura`, `?apertura=completa|veloce` la forza nel browser **solo** se la pagina gira su un
  host `*.vercel.app` o `localhost`. Test: su `app.kidville.it` il parametro è ignorato.
- [ ] **Passo 2 — peso e velocità.** Prima e dopo, sulla pagina di accesso, con CPU 4× e rete a 1,6 megabit, mediana di 5: il disegno più grande
  (LCP) non peggiora oltre il 5%. Home: 60 fotogrammi al secondo. Se l'accesso peggiora, il Sindaco parte dopo il primo disegno.
- [ ] **Passo 3 — apparecchi.** Simulatore iPhone ed emulatore Android: avvio a freddo filmato e guardato fotogramma per fotogramma (nessuno scatto
  fra immagine fissa e apertura), secondo avvio, ritorno dallo sfondo, tocco che chiude, iPad. Accesso a 360 px e in orizzontale.
- [ ] **Passo 4 — controlli.** `npx eslint . --max-warnings 0` · `npx tsc --noEmit` · `npx vitest run` · `npm run build` → tutti verdi.
- [ ] **Passo 5 — PRD.** Voce datata in `PRD REGISTRO ELETTRONICO.md`, con ciò che **non** è stato provato su un telefono vero.
- [ ] **Passo 6 — revisione e PR.** Un revisore nuovo legge tutto il ramo; si corregge; PR; si attendono i controlli con
  `scripts/ci/attendi-controlli.sh`. Il titolare prova sull'anteprima dal telefono. **Si unisce solo col suo sì scritto.**
