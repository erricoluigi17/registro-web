import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { EMAILS, IDS, STORAGE, login } from './fixtures';

// TIMBRATURE DELLE INSEGNANTI — dal pulsante dell'insegnante alla decisione della segreteria, senza risposte finte.
//
// PERCORSO: la direzione nomina il responsabile e accende la sede di prova; un computer (contesto suo) viene abbinato
// come schermo; l'insegnante legge l'informativa, preme «Timbra l'entrata» e scrive le 6 cifre che lo schermo mostra;
// la segreteria apre il giorno e segna «Non comunicato»; l'insegnante vede lo stesso esito in «Il mio mese».
//
// ⚠️ COME IL RITARDO NON DIPENDE DALL'ORA IN CUI GIRA LA CI. L'ora della timbratura è quella del server, non si può
// scegliere. Si sceglie allora l'orario della sede: dalle 00:00 alle 23:59, lunedì–sabato, tolleranza 1 minuto. Da lì
// qualunque entrata dalle 00:02 alle 23:52 è in ritardo, di giorno o di notte. Le sole ore che non reggono sono quelle
// attorno alla mezzanotte di Roma: l'entrata alle 00:00 sarebbe «puntuale» e un giro che attraversa la mezzanotte
// cambierebbe il giorno sotto i piedi del test. Se si parte dalle 23:53 alle 00:02 si ASPETTA le 00:02 (al massimo 9
// minuti) invece di saltare il test.
//   · L'orario si imposta dalla route della pagina (`PUT regole`), mai scrivendo nel database. Se la sede è mai stata
//     accesa l'orario vale solo da domani: per questo resta in vigore da un lancio all'altro, ed è sempre il nostro.
//     Se in vigore ce n'è un altro, il test fallisce dicendolo (qualcuno ha toccato la sede di prova).
//   · LA DOMENICA nessuno ha il turno (giorni 1–6 per costruzione, anche nelle eccezioni): non può nascere nessun ritardo.
//     Il test percorre lo stesso tutto il resto e verifica che la giornata risulti «Riposo» e che non ci sia niente da
//     decidere; la parte della decisione c'è dal lunedì al sabato.
//
// LO SCHERMO. La pagina `/schermo` di notte (20:00–06:00 di Roma) NON mostra il codice: dice «Fuori orario». Le cifre
// si leggono quindi dalla pagina quando ci sono, e di notte dalla stessa route che la pagina interroga
// (`/api/schermo/codice`, con il cookie di quel contesto). Cambiano ogni 20 secondi: si leggono subito prima di
// scriverle; se il server risponde «codice scaduto» si rileggono una volta.
//
// DATABASE DELLA CI. Le tabelle esistono solo se `supabase/ci/timbrature_solo_ci.sql` è stato applicato: senza, la prova
// completa si salta (e lo dice) e una seconda prova controlla che la funzione resti spenta senza errori 500.
//
// LASCIA LA SEDE SPENTA. Alla fine annulla la timbratura di oggi, spegne la sede e scollega lo schermo, anche se il test
// è rosso: così le altre prove non vedono la scheda dell'insegnante e un secondo lancio sullo stesso database riparte da zero.
test.describe.configure({ retries: 0 });
test.use({ storageState: STORAGE.admin, serviceWorkers: 'block' });

const FUSO = 'Europe/Rome';
const RENDER = 60_000;
const MESI_BREVI = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short' });
const PARTI = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Giorno (YYYY-MM-DD), minuti dalla mezzanotte e giorno della settimana (1 lunedì … 7 domenica) di Roma, adesso. */
function adessoRoma() {
  const p = Object.fromEntries(PARTI.formatToParts(new Date()).map(x => [x.type, x.value]));
  const giorno = `${p.year}-${p.month}-${p.day}`;
  const nomi = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    giorno,
    minuti: Number(p.hour) * 60 + Number(p.minute),
    secondi: Number(p.second),
    settimana: nomi.indexOf(MESI_BREVI.format(new Date())) + 1,
  };
}

const sommaGiorni = (giorno: string, n: number) => {
  const d = new Date(`${giorno}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Se mancano meno di 7 minuti alla mezzanotte di Roma o ne sono passati meno di 2, aspetta le 00:02. Ritorna i ms attesi. */
async function evitaLaMezzanotte(): Promise<number> {
  const { minuti, secondi } = adessoRoma();
  if (minuti >= 23 * 60 + 53 || minuti < 2) {
    const alle = minuti < 2 ? 2 * 60 : 24 * 60 + 2 * 60;
    const attesaMs = ((alle - minuti) * 60 - secondi + 10) * 1000;
    await new Promise(resolve => setTimeout(resolve, attesaMs));
    return attesaMs;
  }
  return 0;
}

const URL_REGOLE = `/api/admin/timbrature/regole?scuola_id=${IDS.SCUOLA}`;

type Regole = {
  regole: { attiva: boolean; attivaDal: string | null; provaFinoAl: string | null; responsabileId: string | null };
  orari: Array<{ dal: string; inizio: string; fine: string; giorni: number[]; tolleranzaMin: number }>;
  responsabile: { id: string } | null;
};

/** Lettura delle regole della sede di prova; `spente` = le tabelle non ci sono (409 TIMBRATURE_SPENTE). */
async function leggiRegole(richieste: APIRequestContext): Promise<{ spente: true } | { spente: false; dati: Regole }> {
  const res = await richieste.get(URL_REGOLE);
  if (res.status() === 409 && (await res.json()).codice === 'TIMBRATURE_SPENTE') return { spente: true };
  expect(res.status(), 'GET regole').toBe(200);
  return { spente: false, dati: (await res.json()) as Regole };
}

async function scrivi(richieste: APIRequestContext, corpo: Record<string, unknown>) {
  const res = await richieste.put('/api/admin/timbrature/regole', { data: { scuola_id: IDS.SCUOLA, ...corpo } });
  expect(res.status(), `PUT regole ${JSON.stringify(Object.keys(corpo))}: ${await res.text()}`).toBe(200);
}

/** Annulla le timbrature valide di oggi dell'insegnante di prova (la segreteria lo può fare entro 60 giorni). */
async function annullaLeTimbratureDiOggi(richieste: APIRequestContext, giorno: string) {
  const res = await richieste.get(`/api/admin/timbrature/giorno?scuola_id=${IDS.SCUOLA}&giorno=${giorno}`);
  expect(res.status(), 'GET giorno').toBe(200);
  const dati = (await res.json()) as { persone: Array<{ utenteId: string; timbrature: Array<{ id: string }> }> };
  const persona = dati.persone.find(p => p.utenteId === IDS.DOCENTE);
  for (const t of persona?.timbrature ?? []) {
    const r = await richieste.post('/api/admin/timbrature/manuale', {
      data: { scuola_id: IDS.SCUOLA, sostituisce_id: t.id, solo_annulla: true, motivo: 'errore_di_timbratura' },
    });
    expect(r.status(), `annullo timbratura: ${await r.text()}`).toBe(200);
  }
}

/** Le cifre dello schermo: dalla pagina se le mostra, di notte dalla stessa route che la pagina interroga. */
async function leggiCifre(schermo: Page): Promise<string> {
  const sulloSchermo = schermo.getByTestId('schermo-cifre');
  const visibile = await sulloSchermo.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true, () => false);
  if (visibile) {
    let cifre = '';
    await expect.poll(async () => { cifre = (await sulloSchermo.innerText()).replace(/\D/g, ''); return cifre.length; }, { timeout: 10_000 }).toBe(6);
    return cifre;
  }
  const res = await schermo.context().request.get('/api/schermo/codice');
  expect(res.status(), 'GET /api/schermo/codice dal contesto dello schermo').toBe(200);
  const cifre = String((await res.json()).cifre ?? '').replace(/\D/g, '');
  expect(cifre).toMatch(/^\d{6}$/);
  return cifre;
}

async function apriContesto(browser: Browser, storageState?: string) {
  const contesto = await browser.newContext({ storageState, serviceWorkers: 'block', locale: 'it-IT', timezoneId: FUSO });
  return { contesto, pagina: await contesto.newPage() };
}

test('timbratura dell’insegnante: dall’entrata con le cifre alla decisione della segreteria', async ({ page, browser }) => {
  test.setTimeout(240_000);
  expect(process.env.CI, 'Questo collaudo scrive solo nel database E2E della CI').toBeTruthy();

  const stato = await leggiRegole(page.request);
  if (stato.spente) {
    test.info().annotations.push({
      type: 'saltata',
      description: 'Il database non ha le tabelle delle timbrature (supabase/ci/timbrature_solo_ci.sql non applicato): la funzione è spenta.',
    });
    test.skip(true, 'tabelle delle timbrature assenti nel database della CI');
    return;
  }
  const attesaMezzanotte = await evitaLaMezzanotte();
  if (attesaMezzanotte > 0) {
    test.info().annotations.push({ type: 'attesa-mezzanotte', description: `Atteso ${Math.round(attesaMezzanotte / 1000)} s per non attraversare la mezzanotte di Roma.` });
    test.setTimeout(240_000 + attesaMezzanotte);
  }
  const oggi = adessoRoma();
  const domani = sommaGiorni(oggi.giorno, 1);
  const lavorativo = oggi.settimana <= 6;

  const schermo = await apriContesto(browser, STORAGE.admin);
  const segreteria = await apriContesto(browser);
  const docente = await apriContesto(browser, STORAGE.docente);

  try {
    // ── 0. Si riparte da zero: sede spenta, nessuna timbratura di oggi, nessuna prova in corso ──
    let regole = (await leggiRegole(page.request) as { spente: false; dati: Regole }).dati;
    if (regole.regole.attiva) await scrivi(page.request, { attiva: false });
    await annullaLeTimbratureDiOggi(page.request, oggi.giorno);
    if (regole.regole.provaFinoAl && regole.regole.provaFinoAl >= oggi.giorno) await scrivi(page.request, { prova_fino_al: null });

    // ── 1. La direzione nomina il responsabile (dalla pagina) ──
    await page.goto('/admin/timbrature');
    await page.getByRole('button', { name: 'Schermo e regole', exact: true }).click();
    const nomina = page.getByRole('button', { name: 'Nomina', exact: true });
    await expect(page.getByRole('heading', { name: /^Timbrature (spente|accese)$/ })).toBeVisible({ timeout: RENDER });
    if (await nomina.isVisible()) {
      await nomina.click();
      await expect(page.getByText(/^Responsabile della sede: /)).toBeVisible({ timeout: 30_000 });
    }

    // ── 2. L'orario che rende il ritardo indipendente dall'ora (dalla route della pagina) ──
    regole = (await leggiRegole(page.request) as { spente: false; dati: Regole }).dati;
    const inVigore = regole.orari.filter(o => o.dal <= oggi.giorno).sort((a, b) => b.dal.localeCompare(a.dal))[0];
    const nostro = !!inVigore && inVigore.inizio === '00:00' && inVigore.tolleranzaMin === 1 && inVigore.giorni.length === 6;
    if (!nostro) {
      const mai = regole.regole.attivaDal === null;
      await scrivi(page.request, { orario: { dal: mai ? oggi.giorno : domani, inizio: '00:00', fine: '23:59', giorni: [1, 2, 3, 4, 5, 6], tolleranza_min: 1 } });
      if (!mai) throw new Error('La sede di prova era già stata accesa con un altro orario: il nostro vale solo da domani, oggi non si può provare un ritardo. Qualcuno ha toccato la sede di prova.');
    }

    // ── 3. La direzione accende (dalla pagina) ──
    await page.getByRole('button', { name: 'Accendi le timbrature', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Sì, accendi', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Timbrature accese', exact: true })).toBeVisible({ timeout: 30_000 });

    // ── 4. Il computer all'ingresso si abbina come schermo (contesto suo) ──
    await schermo.pagina.goto('/admin/timbrature');
    await schermo.pagina.getByRole('button', { name: 'Schermo e regole', exact: true }).click();
    await schermo.pagina.getByRole('button', { name: 'Usa questo computer come schermo', exact: true }).click();
    const sostituisce = schermo.pagina.getByRole('button', { name: 'Sì, usa questo computer', exact: true });
    if (await sostituisce.isVisible().catch(() => false)) await sostituisce.click();
    await schermo.pagina.waitForURL('**/schermo', { timeout: RENDER });
    await expect(schermo.pagina.getByTestId('schermo-timbrature')).toBeVisible({ timeout: RENDER });

    // ── 5. L'insegnante legge l'informativa, preme «Timbra l'entrata» e scrive le cifre ──
    const p = docente.pagina;
    await p.goto('/teacher');
    const informativa = p.getByRole('region', { name: 'Prima di timbrare', exact: true });
    const scheda = p.getByRole('region', { name: 'Timbratura', exact: true });
    await expect(informativa.or(scheda)).toBeVisible({ timeout: RENDER });
    if (await informativa.isVisible()) {
      await informativa.getByRole('button', { name: 'Ho letto', exact: true }).click();
      await expect(scheda).toBeVisible({ timeout: 30_000 });
    }
    await scheda.getByRole('button', { name: 'Timbra l’entrata', exact: true }).click();
    // Dopo un'ora dall'ora attesa la scheda chiede «Stai entrando adesso?»: con l'orario 00:00 succede quasi sempre.
    const entroAdesso = scheda.getByRole('button', { name: 'Sì, entro adesso', exact: true });
    const campo = p.locator('#timbratura-cifre');
    const scriviCodice = scheda.getByRole('button', { name: 'Scrivi il codice', exact: true });
    await expect(entroAdesso.or(campo).or(scriviCodice)).toBeVisible({ timeout: 30_000 });
    if (await entroAdesso.isVisible()) await entroAdesso.click();
    await expect(campo.or(scriviCodice)).toBeVisible({ timeout: 30_000 });
    if (!(await campo.isVisible()) && (await scriviCodice.isVisible())) await scriviCodice.click({ timeout: 3_000 }).catch(() => undefined);
    await expect(campo).toBeVisible({ timeout: 30_000 });

    const esito = p.getByRole('status').filter({ hasText: /Entrata registrata alle|non è valido o è scaduto/ });
    await campo.fill(await leggiCifre(schermo.pagina));
    await expect(esito.first()).toHaveText(/Entrata registrata alle|non è valido o è scaduto/, { timeout: 30_000 });
    if (/scaduto/.test((await esito.first().innerText()))) {
      await expect(campo).toBeVisible();
      await campo.fill(await leggiCifre(schermo.pagina));
    }
    await expect(p.getByRole('status').filter({ hasText: /Entrata registrata alle/ }).first()).toBeVisible({ timeout: 30_000 });

    // ── 6. La segreteria apre il giorno ──
    const s = segreteria.pagina;
    await login(s, EMAILS.segreteria);
    await s.waitForURL('**/admin', { timeout: RENDER });
    await s.goto('/admin/timbrature');
    const riga = s.locator('li[data-stato]').filter({ hasText: 'Docente-E2E' });
    await expect(riga).toBeVisible({ timeout: RENDER });

    if (!lavorativo) {
      // Domenica: nessuno ha il turno, quindi nessun ritardo da decidere.
      await expect(riga).toHaveAttribute('data-stato', 'riposo');
      await expect(riga.getByRole('button', { name: 'Non comunicato', exact: true })).toHaveCount(0);
      test.info().annotations.push({ type: 'domenica', description: 'Nessun turno di domenica: la decisione sul ritardo non si prova.' });
      return;
    }

    await expect(riga).toHaveAttribute('data-stato', 'ritardo_da_decidere');
    await riga.getByRole('button', { name: 'Non comunicato', exact: true }).click();
    await expect(riga).toHaveAttribute('data-stato', 'ritardo_non_comunicato', { timeout: 30_000 });
    await expect(riga).toContainText(/Deciso da: .*Segreteria-E2E/);

    // ── 7. L'insegnante vede lo stesso esito in «Il mio mese» ──
    await p.getByRole('link', { name: 'Il mio mese', exact: true }).click();
    await p.waitForURL('**/teacher/timbrature', { timeout: RENDER });
    await expect(p.getByText(/In ritardo di \d+ minut[oi] · non comunicato/)).toBeVisible({ timeout: RENDER });
  } finally {
    // Sempre, anche a test rosso: sede spenta, schermo scollegato, nessuna timbratura di oggi.
    const fine: string[] = [];
    try { await annullaLeTimbratureDiOggi(page.request, oggi.giorno); } catch (e) { fine.push(`annullo: ${String(e).slice(0, 200)}`); }
    try { await page.request.delete('/api/admin/timbrature/schermo', { data: { scuola_id: IDS.SCUOLA } }); } catch (e) { fine.push(`schermo: ${String(e).slice(0, 200)}`); }
    try { await scrivi(page.request, { attiva: false }); } catch (e) { fine.push(`spegnimento: ${String(e).slice(0, 200)}`); }
    await schermo.contesto.close();
    await segreteria.contesto.close();
    await docente.contesto.close();
    expect(fine, 'La pulizia finale deve riuscire: sede spenta e nessuna timbratura di oggi').toEqual([]);
  }
});

test('database senza le tabelle: la funzione resta spenta, senza errori 500', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const stato = await leggiRegole(page.request);
  if (!stato.spente) {
    test.info().annotations.push({ type: 'saltata', description: 'Le tabelle delle timbrature ci sono: vale la prova completa.' });
    test.skip(true, 'le tabelle delle timbrature ci sono: questa prova serve al database che non le ha');
    return;
  }

  const docente = await apriContesto(browser, STORAGE.docente);
  try {
    // L'insegnante: la home non mostra la scheda (e la lettura risponde senza 500).
    const lettura = docente.pagina.waitForResponse(r => new URL(r.url()).pathname === '/api/teacher/timbrature/oggi', { timeout: RENDER });
    await docente.pagina.goto('/teacher');
    expect((await lettura).status()).toBeLessThan(500);
    await expect(docente.pagina.getByRole('link', { name: /Il mio mese/ })).toHaveCount(0);
    await expect(docente.pagina.getByRole('region', { name: /^(Timbratura|Prima di timbrare)$/ })).toHaveCount(0);

    // La segreteria/direzione: la pagina si apre e lo dice, con parole chiare.
    await page.goto('/admin/timbrature');
    await expect(page.getByRole('alert').filter({ hasText: 'Le timbrature non sono attive per questa sede.' })).toBeVisible({ timeout: RENDER });

    // Nessuna route risponde 500.
    const mese = adessoRoma().giorno.slice(0, 7);
    const giorno = adessoRoma().giorno;
    const admin = [
      `/api/admin/timbrature/regole?scuola_id=${IDS.SCUOLA}`,
      `/api/admin/timbrature/giorno?scuola_id=${IDS.SCUOLA}&giorno=${giorno}`,
      `/api/admin/timbrature/mese?scuola_id=${IDS.SCUOLA}&mese=${mese}`,
      `/api/admin/timbrature/turni?scuola_id=${IDS.SCUOLA}`,
      `/api/admin/timbrature/chiusure?scuola_id=${IDS.SCUOLA}`,
    ];
    for (const url of admin) expect((await page.request.get(url)).status(), url).toBeLessThan(500);
    const teacher = [`/api/teacher/timbrature/oggi`, `/api/teacher/timbrature?mese=${mese}`];
    for (const url of teacher) expect((await docente.pagina.request.get(url)).status(), url).toBeLessThan(500);
    const timbra = await docente.pagina.request.post('/api/teacher/timbrature', { data: { verso: 'entrata', canale: 'cifre', codice: '123456' } });
    expect(timbra.status(), 'POST timbratura').toBeLessThan(500);
    expect((await docente.pagina.request.get('/api/schermo/codice')).status(), 'schermo senza cookie').toBeLessThan(500);
  } finally {
    await docente.contesto.close();
  }
});
