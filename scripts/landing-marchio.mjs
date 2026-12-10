#!/usr/bin/env node
/**
 * PAGINA DELLE VISITE · gli elementi del marchio, presi dal sito kidville.it e alleggeriti.
 *
 *   node scripts/landing-marchio.mjs <cartella degli elementi del sito> <cartella dei caratteri> <video>
 *
 * La pagina deve sembrare la landing dell'anno scorso del sito (decisione del titolare del 10/12/2026), quindi usa i
 * suoi stessi elementi: il logo giallo, il Sindaco 3D, lo sfondo verde con le casette, le icone a linea dei laboratori e
 * il video. Si scaricano a mano dal sito (`wp-content/uploads`, nomi qui sotto) in una cartella fuori dal repo, che si
 * passa come argomento: nel codice non c'è nessun percorso personale. NON si usa `22_logo_yellow.png` della cartella del
 * marchio: ha dentro un segnaposto rosso «Testo».
 *
 * Scrive in `public/visita/`:
 *  · `logo-giallo.webp`, `sindaco.webp`, `casette.webp` (la striscia centrale dello sfondo: col `cover` del telefono
 *    se ne vede solo quella, come sul sito) e `casette-larga.webp` (lo sfondo intero, per tablet e computer);
 *  · `icone/<nome>.webp`: le icone ricolorate nel verde del marchio (#006A5F), per le fasce chiare e per i tondi gialli;
 *  · i caratteri Barlow Condensed 400, 700, 800 e Maven Pro (variabile, 400-500), solo latino (licenza OFL);
 *  · `video-kidville.mp4` (540 px, avvio veloce) e la sua copertina `video-kidville.webp`: il video parte solo al tocco.
 * Il bollino «Iscrizioni 2027/28» non è un file: è disegnato in SVG dentro la pagina (`src/lib/landing/pagina.ts`).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const [elementi, caratteri, video] = process.argv.slice(2)
if (!elementi || !caratteri || !video) {
  console.error('Uso: node scripts/landing-marchio.mjs <cartella degli elementi del sito> <cartella dei caratteri> <video>')
  process.exit(1)
}

const USCITA = join(process.cwd(), 'public', 'visita')
const ICONE = join(USCITA, 'icone')
mkdirSync(ICONE, { recursive: true })

const VERDE = { r: 0, g: 106, b: 95 }

// ── logo, Sindaco, casette ────────────────────────────────────────────────────
await sharp(join(elementi, 'Kidville-giallo.webp')).resize({ width: 600 }).webp({ quality: 88, alphaQuality: 90, effort: 6 })
  .toFile(join(USCITA, 'logo-giallo.webp'))
await sharp(join(elementi, 'Kidville-sindaco.webp')).resize({ width: 360 }).webp({ quality: 80, alphaQuality: 85, effort: 6 })
  .toFile(join(USCITA, 'sindaco.webp'))
{
  const sorgente = join(elementi, 'background-verde-citta.webp')
  const { width, height } = await sharp(sorgente).metadata()
  const largo = 360
  await sharp(sorgente).extract({ left: Math.round((width - largo) / 2), top: 0, width: largo, height })
    .webp({ quality: 60, effort: 6 }).toFile(join(USCITA, 'casette.webp'))
  // Lo sfondo intero, per tablet e computer: il CSS lo chiede solo da 700 px in su, il telefono non lo scarica.
  await sharp(sorgente).webp({ quality: 60, effort: 6 }).toFile(join(USCITA, 'casette-larga.webp'))
}

// ── icone: dal sito, nel verde del marchio (quelle bianche servivano sulle fasce verdi) ──────────────────────────
/** Nome sul sito (`icona-<nome>.webp`) → nome nella pagina. */
const NOMI_ICONE = {
  danza: 'danza',
  musica: 'musica',
  esperienziali: 'arte',
  teatro: 'teatro',
  inglese: 'inglese',
  'psicomotricita-1': 'psicomotricita',
  robotica: 'robotica',
  'app-genitori': 'app',
  'orario-prolungato': 'orario',
  doposcuola: 'documenti',
  'spazi-attrezzati': 'scuola',
}
for (const [sito, nome] of Object.entries(NOMI_ICONE)) {
  const alfa = await sharp(join(elementi, `icona-${sito}.webp`)).resize(128, 128).ensureAlpha().extractChannel(3).toBuffer()
  await sharp({ create: { width: 128, height: 128, channels: 3, background: VERDE } }).joinChannel(alfa)
    .webp({ quality: 90, alphaQuality: 90, effort: 6 }).toFile(join(ICONE, `${nome}.webp`))
}

// ── caratteri ────────────────────────────────────────────────────────────────
for (const f of ['barlow-condensed-400.woff2', 'barlow-condensed-700.woff2', 'barlow-condensed-800.woff2', 'maven-pro.woff2']) {
  copyFileSync(join(caratteri, f), join(USCITA, f))
}

// ── video: 540 px bastano per un video verticale che si guarda nella colonna del telefono ───────────────────────
const ffmpeg = (args) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`ffmpeg ha finito con ${r.status}`)
}
ffmpeg(['-i', video, '-vf', 'scale=540:-2', '-c:v', 'libx264', '-profile:v', 'main', '-crf', '30', '-maxrate', '450k', '-bufsize', '900k', '-preset', 'slow',
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '64k', join(USCITA, 'video-kidville.mp4')])
const fotogramma = join(USCITA, 'video-kidville-fotogramma.png')
ffmpeg(['-ss', '0', '-i', video, '-frames:v', '1', '-vf', 'scale=540:-2', fotogramma])
await sharp(fotogramma).webp({ quality: 55, effort: 6 }).toFile(join(USCITA, 'video-kidville.webp'))
unlinkSync(fotogramma)

for (const cartella of [USCITA, ICONE]) {
  for (const f of readdirSync(cartella)) {
    const p = join(cartella, f)
    if (statSync(p).isFile()) console.log(`${Math.round(statSync(p).size / 1024)} KB\t${p.replace(process.cwd() + '/', '')}`)
  }
}
