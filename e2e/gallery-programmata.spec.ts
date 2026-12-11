import { randomUUID, randomInt } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { IDS, STORAGE } from './fixtures';

// PUBBLICAZIONE PROGRAMMATA DELLA GALLERIA — dalla maestra al genitore, senza risposte finte.
//
// La maestra carica una foto con «Programma»; la foto sta in «Programmate», il genitore del bambino taggato NON
// la vede; «Pubblica subito»; il genitore la vede. Il giro automatico di ogni minuto qui non c'è (il database
// della CI non ha `pg_cron`): l'uscita si prova dal comando a mano, che passa dalla stessa funzione del giro.
//
// ⚠️ IL DATABASE DELLA CI HA SOLO UNA PARTE DELLA MIGRAZIONE (`supabase/ci/galleria_programmata_solo_ci.sql`):
// colonne, pubblicazione programmata e funzione d'uscita. La visibilità del genitore passa quindi dal filtro
// dell'applicazione e l'avviso dal percorso di prima. Le funzioni SQL di produzione si provano in
// `__tests__/db/`, non qui.
//
// ⚠️ UN SOLO BAMBINO TAGGATO, di proposito: il seed tiene spenta la liberatoria di Aurora, e con due o più
// bambini la foto resterebbe «ferma» invece di uscire.
//
// LA SCHEDA SI RICONOSCE DAL FILE (vedi `gallery-caricamento.spec.ts`): nessun contenuto nuovo ha una didascalia.
test.describe.configure({ retries: 0 });
test.use({ storageState: STORAGE.docente, serviceWorkers: 'block' });

const miniaturaDi = (pagina: Page, percorso: string) =>
  pagina.locator(`[data-testid="griglia-media"] img[src*="${percorso}"]`);

/** Le schede qualunque della griglia: la PRESENZA da aspettare prima di dire che una scheda non c'è. */
const schede = (pagina: Page) => pagina.locator('[data-testid="griglia-media"] [role="button"]');

/** Apre la galleria del genitore e restituisce pagina, contesto e id letti dall'API vera. */
async function galleriaDelGenitore(browser: Browser) {
  const contesto = await browser.newContext({ storageState: STORAGE.genitore, serviceWorkers: 'block' });
  const pagina = await contesto.newPage();
  const lettura = pagina.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/gallery',
  );
  await pagina.goto(`/parent/gallery?id=${IDS.A1}`);
  const response = await lettura;
  expect(response.ok()).toBe(true);
  const dati = await response.json() as { media: Array<{ id: string }> };
  return { contesto, pagina, ids: dati.media.map(media => media.id) };
}

test('foto programmata: il genitore la vede solo dopo «Pubblica subito»', async ({ page, browser }) => {
  test.setTimeout(180_000);
  expect(process.env.CI, 'Questo collaudo scrive solo nel database E2E della CI').toBeTruthy();
  const nome = `programmata-e2e-${randomUUID()}.png`;
  // Un minuto tutto suo, fra le 17:00 e le 21:59: il gruppo in «Programmate» è di questa esecuzione sola, e
  // l'orario è futuro sia che la pagina proponga oggi (solo prima delle 15) sia domani.
  const ora = `${randomInt(17, 22)}:${String(randomInt(0, 60)).padStart(2, '0')}`;
  let pubblicazione: Record<string, unknown> | null = null;
  let mediaId: string | null = null;
  const esitiPubblicazione: number[] = [];

  try {
    await page.route('**/api/gallery', async route => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      pubblicazione = route.request().postDataJSON() as Record<string, unknown>;
      const response = await route.fetch();
      // L'id prima dell'esito: chi vede l'esito deve trovare anche l'id.
      if (response.ok()) mediaId = (await response.json()).id as string;
      esitiPubblicazione.push(response.status());
      await route.fulfill({ response });
    });
    page.on('dialog', async dialog => { await dialog.accept(); });

    await page.goto('/teacher/gallery');
    await page.getByRole('button', { name: 'Carica', exact: true }).click();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas non disponibile');
      for (let y = 0; y < 360; y += 8) {
        for (let x = 0; x < 480; x += 8) {
          ctx.fillStyle = `rgb(${(x * 5 + y) % 256},${(y * 7) % 256},${(x * 2 + y) % 256})`;
          ctx.fillRect(x, y, 8, 8);
        }
      }
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.locator('input[type="file"]').setInputFiles({ name: nome, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByRole('button', { name: /Modifica Tag.*1 file/i }).click();
    await page.getByRole('button', { name: /Aurora Arcobaleno-E2E/ }).click();
    await page.getByRole('radio', { name: 'Programma', exact: true }).check();
    await page.getByLabel('Ora', { exact: true }).fill(ora);

    // La lettura di «Programmate» che contiene QUESTA foto: si registra l'attesa prima di caricare.
    const inProgrammate = page.waitForResponse(async response => {
      const url = new URL(response.url());
      if (url.pathname !== '/api/gallery' || url.searchParams.get('stato') !== 'programmate' || !response.ok()) return false;
      const dati = await response.json() as { media: Array<{ id: string }> };
      return dati.media.some(media => media.id === mediaId);
    }, { timeout: 90_000 });
    await page.getByRole('button', { name: 'Programma 1 contenuto', exact: true }).click();

    await expect.poll(() => esitiPubblicazione, { timeout: 60_000 }).toEqual([201]);
    const payload = pubblicazione as Record<string, unknown> | null;
    const percorso = String(payload?.file_url ?? '');
    expect(percorso).toMatch(/^uploads\//);
    expect(String(payload?.programmata_per)).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}T${ora}$`));
    expect(mediaId).toMatch(/^[0-9a-f-]{36}$/i);

    // 1. È in «Programmate», e la griglia (già popolata) non la mostra.
    await inProgrammate;
    await expect(page.getByRole('heading', { name: /^Programmate \(\d+\)$/ })).toBeVisible();
    const pubblicaSubito = page.getByRole('button', { name: new RegExp(`^Pubblica subito i contenuti di .* ${ora}$`) });
    await expect(pubblicaSubito).toBeVisible();
    await expect(schede(page).first()).toBeVisible();
    await expect(miniaturaDi(page, percorso)).toHaveCount(0);

    // 2. Il genitore del bambino taggato non la vede: né dall'API né a schermo.
    const prima = await galleriaDelGenitore(browser);
    try {
      expect(prima.ids.length).toBeGreaterThan(0);
      expect(prima.ids).not.toContain(mediaId);
      await expect(schede(prima.pagina).first()).toBeVisible({ timeout: 30_000 });
      await expect(miniaturaDi(prima.pagina, percorso)).toHaveCount(0);
    } finally {
      await prima.contesto.close();
    }

    // 3. «Pubblica subito», con la conferma.
    const azione = page.waitForResponse(response =>
      response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/gallery/programmate',
    );
    await pubblicaSubito.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Pubblica subito', exact: true }).click();
    const risposta = await azione;
    expect(risposta.status()).toBe(200);
    expect((await risposta.json()).esiti).toEqual([{ id: mediaId, esito: 'pubblicata' }]);
    await expect(page.getByRole('status').filter({ hasText: '1 contenuto pubblicato.' })).toBeVisible();
    await expect(miniaturaDi(page, percorso)).toHaveCount(1, { timeout: 60_000 });
    await expect(pubblicaSubito).toHaveCount(0);

    // 4. Adesso il genitore la vede, e l'immagine si decodifica davvero.
    const dopo = await galleriaDelGenitore(browser);
    try {
      expect(dopo.ids.filter(id => id === mediaId)).toHaveLength(1);
      const miniatura = miniaturaDi(dopo.pagina, percorso);
      await expect(miniatura).toHaveCount(1, { timeout: 30_000 });
      await expect(miniatura).toBeVisible();
      await expect.poll(() => miniatura.evaluate(image => (image as HTMLImageElement).naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0);
    } finally {
      await dopo.contesto.close();
    }
  } finally {
    if (mediaId) {
      const rimozione = await page.request.delete(`/api/gallery?id=${mediaId}&userId=${IDS.DOCENTE}`);
      expect(rimozione.ok()).toBe(true);
    }
  }
});
