import { test, expect, devices, type Page } from '@playwright/test';

/**
 * LA PAGINA DELLE VISITE (`/visita`) SU UN TELEFONO, con e senza JavaScript, con e senza sede nel link.
 *
 * È la pagina su cui arrivano i clic degli annunci, spesso dentro il browser di Instagram o di Facebook: deve arrivare
 * fino alla pagina di grazie in ogni caso. Due uscite sono giuste e una sola è sbagliata:
 *  · `/visita/grazie` con «Fatto.»                      — richiesta registrata o avviso partito;
 *  · `/visita/grazie#non-riuscito` con WhatsApp e numero — sul database della CI la funzione del CRM non c'è e la posta
 *    non è configurata, quindi qui è l'uscita attesa;
 *  · una pagina bianca o un JSON                         — mai.
 *
 * Il modulo è quello della landing dell'anno scorso (nome, cognome, telefono, email, sede, messaggio, casella della
 * privacy); l'età non si chiede, arriva solo dal link. Nessuna scrittura vera: la sede `cesa` non esiste nel database
 * della CI, e dove serve controllare cosa posta il modulo la richiesta si intercetta. Dati sintetici.
 */
// Il telefono senza `defaultBrowserType`: il motore lo sceglie il progetto, non il file (cambiarlo qui forzerebbe un
// processo nuovo). Pixel 7 è comunque Chromium, come il progetto che raccoglie questo spec.
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

const NOME = 'Nomeprova';
const TELEFONO = '333 000 0001';
const EMAIL = 'famiglia.prova@example.invalid';

async function uscitaValida(page: Page) {
  await expect(page).toHaveURL(/\/visita\/grazie/);
  const fatto = page.getByRole('heading', { name: 'Fatto.' });
  const nonRiuscito = page.locator('#non-riuscito');
  await expect(fatto.or(nonRiuscito)).toBeVisible();
  if (await nonRiuscito.isVisible()) {
    await expect(nonRiuscito.locator('a[data-whatsapp]')).toBeVisible();
    await expect(nonRiuscito.locator('a[href^="tel:"]')).toBeVisible();
  }
}

/** Intercetta l'invio e risponde come il server quando va tutto bene: serve a leggere cosa posta il modulo. */
async function intercettaInvio(page: Page) {
  const inviati: URLSearchParams[] = [];
  await page.route('**/api/public/visita', async (route) => {
    const corpo = new URLSearchParams(route.request().postData() ?? '');
    inviati.push(corpo);
    await route.fulfill({
      status: 303,
      headers: { location: `/visita/grazie?sede=${corpo.get('sede')}&r=00000000-0000-4000-8000-000000000001` },
    });
  });
  return inviati;
}

/** Compila il modulo come una famiglia: i campi obbligatori, la casella della privacy e la risposta sui cookie. */
async function compila(page: Page, telefono = TELEFONO, cookie: 'si' | 'no' = 'no') {
  await page.locator('#m-nome').fill(NOME);
  await page.locator('#m-telefono').fill(telefono);
  await page.locator('#m-email').fill(EMAIL);
  await page.locator('#modulo .consenso input').check();
  await rispondiCookie(page, cookie);
}

/** Tocca uno dei due pulsanti della domanda sui cookie, come farebbe un genitore (sull'etichetta). */
async function rispondiCookie(page: Page, cookie: 'si' | 'no') {
  await page.locator('#modulo .scelta-cookie label', { hasText: cookie === 'si' ? 'Accetto' : 'No, grazie' }).click();
}

/**
 * Meta e Google finti: le librerie arrivano vuote, quindi `fbq` e `gtag` restano le code della pagina e le chiamate
 * si leggono in `window.fbq.queue` e `window.dataLayer`. Si contano tutte le richieste verso i due.
 */
async function fingiMetaGoogle(page: Page) {
  const rete = { meta: [] as string[], google: [] as string[] };
  await page.route('https://connect.facebook.net/**', async (route) => {
    rete.meta.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  await page.route('https://www.googletagmanager.com/**', async (route) => {
    rete.google.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  await page.route(/google-analytics\.com|analytics\.google\.com|doubleclick\.net|facebook\.com\/tr/, async (route) => {
    rete.google.push(route.request().url());
    await route.fulfill({ status: 204, body: '' });
  });
  return rete;
}

type Chiamata = [string, ...unknown[]];
/** Le chiamate rimaste nelle code di Meta e Google. */
const code = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] }; dataLayer?: ArrayLike<unknown>[] };
  return {
    meta: (w.fbq?.queue ?? []).map((a) => Array.from(a)) as Chiamata[],
    google: (w.dataLayer ?? []).map((a) => Array.from(a)) as Chiamata[],
  };
});
const consenso = async (page: Page) => (await page.context().cookies()).find((c) => c.name === 'kv_consenso')?.value;

test.describe('pagina /visita · con JavaScript', () => {
  test('il pulsante della prima schermata si vede senza scorrere e porta al modulo', async ({ page }) => {
    await page.goto('/visita');
    const bottone = page.locator('#bottone-apertura');
    await expect(bottone).toBeInViewport();
    await page.locator('#biscotti .no').click();
    await bottone.click();
    await expect(page.locator('#modulo form')).toBeInViewport();
  });

  test('con sede ed età nel link la sede è già scelta, l’età va nel campo nascosto, e il modulo arriva a grazie', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=nido');
    await expect(page.locator('#m-sede')).toHaveValue('cesa');
    await expect(page.locator('#modulo input[name="per"]')).toHaveValue('nido');
    await expect(page.locator('#g-nido')).toBeChecked();
    await compila(page);
    await page.locator('#modulo button[type="submit"]').click();
    await uscitaValida(page);
  });

  test('senza niente nel link si sceglie la sede dal menu; il modulo posta i campi del sito, senza età', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?utm_campaign=campagna-prova');
    await expect(page.locator('#m-sede')).toHaveValue('');
    await compila(page);
    await page.locator('#m-cognome').fill('Cognomeprova');
    await page.locator('#m-sede').selectOption('giugliano');
    await page.locator('#m-messaggio').fill('Messaggio di prova');
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    expect(inviati).toHaveLength(1);
    expect(Object.fromEntries(inviati[0])).toMatchObject({
      nome: NOME, cognome: 'Cognomeprova', telefono: TELEFONO, email: EMAIL, sede: 'giugliano', messaggio: 'Messaggio di prova',
      privacy: 'si', per: '', sito_web: '', utm_campaign: 'campagna-prova',
    });
  });

  test('senza una risposta sui cookie il modulo non parte', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?sede=cesa');
    await page.locator('#m-nome').fill(NOME);
    await page.locator('#m-telefono').fill(TELEFONO);
    await page.locator('#m-email').fill(EMAIL);
    await page.locator('#modulo .consenso input').check();
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page).toHaveURL(/\/visita\?sede=cesa$/);
    expect(inviati).toHaveLength(0);
  });

  test('senza la spunta sulla privacy il modulo non parte', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?sede=cesa');
    await page.locator('#m-nome').fill(NOME);
    await page.locator('#m-telefono').fill(TELEFONO);
    await page.locator('#m-email').fill(EMAIL);
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page).toHaveURL(/\/visita\?sede=cesa$/);
    expect(inviati).toHaveLength(0);
  });

  test('un numero troppo corto si corregge sulla pagina, senza inviare', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?sede=cesa');
    await compila(page, '333 12');
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page.locator('#modulo .errore-numero')).toBeVisible();
    await expect(page).toHaveURL(/\/visita\?/);
    expect(inviati).toHaveLength(0);
  });

  test('ad Aversa la primaria non c’è: niente età dal link e niente linguetta della primaria', async ({ page }) => {
    await page.goto('/visita?sede=aversa&per=primaria');
    await expect(page.locator('#m-sede')).toHaveValue('aversa');
    await expect(page.locator('#modulo input[name="per"]')).toHaveValue('');
    await expect(page.locator('label[for="g-primaria"]')).toBeHidden();
  });

  test('dal riquadro si arriva all’informativa della pagina e si torna al modulo', async ({ page }) => {
    await page.goto('/visita');
    await page.locator('#biscotti a', { hasText: 'Privacy' }).click();
    await expect(page).toHaveURL(/\/visita\/privacy$/);
    await expect(page.getByRole('heading', { name: 'La visita fissata' })).toBeVisible();
    await page.locator('a[href="/visita#modulo"]').first().click();
    await expect(page).toHaveURL(/\/visita#modulo$/);
    await expect(page.locator('#modulo form')).toBeInViewport();
  });

  test('il video parte solo quando lo si tocca', async ({ page }) => {
    await page.goto('/visita');
    await page.locator('#biscotti .no').click();
    await expect(page.locator('#apertura video')).toHaveCount(0);
    await page.locator('#apertura a.video').click();
    await expect(page.locator('#apertura video.filmato')).toHaveCount(1);
    await expect(page).toHaveURL(/\/visita$/);
  });

  test('il pulsante fisso compare dopo quello dell’apertura e sparisce quando il modulo è a vista', async ({ page }) => {
    await page.goto('/visita?sede=cesa');
    await page.locator('#biscotti .no').click();
    const fisso = page.locator('#pulsante-fisso');
    await expect(fisso).toBeHidden();
    await page.locator('#perche').scrollIntoViewIfNeeded();
    await expect(fisso).toBeVisible();
    await page.locator('#modulo form').scrollIntoViewIfNeeded();
    await expect(fisso).toBeHidden();
  });

  test('prima di «Accetto» nessuna richiesta a Meta o Google; dopo, il Pixel e il tag di Google', async ({ page }) => {
    const rete = await fingiMetaGoogle(page);
    await page.goto('/visita');
    await expect(page.locator('#biscotti')).toBeVisible();
    await page.locator('#metodo').scrollIntoViewIfNeeded();
    expect(rete).toEqual({ meta: [], google: [] });
    await page.locator('#biscotti .si').click();
    await expect(page.locator('#biscotti')).toBeHidden();
    await expect.poll(() => rete.meta.length).toBe(1);
    await expect.poll(() => rete.google.filter((u) => u.includes('googletagmanager.com/gtag/js?id=G-')).length).toBe(1);
    await page.reload();
    await expect(page.locator('#biscotti')).toBeHidden();
  });

  test('«Accetto» nel modulo: riquadro chiuso, kv_consenso=si, Pixel e tag di Google caricati una volta', async ({ page }) => {
    const rete = await fingiMetaGoogle(page);
    await page.goto('/visita');
    await page.locator('#modulo form').scrollIntoViewIfNeeded();
    expect(rete).toEqual({ meta: [], google: [] });
    await rispondiCookie(page, 'si');
    await expect(page.locator('#biscotti')).toBeHidden();
    expect(await consenso(page)).toBe('si');
    await expect.poll(() => rete.meta.length).toBe(1);
    await expect.poll(() => rete.google.filter((u) => u.includes('googletagmanager.com')).length).toBe(1);
    const { google } = await code(page);
    expect(google).toContainEqual(['consent', 'default', {
      ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted',
    }]);
    expect(google).toContainEqual(['config', 'G-PQ6XBNW9GZ', { client_id: expect.stringMatching(/^\d{9}\.\d{10}$/) }]);
  });

  test('«No, grazie» nel modulo: riquadro chiuso, kv_consenso=no, nessuna richiesta', async ({ page }) => {
    const rete = await fingiMetaGoogle(page);
    await page.goto('/visita');
    await page.locator('#modulo form').scrollIntoViewIfNeeded();
    await rispondiCookie(page, 'no');
    await page.locator('#apertura').scrollIntoViewIfNeeded();
    await expect(page.locator('#biscotti')).toBeHidden();
    expect(await consenso(page)).toBe('no');
    expect(rete).toEqual({ meta: [], google: [] });
  });

  test('chi ha risposto nel riquadro trova la risposta segnata nel modulo, e può cambiarla', async ({ page }) => {
    await fingiMetaGoogle(page);
    await page.goto('/visita');
    await page.locator('#biscotti .si').click();
    await expect(page.locator('#modulo .scelta-cookie input[value="si"]')).toBeChecked();
    await page.reload();
    await expect(page.locator('#modulo .scelta-cookie input[value="si"]')).toBeChecked();
    await page.locator('#modulo form').scrollIntoViewIfNeeded();
    await rispondiCookie(page, 'no');
    expect(await consenso(page)).toBe('no');
    // Il ripensamento si dice anche alle librerie già caricate.
    const { meta, google } = await code(page);
    expect(meta).toContainEqual(['consent', 'revoke']);
    expect(google).toContainEqual(['consent', 'update', {
      ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied',
    }]);
  });

  test('Accetto e invio subito: la richiesta porta la scelta e l’id di Analytics', async ({ page }) => {
    await fingiMetaGoogle(page);
    let corpo: URLSearchParams | null = null;
    let biscotti = '';
    await page.route('**/api/public/visita', async (route) => {
      corpo = new URLSearchParams(route.request().postData() ?? '');
      biscotti = (await route.request().allHeaders()).cookie ?? '';
      await route.fulfill({ status: 303, headers: { location: '/visita/grazie?sede=cesa&r=00000000-0000-4000-8000-000000000001' } });
    });
    await page.goto('/visita?sede=cesa');
    await page.locator('#m-nome').fill(NOME);
    await page.locator('#m-telefono').fill(TELEFONO);
    await page.locator('#m-email').fill(EMAIL);
    await page.locator('#modulo .consenso input').check();
    await page.evaluate(() => {
      (document.querySelector('#modulo .scelta-cookie input[value="si"]') as HTMLInputElement).click();
      (document.querySelector('#modulo button[type="submit"]') as HTMLButtonElement).click();
    });
    await expect(page).toHaveURL(/\/visita\/grazie/);
    expect(corpo!.get('cookie')).toBe('si');
    expect(biscotti).toContain('kv_consenso=si');
    expect(biscotti).toMatch(/(?:^|; )_ga=GA1\.1\.\d{9}\.\d{10}(?:;|$)/);
  });

  test('un _ga già scritto (vecchio sito, visita di prima) resta com’è e va a Google come client_id', async ({ page }) => {
    await fingiMetaGoogle(page);
    const host = new URL(test.info().project.use.baseURL ?? 'http://localhost:3000').hostname;
    await page.context().addCookies([{ name: '_ga', value: 'GA1.1.123456789.1700000000', domain: host, path: '/' }]);
    await page.goto('/visita');
    await page.locator('#biscotti').getByRole('button', { name: 'Accetto' }).click();
    await expect.poll(async () => (await code(page)).google.some((c) => c[0] === 'config')).toBe(true);
    const ga = (await page.context().cookies()).filter((c) => c.name === '_ga').map((c) => c.value);
    expect(ga).toEqual(['GA1.1.123456789.1700000000']);
    const config = (await code(page)).google.find((c) => c[0] === 'config');
    expect(config?.[2]).toEqual({ client_id: '123456789.1700000000' });
  });

  test('col modulo a vista il riquadro si fa da parte, e torna se si risale senza aver risposto', async ({ page }) => {
    await page.goto('/visita');
    await expect(page.locator('#biscotti')).toBeVisible();
    await page.locator('#modulo .scelta-cookie').scrollIntoViewIfNeeded();
    await expect(page.locator('#biscotti')).toBeHidden();
    await page.locator('#apertura').scrollIntoViewIfNeeded();
    await expect(page.locator('#biscotti')).toBeVisible();
  });

  test('con gclid nel link il modulo lo posta', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?sede=cesa&gclid=Cj0KCQprova_1-2&wbraid=CLjQprova12');
    await compila(page);
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    expect(inviati[0].get('gclid')).toBe('Cj0KCQprova_1-2');
    expect(inviati[0].get('wbraid')).toBe('CLjQprova12');
    expect(inviati[0].get('cookie')).toBe('no');
  });

  test('chi dice no non carica niente, neanche alla visita dopo', async ({ page }) => {
    const richiesteMeta: string[] = [];
    await page.route('https://connect.facebook.net/**', async (route) => {
      richiesteMeta.push(route.request().url());
      await route.abort();
    });
    await page.goto('/visita');
    await page.locator('#biscotti .no').click();
    await page.reload();
    await expect(page.locator('#biscotti')).toBeHidden();
    await page.locator('#modulo').scrollIntoViewIfNeeded();
    expect(richiesteMeta).toEqual([]);
  });
});

test.describe('pagina /visita · senza JavaScript (browser dentro le app)', () => {
  test.use({ javaScriptEnabled: false });

  test('si vede tutto il modulo, e l’invio arriva a grazie', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=nido');
    await expect(page.locator('#m-nome')).toBeVisible();
    await expect(page.locator('#biscotti')).toBeHidden();
    await page.locator('#m-sede').selectOption('cesa');
    await compila(page);
    await page.locator('#modulo button[type="submit"]').click();
    await uscitaValida(page);
  });

  test('senza una risposta sui cookie il modulo non parte, anche senza script', async ({ page }) => {
    await page.goto('/visita?sede=cesa');
    await page.locator('#m-sede').selectOption('cesa');
    await page.locator('#m-nome').fill(NOME);
    await page.locator('#m-telefono').fill(TELEFONO);
    await page.locator('#m-email').fill(EMAIL);
    await page.locator('#modulo .consenso input').check();
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page).toHaveURL(/\/visita\?sede=cesa$/);
    await expect(page.locator('#modulo .scelta-cookie input[value="si"]')).not.toBeChecked();
  });

  test('un numero sbagliato torna al modulo con l’avviso, sempre senza script', async ({ page }) => {
    await page.goto('/visita');
    await page.locator('#m-sede').selectOption('cesa');
    await compila(page, '333 12');
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page).toHaveURL(/\/visita\?sede=cesa#modulo-errore$/);
    await expect(page.locator('#modulo-errore')).toBeVisible();
  });

  test('le linguette della giornata e le domande funzionano anche senza script', async ({ page }) => {
    await page.goto('/visita');
    await expect(page.locator('[data-giornata="nido"]')).toBeVisible();
    await page.locator('label[for="g-primaria"]').click();
    await expect(page.locator('[data-giornata="primaria"]')).toBeVisible();
    await expect(page.locator('[data-giornata="nido"]')).toBeHidden();
    const dubbio = page.locator('#dubbi details').first();
    await dubbio.locator('summary').click();
    await expect(dubbio.locator('p')).toBeVisible();
  });
});

test.describe('pagina /visita · impaginazione sul telefono', () => {
  test('niente scorre di lato: la pagina è larga quanto lo schermo', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=infanzia');
    const larghezza = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(larghezza).toBe(page.viewportSize()!.width);
  });

  // La domanda sui cookie si è allungata (11/12/2026): sul telefono più stretto domanda e pulsanti stanno ancora in una
  // schermata, i due pulsanti affiancati, interi e sotto la domanda, e niente scorre di lato.
  test.describe('su un telefono stretto (320×568)', () => {
    test.use({ viewport: { width: 320, height: 568 } });

    test('la domanda sui cookie e i suoi due pulsanti stanno in una schermata, affiancati, senza scorrere di lato', async ({ page }) => {
      await page.goto('/visita?sede=cesa');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      const domanda = page.locator('#modulo .scelta-cookie legend');
      await expect(domanda).toContainText('Ci aiutate a capire quali annunci');
      // Scorrimento immediato (la pagina scorre morbida) e tutte le misure in un colpo solo.
      const { l, si, no } = await domanda.evaluate((x) => {
        x.scrollIntoView({ block: 'start', behavior: 'instant' });
        const [a, b] = [...x.closest('fieldset')!.querySelectorAll('label')].map((e) => e.getBoundingClientRect().toJSON());
        return { l: x.getBoundingClientRect().toJSON(), si: a, no: b };
      });
      expect(l.top).toBeGreaterThanOrEqual(0);
      expect(Math.round(si.top)).toBe(Math.round(no.top));
      for (const b of [si, no]) {
        expect(b.top).toBeGreaterThanOrEqual(l.bottom - 1);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(320);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.bottom).toBeLessThanOrEqual(568);
      }
    });
  });

  test('le tre sedi stanno in una schermata', async ({ page }) => {
    await page.goto('/visita');
    const sedi = await page.locator('#sedi').boundingBox();
    expect(sedi!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  });

  test('col link della sede la giornata mostra le foto di quella sede', async ({ page }) => {
    await page.goto('/visita?sede=aversa&per=nido');
    await expect(page.locator('[data-giornata="nido"] figure:visible figcaption').first()).toContainText('Kidville Aversa');
    await page.goto('/visita');
    await expect(page.locator('[data-giornata="nido"] figure:visible figcaption').first()).toContainText('Kidville Giugliano');
  });

  test('la pagina di grazie arriva in fondo allo schermo, senza fascia vuota', async ({ page }) => {
    await page.goto('/visita/grazie?sede=cesa&r=00000000-0000-4000-8000-000000000001');
    await page.locator('#biscotti .no').click();
    const piede = await page.locator('footer.piede').boundingBox();
    const schermo = page.viewportSize()!;
    expect(Math.round(piede!.y + piede!.height)).toBeGreaterThanOrEqual(schermo.height - 1);
    expect(piede!.height).toBeLessThan(160);
  });
});

/**
 * Da tablet e computer la pagina non deve restare una colonna stretta in mezzo (titolare, 10/12/2026): le fasce si
 * allargano come nella landing del sito. Qui si controlla la forma, non i colori: affiancate le cose che su uno schermo
 * largo stanno affiancate, e niente che scorre di lato.
 */
test.describe('pagina /visita · tablet e computer', () => {
  const stessaRiga = async (page: Page, selettore: string) => {
    const alti = await page.locator(selettore).evaluateAll((el) => el.map((x) => Math.round(x.getBoundingClientRect().top)));
    return new Set(alti).size;
  };

  for (const [nome, schermo] of [['computer', { width: 1366, height: 768 }], ['tablet', { width: 768, height: 1024 }]] as const) {
    test.describe(nome, () => {
      test.use({ viewport: schermo, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

      test('niente scorre di lato, e le sedi e le foto dei bambini stanno a tre per riga', async ({ page }) => {
        await page.goto('/visita');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(schermo.width);
        expect(await stessaRiga(page, '#sedi .elenco-sedi li')).toBe(1);
        expect(await stessaRiga(page, '#bambini figure')).toBe(2);
        const striscia = await page.locator('#bambini .scorre').evaluate((x) => x.scrollWidth - x.clientWidth);
        expect(striscia).toBe(0);
      });

      test('il modulo mette nome e cognome, telefono ed email a due a due', async ({ page }) => {
        await page.goto('/visita');
        expect(await stessaRiga(page, '#m-nome, #m-cognome')).toBe(1);
        expect(await stessaRiga(page, '#m-telefono, #m-email')).toBe(1);
      });
    });
  }

  test.describe('computer', () => {
    test.use({ viewport: { width: 1366, height: 768 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

    test('le fasce usano la larghezza: apertura e «Perché» su due colonne, contenuto oltre i 1000 px', async ({ page }) => {
      await page.goto('/visita');
      const marchio = (await page.locator('.lato-marchio').boundingBox())!;
      const titolo = (await page.locator('.lato-titolo').boundingBox())!;
      expect(titolo.x).toBeGreaterThanOrEqual(marchio.x + marchio.width);
      const foto = (await page.locator('#perche .dentro > img').boundingBox())!;
      const testo = (await page.locator('.perche-testo').boundingBox())!;
      expect(testo.x).toBeGreaterThanOrEqual(foto.x + foto.width);
      for (const fascia of ['#apertura', '#perche', '#sedi', '#metodo', '#laboratori', '#genitori']) {
        const dentro = (await page.locator(`${fascia} .dentro`).first().boundingBox())!;
        expect(dentro.width, fascia).toBeGreaterThan(1000);
      }
      // Il pulsante dell'apertura resta nella prima schermata anche su un portatile.
      const bottone = (await page.locator('#bottone-apertura').boundingBox())!;
      expect(bottone.y + bottone.height).toBeLessThanOrEqual(768);
    });
  });
});

/**
 * LA PAGINA DI GRAZIE E I DUE CONTEGGI. Il «contatto» (Lead a Meta, `invio_modulo_contatti` a Google) parte una volta
 * sola per richiesta: dopo averlo messo in coda la pagina toglie `r` dall'indirizzo, così un ricaricamento non lo
 * ripete. La sede di collaudo non conta, salvo le prove fatte apposta (`t=1`).
 */
test.describe('pagina /visita/grazie · i conteggi di Meta e Google', () => {
  const R = '00000000-0000-4000-8000-000000000001';

  test.beforeEach(async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'kv_consenso', value: 'si', url: baseURL! }]);
  });

  test('il contatto parte una volta sola, anche se si ricarica; il tocco su WhatsApp si conta', async ({ page }) => {
    await fingiMetaGoogle(page);
    await page.goto(`/visita/grazie?sede=cesa&r=${R}`);
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    let { meta, google } = await code(page);
    expect(google).toContainEqual(['event', 'invio_modulo_contatti', { sede: 'cesa', eta: '' }]);
    expect(meta).toContainEqual(['track', 'Lead', { sede: 'cesa', eta: '' }, { eventID: R }]);
    await expect(page).not.toHaveURL(/[?&]r=/);
    await expect(page).toHaveURL(/\/visita\/grazie\?sede=cesa$/);
    await page.reload();
    ({ meta, google } = await code(page));
    expect(google.filter((c) => c[1] === 'invio_modulo_contatti')).toEqual([]);
    expect(meta.filter((c) => c[1] === 'Lead')).toEqual([]);
    // Il tocco su WhatsApp: si ferma l'apertura di wa.me, per leggere le code sulla pagina.
    await page.evaluate(() => document.addEventListener('click', (e) => e.preventDefault()));
    await page.locator('.riuscito a[data-whatsapp]').click();
    ({ meta, google } = await code(page));
    expect(google).toContainEqual(['event', 'click_whatsapp', { sede: 'cesa', eta: '' }]);
    expect(meta).toContainEqual(['track', 'Contact', { sede: 'cesa', eta: '' }]);
  });

  test('la sede di prova non conta niente, salvo con t=1', async ({ page }) => {
    await fingiMetaGoogle(page);
    await page.goto(`/visita/grazie?sede=prova&r=${R}`);
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    let { meta, google } = await code(page);
    expect(google.filter((c) => c[1] === 'invio_modulo_contatti')).toEqual([]);
    expect(meta.filter((c) => c[1] === 'Lead')).toEqual([]);
    await page.goto(`/visita/grazie?sede=prova&r=${R}&t=1`);
    ({ meta, google } = await code(page));
    expect(google.filter((c) => c[1] === 'invio_modulo_contatti')).toHaveLength(1);
    expect(meta.filter((c) => c[1] === 'Lead')).toHaveLength(1);
  });
});

/**
 * IL «NO» DOPO L'INVIO (regia, 11/12/2026). Chi ha inviato il modulo con «Accetto» e poi sceglie «No» nel riquadro dei
 * cookie, su una qualsiasi delle tre pagine: la pagina manda a `POST /api/public/visita/ritiro` l'identificativo casuale
 * della richiesta, che la pagina di grazie ha tenuto nel cookie tecnico `kv_richiesta` (solo per le pagine `/visita`).
 * Una volta sola; mai nell'indirizzo. Solo da «sì» a «no»: un «Accetto» dopo un «No» non manda niente.
 */
test.describe('pagina /visita · il «No» dopo l’invio', () => {
  const R = '00000000-0000-4000-8000-000000000001';

  /** La porta del «No», finta: si contano i corpi che riceve; risponde con `stati` in ordine (poi sempre 204). */
  async function intercettaRitiro(page: Page, stati: number[] = []) {
    const corpi: string[] = [];
    await page.route('**/api/public/visita/ritiro', async (route) => {
      corpi.push(route.request().postData() ?? '');
      await route.fulfill({ status: stati.shift() ?? 204, body: '' });
    });
    return corpi;
  }
  const richiesta = async (page: Page) => (await page.context().cookies()).find((c) => c.name === 'kv_richiesta');
  // Come la scrive la pagina di grazie: percorso `/visita` (con `url` Playwright metterebbe `/`).
  const ricordata = (baseURL: string) => ({ name: 'kv_richiesta', value: R, domain: new URL(baseURL).hostname, path: '/visita' });

  test('«Accetto» nel modulo, poi «No» sulla pagina di grazie: l’identificativo va alla porta una volta sola', async ({ page }) => {
    await fingiMetaGoogle(page);
    await intercettaInvio(page);
    const corpi = await intercettaRitiro(page);
    await page.goto('/visita?sede=cesa');
    await compila(page, TELEFONO, 'si');
    await page.locator('#modulo button[type=submit]').click();
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    const tenuta = await richiesta(page);
    expect(tenuta).toMatchObject({ value: R, path: '/visita', sameSite: 'Lax' });

    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await expect.poll(() => corpi.length).toBe(1);
    expect(JSON.parse(corpi[0])).toEqual({ r: R });
    expect(await consenso(page)).toBe('no');
    await expect.poll(() => richiesta(page)).toBeUndefined();
    expect(page.url()).not.toContain(R);

    // Di nuovo «No», e «Accetto» seguito da «No»: niente più.
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .si').click();
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await page.waitForTimeout(300);
    expect(corpi).toHaveLength(1);
  });

  test('giorni dopo, sul modulo, dallo stesso browser: cambiare la risposta in «No, grazie» manda il «No»', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'kv_consenso', value: 'si', url: baseURL! }, ricordata(baseURL!)]);
    await fingiMetaGoogle(page);
    const corpi = await intercettaRitiro(page);
    await page.goto('/visita?sede=cesa');
    await rispondiCookie(page, 'no');
    await expect.poll(() => corpi.length).toBe(1);
    expect(JSON.parse(corpi[0])).toEqual({ r: R });
    await expect.poll(() => richiesta(page)).toBeUndefined();
  });

  // Revisione finale (11/12/2026): l'identificativo si dimentica solo quando la porta l'ha ricevuto. Se non risponde bene
  // (troppe richieste, un guasto, niente rete) resta, e la prima pagina /visita che si apre col «No» lo rimanda da sola.
  test('se la porta non risponde bene l’identificativo resta, e alla pagina dopo il «No» riparte da solo', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'kv_consenso', value: 'si', url: baseURL! }, ricordata(baseURL!)]);
    await fingiMetaGoogle(page);
    const corpi = await intercettaRitiro(page, [503]);
    await page.goto('/visita/privacy');
    await page.waitForTimeout(300);
    expect(corpi).toEqual([]); // con «Accetto» aprire una pagina non manda niente
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await expect.poll(() => corpi.length).toBe(1);
    await page.waitForTimeout(300);
    expect(await richiesta(page)).toMatchObject({ value: R });

    await page.goto('/visita?sede=cesa');
    await expect.poll(() => corpi.length).toBe(2);
    expect(JSON.parse(corpi[1])).toEqual({ r: R });
    await expect.poll(() => richiesta(page)).toBeUndefined();

    await page.reload();
    await page.waitForTimeout(300);
    expect(corpi).toHaveLength(2);
  });

  test('anche dall’informativa', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'kv_consenso', value: 'si', url: baseURL! }, ricordata(baseURL!)]);
    await fingiMetaGoogle(page);
    const corpi = await intercettaRitiro(page);
    await page.goto('/visita/privacy');
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await expect.poll(() => corpi.length).toBe(1);
    expect(JSON.parse(corpi[0])).toEqual({ r: R });
  });

  test('«No, grazie» nel modulo: la pagina di grazie non tiene niente, e un «Accetto» dopo non manda niente', async ({ page }) => {
    await fingiMetaGoogle(page);
    await intercettaInvio(page);
    const corpi = await intercettaRitiro(page);
    await page.goto('/visita?sede=cesa');
    await compila(page, TELEFONO, 'no');
    await page.locator('#modulo button[type=submit]').click();
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    expect(await richiesta(page)).toBeUndefined();
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .si').click();
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await page.waitForTimeout(300);
    expect(corpi).toEqual([]);
  });

  test('senza un invio da questo browser il «No» resta sulla pagina', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'kv_consenso', value: 'si', url: baseURL! }]);
    await fingiMetaGoogle(page);
    const corpi = await intercettaRitiro(page);
    await page.goto('/visita?sede=cesa');
    await page.locator('#rivedi-cookie').click();
    await page.locator('#biscotti .no').click();
    await page.waitForTimeout(300);
    expect(corpi).toEqual([]);
    expect(await consenso(page)).toBe('no');
  });
});
