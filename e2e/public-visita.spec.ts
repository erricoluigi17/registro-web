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

/** Compila il modulo come una famiglia: i campi obbligatori e la casella della privacy. */
async function compila(page: Page, telefono = TELEFONO) {
  await page.locator('#m-nome').fill(NOME);
  await page.locator('#m-telefono').fill(telefono);
  await page.locator('#m-email').fill(EMAIL);
  await page.locator('#modulo .consenso input').check();
}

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

  test('il Pixel di Meta si carica solo dopo «Accetto»', async ({ page }) => {
    const richiesteMeta: string[] = [];
    await page.route('https://connect.facebook.net/**', async (route) => {
      richiesteMeta.push(route.request().url());
      await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    });
    await page.goto('/visita');
    await expect(page.locator('#biscotti')).toBeVisible();
    await page.locator('#metodo').scrollIntoViewIfNeeded();
    expect(richiesteMeta).toEqual([]);
    await page.locator('#biscotti .si').click();
    await expect(page.locator('#biscotti')).toBeHidden();
    await expect.poll(() => richiesteMeta.length).toBe(1);
    await page.reload();
    await expect(page.locator('#biscotti')).toBeHidden();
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
