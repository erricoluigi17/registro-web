#!/usr/bin/env node
/**
 * PAGINA DELLE VISITE · le foto per il web.
 *
 *   node scripts/landing-foto.mjs <cartella delle foto ritoccate> <cartella dei fotogrammi dei reel>
 *
 * Le due cartelle stanno fuori dal repo (il brain della scuola e la cartella di lavoro dei reel): si passano come
 * argomenti, così nel codice non c'è nessun percorso personale. Per ogni foto usata da `src/lib/landing/contenuti.ts`
 * scrive in `public/visita/foto/` quattro WebP larghi 480, 640, 828 e 1200 px, col nome `kidville-<sede>-<servizio>-<cosa>`.
 * Scrive anche l'anteprima per WhatsApp (`anteprima.jpg`, 1200x630), il logo bianco (`public/visita/logo.webp`) e
 * copia il Barlow Condensed 700 dell'app (`src/app/fonts`, licenza OFL accanto) in `public/visita/barlow-700.woff2`.
 *
 * Nessun nome di bambino nei nomi dei file. S06 (Cesa dalla strada) non c'è: aspetta il sì del titolare.
 * La prova `__tests__/lib/landing/foto.test.ts` controlla che ogni foto dei contenuti abbia i suoi tre file.
 */
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const [ritoccate, fotogrammi] = process.argv.slice(2)
if (!ritoccate || !fotogrammi) {
  console.error('Uso: node scripts/landing-foto.mjs <cartella delle foto ritoccate> <cartella dei fotogrammi>')
  process.exit(1)
}

const USCITA = join(process.cwd(), 'public', 'visita', 'foto')
const LARGHEZZE = [480, 640, 828, 1200]

/** Codice della foto ritoccata (dentro il nome del file: `NN_<codice>-…`) → nome sul web. */
const RITOCCATE = {
  L03: 'kidville-infanzia-festa-del-gelato',
  L04: 'kidville-infanzia-laboratorio-scienze',
  L05: 'kidville-infanzia-scienziata-con-lente',
  L07: 'kidville-infanzia-biscotti-di-natale',
  L08: 'kidville-personale-foto-di-gruppo',
  G02: 'kidville-giugliano-nido-sala-toy-story',
  G06: 'kidville-giugliano-nido-stanza-nanna',
  G07: 'kidville-giugliano-nido-psicomotricita',
  G08: 'kidville-giugliano-aula-peter-pan',
  G10: 'kidville-giugliano-primaria-aula',
  G11: 'kidville-giugliano-nido-sala-gioco',
  G12: 'kidville-giugliano-nido-aula-dumbo',
  S07: 'kidville-giugliano-nido-sala-gioco-2',
  S09: 'kidville-giugliano-primaria-aula-2',
  C01: 'kidville-cesa-facciata',
  S01: 'kidville-cesa-facciata-giardino',
  C03: 'kidville-cesa-nido-sezione',
  C05: 'kidville-cesa-infanzia-aula-verde',
  C06: 'kidville-cesa-aula-piano-alto',
  C08: 'kidville-cesa-nido-sala-volte',
  C10: 'kidville-cesa-primaria-aula',
  S02: 'kidville-cesa-nido-aula',
  A17: 'kidville-cesa-aula-rossa',
  A21: 'kidville-aversa-giardino-scivolo',
  A22: 'kidville-aversa-ingresso-accoglienza',
  S05: 'kidville-aversa-ingresso-bancone',
}

/** Fotogrammi dei reel (verticali): si ritagliano quadrati sul soggetto. Esclusi quelli con personaggi Disney. */
const FOTOGRAMMI = {
  'reel-merenda-fiocco-rosso-18.jpg': 'kidville-infanzia-merenda',
  'reel-vangogh-cavalletto-viola-1.jpg': 'kidville-infanzia-pittura-cavalletto',
}

/**
 * La foto del primo schermo si vede in 16:10: la si ritaglia QUI, non col CSS, così il telefono non scarica il 40% di
 * pixel che poi non mostra (è l'immagine che decide quanto presto appare la pagina).
 */
const RITAGLI = {
  L03: { rapporto: 16 / 10, dallAlto: 0.35 },
  // La foto di gruppo: le persone stanno nella fascia bassa, il cielo e il prato non servono.
  L08: { rapporto: 2, dallAlto: 0.56 },
}

/** Ritaglio a `rapporto` (larghezza/altezza), spostato verso il basso di `dallAlto` dello spazio che avanza. */
async function ritaglia(sorgente, rapporto, dallAlto) {
  const { width, height } = await sharp(sorgente).metadata()
  const alto = Math.round(width / rapporto)
  const top = Math.round((height - alto) * dallAlto)
  return sharp(sorgente).extract({ left: 0, top, width, height: alto }).toBuffer()
}

async function tre(sorgente, nome, quadrato = false) {
  for (const w of LARGHEZZE) {
    const immagine = sharp(sorgente).rotate()
    if (quadrato) immagine.resize(w, w, { fit: 'cover', position: sharp.strategy.attention })
    else immagine.resize({ width: w, withoutEnlargement: true })
    await immagine.webp({ quality: w > 1000 ? 56 : w > 600 ? 62 : 68, effort: 6 }).toFile(join(USCITA, `${nome}-${w}.webp`))
  }
}

mkdirSync(USCITA, { recursive: true })
const fileRitoccate = readdirSync(ritoccate).filter((f) => f.endsWith('.jpg'))
for (const [codice, nome] of Object.entries(RITOCCATE)) {
  const file = fileRitoccate.find((f) => f.includes(`_${codice}-`))
  if (!file) throw new Error(`Manca la foto ritoccata ${codice} in ${ritoccate}`)
  const r = RITAGLI[codice]
  await tre(r ? await ritaglia(join(ritoccate, file), r.rapporto, r.dallAlto) : join(ritoccate, file), nome)
}
for (const [file, nome] of Object.entries(FOTOGRAMMI)) await tre(join(fotogrammi, file), nome, true)

const festa = join(ritoccate, fileRitoccate.find((f) => f.includes('_L03-')))
await sharp(await ritaglia(festa, 1200 / 630, 0.35)).resize(1200, 630).jpeg({ quality: 80, mozjpeg: true })
  .toFile(join(USCITA, 'anteprima.jpg'))
await sharp(join(process.cwd(), 'public', 'logo_light.png')).resize({ width: 224 }).webp({ quality: 90 })
  .toFile(join(process.cwd(), 'public', 'visita', 'logo.webp'))
// L'icona della scheda del browser: 32 px bastano, quella dell'app pesa 14 KB.
await sharp(join(process.cwd(), 'public', 'icon-192.png')).resize(32, 32).png({ compressionLevel: 9, palette: true })
  .toFile(join(process.cwd(), 'public', 'visita', 'icona-32.png'))

copyFileSync(join(process.cwd(), 'src', 'app', 'fonts', 'BarlowCondensed-Bold.woff2'),
  join(process.cwd(), 'public', 'visita', 'barlow-700.woff2'))

const pesi = readdirSync(USCITA).map((f) => statSync(join(USCITA, f)).size)
console.log(`${pesi.length} file in public/visita/foto, ${Math.round(pesi.reduce((a, b) => a + b, 0) / 1024)} KB in tutto`)
