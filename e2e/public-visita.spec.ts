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
 * Nessuna scrittura vera: la sede `cesa` non esiste nel database della CI (nessuna scheda), e dove serve controllare
 * cosa posta il modulo la richiesta si intercetta. Dati sintetici.
 */
// Il telefono senza `defaultBrowserType`: il motore lo sceglie il progetto, non il file (cambiarlo qui forzerebbe un
// processo nuovo). Pixel 7 è comunque Chromium, come il progetto che raccoglie questo spec.
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

const NOME = 'Nome Prova';
const CELLULARE = '333 000 0001';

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
      headers: { location: `/visita/grazie?sede=${corpo.get('sede')}&per=${corpo.get('per')}&r=00000000-0000-4000-8000-000000000001` },
    });
  });
  return inviati;
}

test.describe('pagina /visita · con JavaScript', () => {
  test('con sede ed età nel link è tutto già scelto, e il modulo arriva a grazie', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=nido');
    await expect(page.locator('#a-sede-cesa')).toBeChecked();
    await expect(page.locator('#a-per-nido')).toBeChecked();
    await expect(page.locator('h1 [data-titolo="nido"]')).toBeVisible();
    await page.locator('#a-nome').fill(NOME);
    await page.locator('#a-cellulare').fill(CELLULARE);
    await page.locator('#modulo button[type="submit"]').click();
    await uscitaValida(page);
  });

  test('senza niente nel link il modulo va a passi: sede, età, poi nome e cellulare', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?utm_campaign=campagna-prova');
    await expect(page.locator('h1 [data-titolo="generale"]')).toBeVisible();
    await expect(page.locator('#a-per-nido')).toBeHidden();
    await expect(page.locator('#a-nome')).toBeHidden();
    await page.locator('label:has(#a-sede-giugliano)').click();
    await expect(page.locator('label:has(#a-per-infanzia)')).toBeVisible();
    await expect(page.locator('#a-nome')).toBeHidden();
    await page.locator('label:has(#a-per-infanzia)').click();
    await page.locator('#a-nome').fill(NOME);
    await page.locator('#a-cellulare').fill(CELLULARE);
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Fatto.' })).toBeVisible();
    expect(inviati).toHaveLength(1);
    expect(Object.fromEntries(inviati[0])).toMatchObject({
      sede: 'giugliano', per: 'infanzia', nome: NOME, cellulare: CELLULARE, sito_web: '', utm_campaign: 'campagna-prova',
    });
  });

  test('un numero troppo corto si corregge sulla pagina, senza inviare', async ({ page }) => {
    const inviati = await intercettaInvio(page);
    await page.goto('/visita?sede=cesa&per=infanzia');
    await page.locator('#a-nome').fill(NOME);
    await page.locator('#a-cellulare').fill('333 12');
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page.locator('#modulo .errore-numero')).toBeVisible();
    await expect(page).toHaveURL(/\/visita\?/);
    expect(inviati).toHaveLength(0);
  });

  test('ad Aversa la primaria non si può scegliere', async ({ page }) => {
    await page.goto('/visita?sede=aversa&per=primaria');
    await expect(page.locator('#a-per-primaria')).toBeDisabled();
    await expect(page.locator('#a-per-primaria')).not.toBeChecked();
    await expect(page.locator('#modulo .nota-aversa')).toBeVisible();
  });

  test('il pulsante «Prenotate la visita» della scheda di una sede la sceglie nel modulo', async ({ page }) => {
    await page.goto('/visita');
    await page.locator('a[data-scegli-sede="aversa"]').click();
    await expect(page.locator('#a-sede-aversa')).toBeChecked();
    await expect(page).toHaveURL(/\/visita$/);
  });

  test('il pulsante fisso compare dopo il primo schermo e sparisce quando il modulo è a vista', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=nido');
    const fisso = page.locator('#pulsante-fisso');
    await expect(fisso).toBeHidden();
    // Abbastanza in basso che del primo modulo non si veda più niente (con sede ed età scelte è lungo).
    await page.locator('#genitori').scrollIntoViewIfNeeded();
    await expect(fisso).toBeVisible();
    await page.locator('#modulo-fine form').scrollIntoViewIfNeeded();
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
    await page.locator('#giornata').scrollIntoViewIfNeeded();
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
    await page.locator('#modulo-fine a[data-whatsapp]').scrollIntoViewIfNeeded();
    expect(richiesteMeta).toEqual([]);
  });
});

test.describe('pagina /visita · senza JavaScript (browser dentro le app)', () => {
  test.use({ javaScriptEnabled: false });

  test('si vede tutto il modulo, e l’invio arriva a grazie', async ({ page }) => {
    await page.goto('/visita?sede=cesa&per=nido');
    await expect(page.locator('h1 [data-titolo="generale"]')).toBeVisible();
    await expect(page.locator('#a-nome')).toBeVisible();
    await expect(page.locator('#pulsante-fisso')).toBeHidden();
    await expect(page.locator('#biscotti')).toBeHidden();
    await page.locator('label:has(#a-sede-cesa)').click();
    await page.locator('label:has(#a-per-nido)').click();
    await page.locator('#a-nome').fill(NOME);
    await page.locator('#a-cellulare').fill(CELLULARE);
    await page.locator('#modulo button[type="submit"]').click();
    await uscitaValida(page);
  });

  test('un numero sbagliato torna al modulo con l’avviso, sempre senza script', async ({ page }) => {
    await page.goto('/visita');
    await page.locator('label:has(#a-sede-cesa)').click();
    await page.locator('label:has(#a-per-infanzia)').click();
    await page.locator('#a-nome').fill(NOME);
    await page.locator('#a-cellulare').fill('333 12');
    await page.locator('#modulo button[type="submit"]').click();
    await expect(page).toHaveURL(/\/visita\?sede=cesa&per=infanzia#modulo-errore$/);
    await expect(page.locator('#modulo-errore')).toBeVisible();
  });

  test('le linguette della giornata funzionano anche senza script', async ({ page }) => {
    await page.goto('/visita');
    await expect(page.locator('[data-giornata="nido"]')).toBeVisible();
    await page.locator('label[for="g-primaria"]').click();
    await expect(page.locator('[data-giornata="primaria"]')).toBeVisible();
    await expect(page.locator('[data-giornata="nido"]')).toBeHidden();
  });
});

test.describe('pagina /visita · impaginazione sul telefono', () => {
  test('le recensioni sono alte uguali: sotto la fila non resta un vuoto', async ({ page }) => {
    await page.goto('/visita');
    const altezze = await page.locator('[data-recensione]').evaluateAll((el) => el.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(altezze.length).toBeGreaterThan(3);
    expect(Math.max(...altezze) - Math.min(...altezze)).toBeLessThanOrEqual(1);
    const fila = await page.locator('#genitori .scorre').boundingBox();
    expect(fila!.height - Math.max(...altezze)).toBeLessThanOrEqual(20);
  });

  test('i pulsanti dell’età sono alti uguali, e il motto sta su una riga', async ({ page }) => {
    await page.goto('/visita?sede=cesa');
    const eta = await page.locator('#modulo .passo-2 .scelta span').evaluateAll((el) => el.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(new Set(eta).size).toBe(1);
    const motto = await page.locator('.testata p').evaluate((e) => ({ alto: e.getBoundingClientRect().height, riga: parseFloat(getComputedStyle(e).lineHeight) }));
    expect(motto.alto).toBeLessThanOrEqual(motto.riga * 1.2);
  });

  test('col link della sede la giornata mostra le foto di quella sede', async ({ page }) => {
    await page.goto('/visita?sede=aversa&per=nido');
    await expect(page.locator('[data-giornata="nido"] figure:visible figcaption').first()).toContainText('Kidville Aversa');
    await page.goto('/visita');
    await expect(page.locator('[data-giornata="nido"] figure:visible figcaption').first()).toContainText('Kidville Giugliano');
  });

  test('la pagina di grazie arriva in fondo allo schermo, senza fascia vuota', async ({ page }) => {
    await page.goto('/visita/grazie?sede=cesa&per=nido&r=00000000-0000-4000-8000-000000000001');
    await page.locator('#biscotti .no').click();
    const piede = await page.locator('footer.piede').boundingBox();
    const schermo = page.viewportSize()!;
    expect(Math.round(piede!.y + piede!.height)).toBeGreaterThanOrEqual(schermo.height - 1);
    expect(piede!.height).toBeLessThan(160);
  });
});
