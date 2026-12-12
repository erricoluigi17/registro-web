# Tracciamenti della pagina `/visita` · piano di dettaglio

> **Per chi esegue:** sotto-skill richiesta: superpowers:executing-plans (in linea, nella sessione della pagina).
> I passi usano le caselle (`- [ ]`). TDD: prima la prova rossa, poi il codice.

**Obiettivo:** Meta e Google contano sulla pagina nuova il numero lasciato e la visita fissata, ognuno una volta
sola, rispettando la risposta sui cookie che ogni famiglia dà dentro il modulo.

**Architettura:** la risposta sui cookie diventa un campo obbligatorio del modulo (`cookie` = `si`/`no`), allineato
al riquadro in fondo; il server decide tutto da quel campo e lo salva nell'evento `richiesta_sito`, con i codici
dell'annuncio solo se vale `si`. Il tag di Google si carica accanto al Pixel, solo dopo «Accetto». Quando nasce una
visita (agenda della segreteria o assistente) una funzione sola, lanciata con `after()`, legge il CRM, decide fra
cinque casi e manda `Schedule` a Meta (Conversions API) e `visita_fissata` a Google (Measurement Protocol).

**Tecnologie:** Next 16.3 (Route Handler), zod, Supabase, `externalFetch`, vitest, Playwright.

**Spec:** brain di Luigi, `30 MARKETING/2026-10 campagna-iscrizioni-2027-28/51_progetto-tracciamenti-pagina-visita_marketing_2026-12_TUTTE-LE-SEDI.md`,
approvata dal titolare il 10/12/2026. Il brain non è nel repo: chi esegue la legge da lì (la «Parte tecnica» in
fondo) insieme a questo piano. Dove i due dicono cose diverse vale la spec, e lo si segnala alla regia.

## Esito del controllo in Analytics (regia, 10/12/2026, sola lettura)

Proprietà `www.kidville.it` (id 525152659), un solo stream web, `G-PQ6XBNW9GZ`, misurazione avanzata accesa con
tutte e sette le voci (anche «Interazioni con modulo» e «Clic in uscita»). I tre eventi che Google Ads importa li
crea Analytics con tre regole («Crea eventi personalizzati»), nessun codice sul vecchio sito:

| Evento | Nasce quando | Sulla pagina nuova |
|---|---|---|
| `invio_modulo_contatti` | `event_name` = `form_start` (chi **comincia** a compilare un modulo) | **scatterebbe da sola** appena si tocca il modulo: doppio conteggio col nostro invio dalla pagina di grazie |
| `click_whatsapp` (contato una volta per sessione) | `event_name` = `click to chat` (lo manda il plugin di WordPress) | non scatta: lo mandiamo noi |
| `click_chiamata_sito` | `event_name` = `click` e `link_url` contiene `tel:` | scatta da sola su un tocco a un `tel:`: va bene così |

Conseguenze per il codice: dalla pagina si mandano **solo** `invio_modulo_contatti` (pagina di grazie) e
`click_whatsapp`; **mai** `form_start`, `click to chat`, `click_chiamata_sito`. La regola di `invio_modulo_contatti`
va ristretta al vecchio sito (condizione in più: `page_location` non contiene `app.kidville.it`): lo fa la regia nel
pannello col sì del titolare, **prima dell'unione su `main`**. Non è un lavoro di chi esegue.

## Vincoli globali

- Copia staccata `~/kidville-web-visita`, da `c0c51542` (punta di `origin/landing-visita`). Niente push su `main`,
  niente unione, niente variabili in Vercel: li fa il titolare. **Nessuna migrazione nuova**: questo lavoro non
  aggiunge tabelle né tipi di evento.
- `~/Developer/kidville-oggi-vendita` (il motore) non si tocca.
- Mai nomi, numeri o testi veri in codice, prove, commit, log. Mai dati personali negli indirizzi delle pagine.
- Token e segreti li inserisce il titolare. Le variabili nuove sono **facoltative**: assenti → quel pezzo non parte.
  Non entrano fra le critiche del preflight (`src/instrumentation.ts`); ognuna ha la sua riga in `docs/env.md`.
- Script nelle pagine ≤ 8 KB in tutto (`__tests__/lib/landing/pagina.test.ts`), primo caricamento ≤ 350 KB. Se il
  tetto degli script non regge, ci si ferma e lo si dice alla regia: non si toglie niente di propria iniziativa.
- Script del browser senza sintassi recente (`var`, `function`, nessun `?.`), come il resto di `script.ts`.
- Prima di «Accetto» nessuna richiesta di rete verso Meta o Google. Con «No» niente, né dal browser né dal server.
- Le chiamate a Meta e Google passano da `externalFetch`, non lanciano e non fanno aspettare nessuno (`after()`); un
  guasto lascia una riga `logEvento('visita', …)`. Gettone e segreto non finiscono mai nei log.
- Testi della pagina: si dà del voi, mai «lead», mai «dopo le 16». I testi nuovi sono bozze che il titolare approva
  sull'anteprima.
- Impostazioni nei pannelli (Analytics, Google Ads, Meta): non le tocca chi esegue.

## Punti da sorvegliare (Review Focus)

1. **«Accetto» e invio nello stesso secondo.** La famiglia risponde alla domanda nel modulo e preme subito il
   pulsante: le librerie non hanno ancora scritto i cookie. Ci si aspetta che la richiesta porti comunque la scelta
   e l'id di Analytics. → prova in Task 2, passo 2 («Accetto e invio subito»).
2. **Riquadro e modulo in disaccordo.** `kv_consenso=si` nel browser ma «No, grazie» nel modulo (o il contrario):
   vale il modulo. → prova in Task 1, passo 2 («col no, anche se il cookie dice si»).
3. **Seconda visita, o visita spostata.** La segreteria fissa un'altra visita dopo un annullamento, o sposta
   quella che c'è: non si comunica niente. → prove in Task 5, passo 1 e passo 3.
4. **Meta o Google lenti o giù mentre la segreteria salva.** La risposta resta `201` e immediata; nei log una riga
   d'errore senza gettone, senza segreto, senza numero. → prova in Task 5, passo 1 («un guasto non si vede»).
5. **Cookie con valori strani** (`_ga=<script>`, `_fbp` lunghissimo, `gclid` con spazi): si scartano, non si
   salvano e non si mandano. → prova in Task 1, passo 1.

## File

| File | Responsabilità |
|---|---|
| `src/lib/landing/codici.ts` (nuovo) | i codici dell'annuncio letti da cookie e modulo, con la forma controllata |
| `src/lib/landing/richiesta.ts` | campo `cookie`, i tre clic di Google, `dati` della richiesta, indirizzo di grazie |
| `src/lib/landing/meta.ts` | `Lead` e `Schedule` verso Meta, codice di prova |
| `src/lib/landing/google.ts` (nuovo) | `visita_fissata` verso Google |
| `src/lib/landing/script.ts`, `pagina.ts`, `stile.ts`, `contenuti.ts` | domanda nel modulo, riquadro, tag di Google, eventi |
| `src/lib/landing/informativa.ts` (nuovo), `src/app/visita/privacy/route.ts` (nuovo) | l'informativa della pagina |
| `src/lib/crm/visita-fissata.ts` (nuovo) | la decisione dei cinque casi e l'invio, agganciato ai due punti del CRM |
| `src/app/api/public/visita/route.ts`, `src/app/api/admin/crm/appuntamenti/route.ts`, `src/app/api/crm/ai/prenota/route.ts` | i tre punti d'aggancio |

---

### Task 1: La risposta sui cookie e i codici dell'annuncio, dal lato del server

**File:**
- Crea: `src/lib/landing/codici.ts`, `__tests__/lib/landing/codici.test.ts`
- Modifica: `src/lib/landing/richiesta.ts`, `src/lib/landing/meta.ts`, `src/app/api/public/visita/route.ts`
- Prove: `__tests__/api/public-visita.test.ts`

**Interfacce prodotte:**
```ts
// codici.ts
export interface CodiciAnnuncio { fbp?: string; fbc?: string; ga?: string; ga_sessione?: string; gclid?: string; gbraid?: string; wbraid?: string }
export function codiciAnnuncio(request: Request, d: { fbclid?: string; gclid?: string; gbraid?: string; wbraid?: string }, ora: Date, googleId: string): CodiciAnnuncio
// richiesta.ts
// richiestaVisitaSchema: in più `cookie: z.enum(['si','no'])` (obbligatorio) e `gclid`, `gbraid`, `wbraid`: facoltativo(200)
export function datiRichiesta(d: RichiestaVisita, evento: string, ora: Date, codici: CodiciAnnuncio | null): Record<string, unknown>
export const indirizzoGrazie: (sede: SedeModulo, per: Eta | undefined, r: string, prova?: boolean) => string  // prova → `&t=1`
export function slugDellaSede(s: SedeMinima): SedeModulo | null   // inverso di sedeDaSlug; sede di collaudo → 'prova'
// meta.ts
export function codiceProvaMeta(): string | null   // META_TEST_EVENT_CODE, trim, vuoto → null
// LeadMeta: in più `codiceProva?: string` → `test_event_code` accanto a `access_token`
// `consensoMeta` si toglie: la scelta arriva dal campo.
```
`dati` di `richiesta_sito` dopo questo task (lo legge il Task 5): quelli di oggi, più `cookie: 'si' | 'no'` sempre e
`codici: CodiciAnnuncio` solo se `cookie === 'si'` e c'è almeno un codice.

Forme ammesse (il resto si scarta): `_fbp` `^fb\.\d\.\d{10,13}\.\d{1,20}$` · `_fbc` `^fb\.\d\.\d{10,13}\.[\w-]{1,500}$`
· `_ga` `^GA\d\.\d\.(\d{1,12}\.\d{1,12})$` → `ga` è il gruppo · `_ga_<ID senza G->` `^GS1\.\d\.(\d{10})\.` oppure
`^GS2\.\d\.s(\d{10})(?:\$|$)` → `ga_sessione` · `gclid`, `gbraid`, `wbraid` `^[\w-]{10,200}$`. Senza `_fbc` valido e
con `fbclid` di forma `^[\w-]{1,500}$`: `fbc = fb.1.<ora in ms>.<fbclid>` (la regola che c'è già nella route).

- [ ] **Passo 1: prove rosse di `codiciAnnuncio`** (`__tests__/lib/landing/codici.test.ts`)

```ts
const req = (cookie: string) => new Request('https://app.invalid/x', { headers: { cookie } })
const ORA = new Date('2026-12-10T10:00:00.000Z')
const ID = 'G-PQ6XBNW9GZ'
it('legge i cookie di Meta e di Google nelle forme note', () => {
  expect(codiciAnnuncio(req('_fbp=fb.1.1700000000000.1234567890; _fbc=fb.1.1700000000001.AbC-1; _ga=GA1.1.1234567890.1700000000; _ga_PQ6XBNW9GZ=GS2.1.s1765360000$o1$g0$t1765360000$j60$l0$h0'), {}, ORA, ID))
    .toEqual({ fbp: 'fb.1.1700000000000.1234567890', fbc: 'fb.1.1700000000001.AbC-1', ga: '1234567890.1700000000', ga_sessione: '1765360000' })
})
it('la sessione anche nella forma vecchia', () => {
  expect(codiciAnnuncio(req('_ga_PQ6XBNW9GZ=GS1.1.1765360000.3.1.1765360100.0.0.0'), {}, ORA, ID)).toEqual({ ga_sessione: '1765360000' })
})
it('senza _fbc lo ricava dal fbclid del modulo', () => {
  expect(codiciAnnuncio(req(''), { fbclid: 'IwAR0prova' }, ORA, ID)).toEqual({ fbc: `fb.1.${ORA.getTime()}.IwAR0prova` })
})
it('i clic di Google arrivano dal modulo', () => {
  expect(codiciAnnuncio(req(''), { gclid: 'Cj0KCQprova_1-2', wbraid: 'CLjQprova12' }, ORA, ID)).toEqual({ gclid: 'Cj0KCQprova_1-2', wbraid: 'CLjQprova12' })
})
it('un valore che non ha la forma attesa si scarta', () => {
  expect(codiciAnnuncio(req(`_ga=<script>; _fbp=${'x'.repeat(300)}; _ga_PQ6XBNW9GZ=GS9.1.abc`), { gclid: 'a b', fbclid: 'x y' }, ORA, ID)).toEqual({})
})
```

- [ ] **Passo 2: prove rosse della porta** (`__tests__/api/public-visita.test.ts`). `BUONO` prende `cookie: 'no'`.
  Le prove del blocco «Conversions API di Meta» passano dal cookie al campo. Prove nuove o cambiate:
  - `'senza risposta sui cookie si torna al modulo'`: senza `cookie` → `location` comincia con `/visita` e finisce
    con `#modulo-errore`; `h.rpc` non chiamata.
  - `'«no»: la scelta entra nella richiesta, i codici no'`: `{...BUONO, gclid: 'Cj0KCQprova_1-2'}` con intestazione
    `cookie: 'kv_consenso=si; _ga=GA1.1.1234567890.1700000000; _fbp=fb.1.1700000000000.1'` → `p_dati.cookie === 'no'`,
    `'codici' in p_dati === false`.
  - `'«si»: scelta e codici entrano nella richiesta'`: stessa richiesta con `cookie: 'si'` →
    `p_dati.codici` uguale a `{ fbp: 'fb.1.1700000000000.1', ga: '1234567890.1700000000', gclid: 'Cj0KCQprova_1-2' }`.
  - `'col «si» e col gettone il contatto parte, anche senza il cookie del riquadro'` (nessun `kv_consenso`).
  - nella tabella dei casi che non mandano: `'col «no», anche se il cookie dice si'` (`cookie: 'no'`, intestazione
    `kv_consenso=si`, gettone presente) e `'senza gettone'`.
  - `'la sede di prova non manda il contatto a Meta'`: `sede: 'prova'`, `cookie: 'si'`, gettone → nessuna `fetch`,
    e nella `location` non c'è `t=1`.
  - `'col codice di prova la sede di prova manda, marcata, e la pagina di grazie lo sa'`:
    `vi.stubEnv('META_TEST_EVENT_CODE', 'TEST123')` → corpo con `test_event_code: 'TEST123'`, `location` con `t=1`.
    Con una sede vera e la stessa variabile: nessun `test_event_code`, nessun `t=1`.
  - nei log di ogni prova: mai un valore di cookie (`testoDeiLog()` non contiene `GA1.1.` né `fb.1.`).

- [ ] **Passo 3:** `npx vitest run __tests__/lib/landing/codici.test.ts __tests__/api/public-visita.test.ts` → rosse.
- [ ] **Passo 4: codice.** `codici.ts` usa `cookieDi` di `meta.ts`. Nella route: `codici = d.cookie === 'si' ?
  codiciAnnuncio(request, d, ora, CONTENUTI.googleId) : null` (il campo `googleId` lo aggiunge il Task 2: qui si mette
  già in `contenuti.ts`, `googleId: 'G-PQ6XBNW9GZ'`); il `Lead` parte se `gettone && d.cookie === 'si'` e, per la sede
  di prova, solo con `codiceProvaMeta()`; `fbp`/`fbc` del `Lead` vengono da `codici`.
- [ ] **Passo 5:** le stesse prove → verdi; `npx tsc --noEmit` pulito.
- [ ] **Passo 6:** commit `Pagina /visita: la risposta sui cookie arriva col modulo e decide cosa si salva`.

---

### Task 2: La pagina: domanda nel modulo, riquadro, tag di Google, eventi

**File:**
- Modifica: `src/lib/landing/contenuti.ts`, `pagina.ts`, `script.ts`, `stile.ts`
- Prove: `__tests__/lib/landing/pagina.test.ts`, `e2e/public-visita.spec.ts`,
  `__tests__/architecture/provider-esterni-osservati.test.ts` (l'host `www.googletagmanager.com` va dichiarato
  accanto a `connect.facebook.net`, con la ragione: lo carica il browser dopo «Accetto», il server non lo chiama)

**Interfacce:**
- Consuma: `CONTENUTI.googleId` (Task 1).
- Produce: `scriptConsenso(pixelId: string, googleId: string): string`; nel browser
  `kvTraccia(nome: 'contatto' | 'whatsapp', parametri: { sede: string; eta: string }, id?: string)`;
  `DOMANDA_COOKIE` in `contenuti.ts`; `VERSIONE_PAGINA` aggiornata.

**Decisioni fissate:**
- Nel modulo, dopo la casella della privacy e prima dell'esca:
  ```html
  <fieldset class="scelta-cookie"><legend>DOMANDA_COOKIE <a href="/visita/privacy">Informativa</a></legend>
  <label><input type="radio" name="cookie" value="si" required><span>Accetto</span></label>
  <label><input type="radio" name="cookie" value="no" required><span>No, grazie</span></label></fieldset>
  ```
  `DOMANDA_COOKIE = 'Possiamo usare i cookie di Meta e Google per capire se i nostri annunci funzionano?'`.
  Nessuno dei due già scelto. I due pulsanti hanno **lo stesso peso**: stessa misura, stesso colore, stesso
  carattere; cambia solo quello scelto. Area di tocco almeno 44 px, fuoco visibile.
- Avviso dei dati: «Controllate i dati: servono il nome, un numero di telefono e un’email giusti, la sede, la
  risposta sui cookie e la spunta sulla privacy.»
- Riquadro: «Cookie di Meta e Google, solo per sapere se gli annunci funzionano.» I link «Privacy» di riquadro,
  casella e piè di pagina passano a `/visita/privacy` nel Task 3 (qui restano com'erano, per non avere link rotti).
- Riquadro e modulo sono la stessa scelta: all'apertura, se `kv_consenso` c'è, il pulsante giusto è già segnato;
  toccare un pulsante del modulo fa quello che fa il riquadro (scrive `kv_consenso`, chiude il riquadro, con `si`
  carica); toccare il riquadro segna anche il modulo.
- Quando il modulo è a vista e non c'è ancora una risposta, il riquadro si fa da parte (la domanda è lì); torna se
  si risale senza aver risposto. *Scelta della regia:* due domande uguali una sopra l'altra confondono, e il
  riquadro fisso coprirebbe i pulsanti del modulo.
- Caricamento dopo «Accetto», in quest'ordine: prima, se manca, si scrive `_ga` da soli, in modo sincrono
  (`GA1.1.<9 cifre a caso>.<secondi di adesso>`, `Max-Age=63072000`, `Path=/`, `SameSite=Lax`, `Secure` su https,
  `Domain=.kidville.it` solo se l'host finisce per `.kidville.it`); poi il Pixel come oggi; poi Google:
  ```js
  w.dataLayer=w.dataLayer||[];w.gtag=function(){w.dataLayer.push(arguments)};
  gtag('consent','default',{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'granted',analytics_storage:'granted'});
  gtag('js',new Date());gtag('config',GA,{client_id:<le ultime due parti di _ga>});
  // poi lo <script async src="https://www.googletagmanager.com/gtag/js?id=GA">
  ```
  `gtag` deve spingere `arguments`, non un array: con un array Google non legge i comandi.
  *Perché `_ga` a mano:* è l'unico aggancio di Google per la visita fissata; senza, chi accetta e invia subito
  resterebbe fuori. Passare lo stesso valore in `client_id` toglie ogni dubbio su quale id usa la libreria.
- «No» dopo un «Accetto» nella stessa pagina: `fbq('consent','revoke')` e
  `gtag('consent','update',{…le quattro voci:'denied'})`.
- `kvTraccia` resta l'unica coda (parte solo se e quando si accetta) e traduce:
  `contatto` → `fbq('track','Lead',p,{eventID:id})` + `gtag('event','invio_modulo_contatti',p)`;
  `whatsapp` → `fbq('track','Contact',p)` + `gtag('event','click_whatsapp',p)`.
- `SCRIPT_VISITA` copia nel modulo anche `gclid`, `gbraid`, `wbraid` (stessa lista di `utm_*` e `fbclid`).
- `SCRIPT_GRAZIE`: `contatto` una volta sola per `r`: dopo averlo messo in coda toglie `r` dall'indirizzo con
  `history.replaceState` (sede ed età restano). Con `sede=prova` non manda `contatto` né `whatsapp`, salvo `t=1`.

- [ ] **Passo 1: prove rosse di `pagina.test.ts`.**
  - modulo: due `input[type="radio"][name="cookie"]`, valori `si` e `no`, tutti e due `required`, nessuno `checked`;
    etichette «Accetto» e «No, grazie»; la `legend` contiene `DOMANDA_COOKIE`; il `fieldset` viene dopo
    `label.consenso` e prima di `.esca`;
  - l'elenco dei `required` diventa `['nome', 'telefono', 'email', 'sede', 'privacy', 'cookie', 'cookie']`;
  - le due etichette hanno la stessa regola di stile (una sola regola `.scelta-cookie label`, nessuna per `si` o `no`);
  - il riquadro nomina «Meta e Google»; l'avviso nomina «la risposta sui cookie»;
  - l'HTML non ha `<script src>`; `googletagmanager.com` e `connect.facebook.net` compaiono solo dentro script
    inline; nello script c'è `push(arguments)`;
  - gli script inline restano ≤ 8 KB su `/visita` e su `/visita/grazie` (la prova c'è: deve restare verde).
- [ ] **Passo 2: prove rosse di `e2e/public-visita.spec.ts`.** `compila(page, telefono, cookie: 'si' | 'no' = 'no')`
  tocca anche il pulsante dei cookie. Google si finge come Meta: `page.route('https://www.googletagmanager.com/**')`
  e `page.route(/google-analytics\.com|analytics\.google\.com|doubleclick\.net/)` con corpo vuoto, contando le
  richieste. Con le librerie finte, le chiamate restano leggibili in `window.fbq.queue` e `window.dataLayer`
  (`Array.from` su ogni voce).
  - `'senza una risposta sui cookie il modulo non parte'` (con JavaScript e nel blocco senza JavaScript);
  - `'prima di «Accetto» nessuna richiesta a Meta o Google'` (estende quella del Pixel);
  - `'«Accetto» nel modulo: riquadro chiuso, kv_consenso=si, Pixel e tag di Google caricati una volta'`;
  - `'«No, grazie» nel modulo: riquadro chiuso, kv_consenso=no, nessuna richiesta'`;
  - `'chi ha risposto nel riquadro trova la risposta segnata nel modulo, e può cambiarla'`;
  - `'Accetto e invio subito: la richiesta porta la scelta e l’id di Analytics'`: si tocca «Accetto» e nello stesso
    `evaluate` si invia; nella richiesta intercettata `cookie === 'si'` e, da `await route.request().allHeaders()`,
    l'intestazione `cookie` contiene `kv_consenso=si` e `_ga=GA1.1.`;
  - `'col modulo a vista il riquadro si fa da parte'`;
  - `'con gclid nel link il modulo lo posta'`;
  - grazie, con `kv_consenso=si` messo prima (`context.addCookies`) e `?sede=cesa&r=<uuid>`: in `dataLayer` c'è
    `['event','invio_modulo_contatti',{sede:'cesa',eta:''}]` e in `fbq.queue` il `Lead` con `eventID`; dopo
    `page.reload()` l'indirizzo non ha `r=` e nessuno dei due c'è più; il tocco su WhatsApp dà `click_whatsapp` e
    `Contact`;
  - grazie con `?sede=prova&r=<uuid>`: niente `invio_modulo_contatti` né `Lead`; con `&t=1` ci sono.
- [ ] **Passo 3:** `npx vitest run __tests__/lib/landing/pagina.test.ts` e
  `npx playwright test e2e/public-visita.spec.ts` → rosse.
- [ ] **Passo 4: codice** (`contenuti.ts`, `pagina.ts`, `script.ts`, `stile.ts`), poi `VERSIONE_PAGINA` alla data
  del giorno.
- [ ] **Passo 5:** le stesse prove e `npx vitest run __tests__/architecture/provider-esterni-osservati.test.ts` →
  verdi. Si annota nel commit il peso degli script inline delle due pagine.
- [ ] **Passo 6:** commit `Pagina /visita: la domanda sui cookie nel modulo e il tag di Google dopo «Accetto»`.

---

### Task 3: L'informativa della pagina, `/visita/privacy`

**File:**
- Crea: `src/lib/landing/informativa.ts`, `src/app/visita/privacy/route.ts`, `__tests__/lib/landing/informativa.test.ts`
- Modifica: `src/lib/landing/pagina.ts` (esporta `testa`, `piede`, `bannerCookie`; i tre link «Privacy» della
  pagina vanno a `/visita/privacy`), `src/lib/landing/stile.ts`, `src/app/privacy/page.tsx` (sezione «Cookie»: una
  frase, «La pagina delle visite ha la sua informativa», col link)
- Prove: `__tests__/lib/landing/pagina.test.ts`, `__tests__/app/visita-pagine.test.ts`,
  `__tests__/lib/middleware-visita.test.ts`, `e2e/public-visita.spec.ts`

**Interfacce prodotte:** `paginaInformativa(c: ContenutiVisita): string`; la route è `force-static`, avvolta in
`withRoute('visita/privacy:GET', …)`, con `INTESTAZIONI_PAGINA`.

**Contenuto, in quest'ordine di titoli:** «Chi siamo» · «I dati del modulo» · «Vi ricontattiamo, anche su
WhatsApp» · «I cookie di Meta e Google» · «Il contatto comunicato a Meta» · «La visita fissata» · «Come dire di
no» · «I vostri diritti». Titolare, contatti e diritti si **copiano** da `src/app/privacy/page.tsx`: niente si
inventa. Dove un fatto non sta né lì né nella spec, il testo non lo afferma e la mancanza va nell'elenco «Da
chiedere al responsabile della protezione dei dati», che chi esegue consegna alla regia. Sotto «La visita fissata»
sta, parola per parola, la bozza approvata (frase corretta l'11/12/2026, scelta di Luigi «Numero ed email»):

> Per capire se i nostri annunci funzionano, quando una famiglia fissa una visita comunichiamo a Meta i suoi numeri
> di telefono e, se c’è, la sua email, in forma cifrata. Meta li usa per riconoscere se chi ha fissato la visita
> aveva visto un nostro annuncio. Non comunichiamo il nome, i messaggi né alcun dato dei bambini. Chi non vuole può
> scriverci in qualsiasi momento.

In più la pagina dice: che vale per ogni famiglia, anche chi ci scrive o telefona senza passare dalla pagina; che
per chi ha accettato i cookie la visita fissata si comunica anche a Google, con un identificativo anonimo; che chi
ha scelto «No» e lascia il numero non viene comunicato; che chi non lascia il numero sulla pagina e poi ci scrive
non è riconoscibile, e per questo basta dircelo; che la scelta sui cookie si cambia dal pulsante «Cookie» in fondo.
La pagina ha piè di pagina, riquadro e `scriptConsenso`, così quel pulsante funziona anche lì.

- [ ] **Passo 1: prove rosse.** `informativa.test.ts`: gli otto titoli in ordine; la bozza approvata parola per
  parola; `noindex`; nessun `<script src>`; mai «lead»; piè di pagina e riquadro presenti. `pagina.test.ts`: riquadro,
  casella e piè di pagina di `/visita` e `/visita/grazie` puntano a `/visita/privacy`, nessun `href="/privacy"`
  resta. `visita-pagine.test.ts`: la route nuova è statica e risponde 200 in HTML. `middleware-visita.test.ts`:
  `/visita/privacy` nell'`it.each` dei percorsi che passano senza sessione. `e2e`: dal riquadro si arriva
  all'informativa e si torna al modulo.
- [ ] **Passo 2:** `npx vitest run __tests__/lib/landing __tests__/app/visita-pagine.test.ts __tests__/lib/middleware-visita.test.ts` → rosse.
- [ ] **Passo 3: codice.**
- [ ] **Passo 4:** le stesse prove → verdi; `npm run gate` per i lock che elencano le route (`logging-coverage`,
  `gate-coverage`): se uno cade, si aggiorna con la ragione scritta, come nel commit `01ab07cf`.
- [ ] **Passo 5:** commit `Pagina /visita: l'informativa della pagina, con i cookie di Meta e Google`.

---

### Task 4: I due mittenti: `Schedule` a Meta, `visita_fissata` a Google

**File:**
- Crea: `src/lib/landing/google.ts`, `__tests__/lib/landing/google.test.ts`, `__tests__/lib/landing/meta-visita.test.ts`
- Modifica: `src/lib/landing/meta.ts`, `docs/env.md`, `__tests__/architecture/provider-esterni-osservati.test.ts`
  (provider nuovo `google`: host `google-analytics.com`, chiamante `src/lib/landing/google.ts`)

**Interfacce prodotte:**
```ts
// meta.ts
export interface VisitaMeta {
  eventId: string; quando: Date
  telefoniNorm: readonly string[]; emailNorm: readonly string[]
  fbp?: string; fbc?: string
  actionSource: 'chat' | 'phone_call' | 'other'
  sede: string; eta?: Eta; fissataDa: 'assistente' | 'segreteria'; origine: string
  codiceProva?: string
}
export async function inviaVisitaMeta(v: VisitaMeta, gettone: string): Promise<boolean>   // non lancia
// google.ts
export function segretoGoogle(): string | null   // GA4_MP_SECRET, trim, vuoto → null
export interface VisitaGoogle { clientId: string; sessione?: string; sede: string; eta?: Eta; prova?: boolean }
export async function inviaVisitaGoogle(v: VisitaGoogle, segreto: string): Promise<boolean>   // non lancia
```

**Corpi fissati.** Meta, stesso indirizzo e stessa versione del `Lead` (`CONTENUTI.pixelId`, gettone nel corpo):
```json
{ "access_token": "…", "test_event_code": "solo se codiceProva",
  "data": [{ "event_name": "Schedule", "event_time": 1765360000, "event_id": "<id appuntamento>",
    "action_source": "chat",
    "user_data": { "ph": ["sha256('39' + numero)", "…uno per numero"], "em": ["…solo se ci sono"], "fbp": "…", "fbc": "…" },
    "custom_data": { "sede": "cesa", "eta": "nido", "fissata_da": "assistente", "origine": "whatsapp" } }] }
```
Mai `client_ip_address`, `client_user_agent`, `event_source_url`. Le chiavi senza valore non compaiono.

Google: `POST https://region1.google-analytics.com/mp/collect?measurement_id=<CONTENUTI.googleId>&api_secret=<segreto>`
```json
{ "client_id": "1234567890.1700000000",
  "consent": { "ad_user_data": "GRANTED", "ad_personalization": "GRANTED" },
  "events": [{ "name": "visita_fissata",
    "params": { "session_id": "1765360000", "engagement_time_msec": 1, "sede": "cesa", "eta": "nido", "debug_mode": 1 } }] }
```
`session_id` solo se c'è, `debug_mode` solo con `prova`. A `externalFetch` si passa
`{ evento: 'visita', campi: { operazione: 'visita/google-visita' } }` (per Meta `'visita/meta-visita'`): così
l'indirizzo, che porta il segreto, non entra in nessun campo dei log.

- [ ] **Passo 1:** si controllano sulla guida di Google (spec, «Fonti») l'indirizzo europeo, `consent` e
  `session_id`. Se la guida dice altro vale la guida, e lo si annota qui sotto in una riga.
- [ ] **Passo 2: prove rosse**, con `vi.spyOn(globalThis, 'fetch')`.
  - `meta-visita.test.ts`: il corpo è quello fissato (due numeri → due impronte, la prima uguale a
    `createHash('sha256').update('393330000001').digest('hex')`); senza email non c'è `em`; senza `fbp`/`fbc` non ci
    sono le chiavi; con `codiceProva` c'è `test_event_code`; mai le tre chiavi vietate; risposta `400` → `false`
    senza lanciare.
  - `google.test.ts`: indirizzo e corpo fissati; senza sessione non c'è `session_id`; `prova` → `debug_mode: 1`;
    `fetch` che rifiuta → `false` senza lanciare; con il logger finto, nessuna riga contiene il segreto.
- [ ] **Passo 3:** `npx vitest run __tests__/lib/landing/meta-visita.test.ts __tests__/lib/landing/google.test.ts` → rosse.
- [ ] **Passo 4: codice.** In `meta.ts` `Lead` e `Schedule` condividono una funzione privata che spedisce.
- [ ] **Passo 5: `docs/env.md`**, tre righe nuove e quella di `META_CAPI_TOKEN` aggiornata (ora accende anche la
  visita fissata; la scelta arriva dal modulo):
  - `META_VISITE_NUMERO_CIFRATO`: **facoltativa**; solo il valore esatto `si` accende l'invio a Meta della visita
    fissata per le famiglie senza una scelta sui cookie; va accesa dal titolare a informativa pubblicata;
  - `GA4_MP_SECRET`: **facoltativa, segreto**; accende `visita_fissata` verso Google; si crea nello stream
    `G-PQ6XBNW9GZ` di Analytics;
  - `META_TEST_EVENT_CODE`: **facoltativa**; solo con questa la sede di collaudo manda, marcata come prova.
- [ ] **Passo 6:** prove del passo 3 e `provider-esterni-osservati` → verdi.
- [ ] **Passo 7:** commit `Visite: i mittenti di Meta (Schedule) e di Google (visita_fissata)`.

---

### Task 5: La visita fissata: la decisione e l'aggancio ai due punti del CRM

**File:**
- Crea: `src/lib/crm/visita-fissata.ts`, `__tests__/lib/crm/visita-fissata.test.ts`
- Modifica: `src/app/api/admin/crm/appuntamenti/route.ts` (dopo `registraEvento` del `POST`),
  `src/app/api/crm/ai/prenota/route.ts` (nel ramo `esito === 'creata' && !ripetuta`, accanto a `notificaVisitaAssegnata`)
- Prove: `__tests__/api/crm-appuntamenti.test.ts`, `__tests__/api/crm-ai-prenota.test.ts`

**Interfacce:**
- Consuma: `inviaVisitaMeta`, `gettoneMeta`, `codiceProvaMeta` (`meta.ts`); `inviaVisitaGoogle`, `segretoGoogle`
  (`google.ts`); `CodiciAnnuncio` (`codici.ts`); `slugDellaSede` (`richiesta.ts`); `isScuolaE2E`.
- Produce:
```ts
export type ViaVisita = 'ai' | 'segreteria'
export interface VisitaFissata { scuolaId: string; schedaId: string; appuntamentoId: string; via: ViaVisita }
export interface FattiVisita {
  collaudo: boolean; codiceProva: string | null; anonimizzata: boolean
  primoAppuntamento: boolean; scelta: 'si' | 'no' | null; codici: CodiciAnnuncio | null
  interruttore: boolean; haContatti: boolean
}
export type MotivoVisita = 'collaudo' | 'anonimizzata' | 'non-prima' | 'senza-contatti' | 'scelta-no' | 'scelta-si' | 'senza-scelta-spento' | 'senza-scelta-acceso'
export interface DecisioneVisita { meta: false | 'con-codici' | 'solo-contatti'; google: boolean; motivo: MotivoVisita }
export function decidiVisitaFissata(f: FattiVisita): DecisioneVisita        // pura
export function interruttoreNumeroCifrato(): boolean                         // META_VISITE_NUMERO_CIFRATO.trim() === 'si'
export async function comunicaVisitaFissata(v: VisitaFissata): Promise<void> // legge il CRM, decide, manda; non lancia
export function annunciaVisitaFissata(v: VisitaFissata): void               // after(() => comunicaVisitaFissata(v)); non lancia
```

**La decisione, nell'ordine in cui si controlla:**

| # | Fatto | Meta | Google | motivo |
|---|---|---|---|---|
| 1 | sede di collaudo senza codice di prova | no | no | `collaudo` |
| 2 | scheda anonimizzata | no | no | `anonimizzata` |
| 3 | non è il primo appuntamento mai creato per la scheda (conta ogni stato, anche annullato) | no | no | `non-prima` |
| 4 | la scheda non ha né numeri né email normalizzati | no | no | `senza-contatti` |
| 5 | scelta `no` | no | no | `scelta-no` |
| 6 | scelta `si` | `con-codici` | sì, se `codici.ga` c'è | `scelta-si` |
| 7 | nessuna scelta, interruttore spento | no | no | `senza-scelta-spento` |
| 8 | nessuna scelta, interruttore acceso (ogni origine, ogni via) | `solo-contatti` | no | `senza-scelta-acceso` |

Sede di collaudo **con** codice di prova: valgono le righe 2-8, e tutto parte marcato (`codiceProva` a Meta,
`prova` a Google). Senza gettone Meta non parte; senza segreto Google non parte: sono i modi voluti.

**Cosa legge `comunicaVisitaFissata`** (`createAdminClient()`), sempre filtrando per `scuola_id`:
- `crm_schede`: `origine, telefoni_norm, email_norm, anonimizzata_il`; `schools`: `id, nome`;
- `crm_appuntamenti` della scheda, ordinati per `creato_il` poi `id`, i primi 2: è «il primo» se il più vecchio è
  questo appuntamento;
- `crm_eventi` della scheda con `tipo = 'richiesta_sito'`, i 20 più recenti: la **scelta** e i **codici** vengono
  dalla più recente che ha `dati.cookie` uguale a `si` o `no`; l'**età** da quella stessa, altrimenti dalla più
  recente che ne ha una, altrimenti non si manda.

**Cosa manda:** a Meta `eventId = appuntamentoId`, tutti i `telefoni_norm` e gli `email_norm`, `fbp`/`fbc` solo con
`con-codici`, `sede = slugDellaSede(scuola)`, `fissataDa`: `ai` → `'assistente'`, `origine` della scheda,
`actionSource`: via `ai` → `'chat'`; via `segreteria` → `'phone_call'` se l'origine è `telefonata`, altrimenti
`'other'`. A Google `clientId = codici.ga`, `sessione = codici.ga_sessione`.
Una riga sola di log per visita: `logEvento('visita', 'info', { operazione: 'crm/visita-fissata', esito: <motivo>,
canale: 'meta-google' | 'meta' | 'google' | 'nessuno', entita_id: appuntamentoId, scuola_id })`. Un'eccezione
(database o rete) diventa una riga `error` con `esito: 'visita-non-comunicata'`. Nessun ritentativo.

- [ ] **Passo 1: prove rosse di `visita-fissata.test.ts`.** Una prova di tabella su `decidiVisitaFissata` per le
  otto righe, più la sede di collaudo col codice di prova. Poi `comunicaVisitaFissata` col database finto
  (`__tests__/fixtures/finto-supabase`) e `fetch` finta:
  - `si` con codici → due chiamate: a `graph.facebook.com` (`Schedule`, `event_id` = appuntamento, `fbp` presente)
    e a `region1.google-analytics.com`; `si` senza `ga` → solo Meta;
  - `no` → nessuna chiamata, anche con l'interruttore acceso;
  - nessuna richiesta dal sito: spento → nessuna; `META_VISITE_NUMERO_CIFRATO=si` → solo Meta, senza `fbp`/`fbc`;
    con `1`, `true`, `SI` → nessuna;
  - con l'interruttore acceso, `it.each` sulle origini `whatsapp`, `telefonata`, `passaparola`, `open_day`, `altro`
    e sulle due vie: parte sempre; `action_source` è `chat` per `ai`, `phone_call` per segreteria + `telefonata`,
    `other` per il resto;
  - un altro appuntamento più vecchio della stessa scheda, anche `annullato` → nessuna chiamata;
  - due schede nate insieme non c'entrano: l'appuntamento di un'altra scheda non conta;
  - la più recente richiesta dice `no`, una più vecchia `si` → nessuna chiamata; al contrario → parte;
  - scheda con due numeri e nessuna email → due impronte in `ph`, nessun `em`;
  - sede di collaudo: senza `META_TEST_EVENT_CODE` nessuna chiamata; con, Meta ha `test_event_code` e Google
    `debug_mode`;
  - senza gettone → solo Google (se tocca a Google); senza segreto → solo Meta;
  - `'un guasto non si vede'`: `fetch` che rifiuta, e poi il database che dà errore → la funzione si risolve; nei
    log c'è una riga `error`; in nessuna riga e in nessun corpo compaiono gettone, segreto, un numero in chiaro o
    `genitore_nome`.
- [ ] **Passo 2:** `npx vitest run __tests__/lib/crm/visita-fissata.test.ts` → rossa.
- [ ] **Passo 3: prove rosse dei due punti.** In tutti e due i file `vi.mock('@/lib/crm/visita-fissata', () =>
  ({ annunciaVisitaFissata: h.annuncia }))`.
  - `crm-appuntamenti.test.ts`: un `POST` riuscito chiama `h.annuncia` una volta con
    `{ scuolaId, schedaId, appuntamentoId: <id della risposta>, via: 'segreteria' }`; i `POST` rifiutati (403, 404,
    409 `SLOT_OCCUPATO`, 422) non la chiamano; il `PATCH` che sposta o annulla non la chiama.
  - `crm-ai-prenota.test.ts`: `creata` → una volta, `via: 'ai'`; `creata` con `ripetuta: true`, la risposta riletta
    dal registro, `gia_prenotato`, `slot_occupato` → mai.
- [ ] **Passo 4: codice.** Si ricontrolla con `grep -rn "crm_appuntamenti" src supabase/migrations` che la visita
  nasca solo in questi due punti (oggi: l'`insert` dell'agenda e l'`INSERT` dentro `crm_ai_prenota`); se ne spunta
  un terzo, ci si ferma e lo si dice alla regia.
- [ ] **Passo 5:** le prove dei passi 1 e 3, più `__tests__/architecture/crm-ai-gate.test.ts` → verdi.
- [ ] **Passo 6:** commit `Visite: la visita fissata si comunica a Meta e a Google, una volta per famiglia`.

---

### Task 6: Verifica del ramo e consegna

- [ ] **Passo 1:** `npm run gate` verde; `npx eslint --max-warnings 0` pulito; `npm run build` riuscito.
- [ ] **Passo 2:** `npx playwright test e2e/public-visita.spec.ts` verde.
- [ ] **Passo 3:** peso del primo caricamento di `/visita` misurato come nel commit `09341e14`: ≤ 350 KB, e non più
  alto di prima (le librerie arrivano solo dopo «Accetto»).
- [ ] **Passo 4:** `PRD REGISTRO ELETTRONICO.md`, nella sezione della pagina delle visite: la domanda sui cookie nel
  modulo, il tag di Google, l'informativa della pagina, la visita fissata con i cinque casi e le tre variabili.
- [ ] **Passo 5:** commit, poi push del solo ramo `landing-visita` per l'anteprima (come per la pagina). Niente
  unione, niente variabili, niente pannelli.
- [ ] **Passo 6:** consegna alla regia, in italiano semplice: il link dell'anteprima; cosa si vede (domanda nel
  modulo, riquadro, informativa); il peso degli script; l'elenco «Da chiedere al responsabile della protezione dei
  dati»; ogni punto in cui piano e spec non coincidevano.

## Fuori dal codice (regia e titolare, non chi esegue)

- Analytics: restringere la regola di `invio_modulo_contatti` al vecchio sito, **prima dell'unione su `main`**.
- Analytics: segnare `visita_fissata` come evento chiave; Google Ads: importarlo come secondario.
- Meta: pubblico di chi ha visto la pagina nuova; «Eventi di prova» per `PageView`, `Lead`, `Schedule`.
- Vercel: `META_CAPI_TOKEN`, `GA4_MP_SECRET`, `META_TEST_EVENT_CODE` per le prove, e `META_VISITE_NUMERO_CIFRATO=si`
  solo a informativa pubblicata.
- Informativa: testo al titolare e al responsabile della protezione dei dati; la stessa riga anche nell'informativa
  generale del sito e in quella della segreteria. Nota per quel confronto: l'informativa promette «chi non vuole può
  scriverci», ma oggi sulla scheda non c'è una spunta «non comunicare»: va aggiunta (lavoro piccolo, a parte) prima
  di accendere l'interruttore, oppure la frase cambia.
- Prove vere (spec, «Verifica», punti 4-7): giro completo sulla sede di collaudo, Android vero, prima settimana.
