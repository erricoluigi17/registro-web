#!/usr/bin/env node
/**
 * PAGINA DELLE VISITE · le foto per il web.
 *
 *   node scripts/landing-foto.mjs <cartella delle foto ritoccate> <cartella dei fotogrammi dei reel>
 *
 * Le due cartelle stanno fuori dal repo (il brain della scuola e la cartella di lavoro dei reel): si passano come
 * argomenti, così nel codice non c'è nessun percorso personale. Per ogni foto usata da `src/lib/landing/contenuti.ts`
 * scrive in `public/visita/foto/` quattro WebP larghi 480, 640, 828 e 1200 px, col nome `kidville-<sede>-<servizio>-<cosa>`.
 * Scrive anche l'anteprima per WhatsApp (`anteprima.jpg`, 1200x630) e l'icona della scheda del browser. Logo, Sindaco,
 * casette, icone, caratteri e video li prepara `scripts/landing-marchio.mjs`.
 *
 * Nessun nome di bambino nei nomi dei file. S06 (Cesa dalla strada) non c'è: aspetta il sì del titolare.
 * La prova `__tests__/lib/landing/foto.test.ts` controlla che ogni foto dei contenuti abbia i suoi tre file.
 */
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const [ritoccate, fotogrammi] = process.argv.slice(2)
if (!ritoccate || !fotogrammi) {
  console.error('Uso: node scripts/landing-foto.mjs <cartella delle foto ritoccate> <cartella dei fotogrammi>')
  process.exit(1)
}

const USCITA = join(process.cwd(), 'public', 'visita', 'foto')
const LARGHEZZE = [480, 640, 828, 1200]

/**
 * Codice della foto ritoccata (dentro il nome del file: `NN_<codice>-…`) → nome sul web. Sulla pagina non vanno
 * immagini con pupazzi o disegni Disney (regola del titolare): le foto che ne hanno si ritagliano qui sotto (`RITAGLI`),
 * senza toccare i pixel. G02, G08 e G12 sono fuori dal 10/12/2026: nei ritocchi i personaggi Disney sono già sostituiti
 * dal Sindaco, ma si rimettono solo col sì del titolare.
 */
const RITOCCATE = {
  L05: 'kidville-infanzia-scienziata-con-lente',
  L07: 'kidville-infanzia-biscotti-di-natale',
  G06: 'kidville-giugliano-nido-stanza-nanna',
  G07: 'kidville-giugliano-nido-psicomotricita',
  G10: 'kidville-giugliano-primaria-aula',
  G11: 'kidville-giugliano-nido-sala-gioco',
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
  A21: 'kidville-aversa-giardino-scivolo',
  A22: 'kidville-aversa-ingresso-accoglienza',
  S05: 'kidville-aversa-ingresso-bancone',
}

/**
 * Fotogrammi dei reel (verticali, tutti con la divisa Kidville): file → [nome sul web, zona]. Le foto con i bambini le
 * ha scelte il titolare il 10/12/2026 dai provini della pagina di scelta, che li mostrava in 4:5 (tutta la larghezza,
 * da una certa altezza in giù). La zona [sinistra, alto, larghezza, altezza] parte da quel ritaglio:
 *  · la pittura al cavalletto (foto grande di «Perché scegliere Kidville») resta in 4:5 com'è stata scelta: dentro
 *    ci sono la tela col viola, la mano col pennello e il viso della bambina;
 *  · le altre quattro vanno nella fascia delle foto, che è quadrata: il quadrato sta dentro il 4:5 del provino, messo
 *    dove non taglia visi e mani. Gli zuccherini scendono 76 px sotto il provino, perché le dita nella ciotola restino.
 */
const FOTOGRAMMI = {
  'reel-vangogh-cavalletto-viola-1.jpg': ['kidville-infanzia-pittura-cavalletto', [0, 192, 1080, 1350]],
  'reel-vangogh-dall-alto.jpg': ['kidville-laboratorio-notte-stellata', [0, 452, 1080, 1080]],
  'reel-italia-risate-al-muro.jpg': ['kidville-laboratorio-colori-insieme', [0, 787, 2160, 2160]],
  'reel-biscotti-zuccherini.jpg': ['kidville-laboratorio-biscotti-zuccherini', [0, 1000, 2160, 2160]],
  'reel-biscotti-mani-nella-ciotola.jpg': ['kidville-laboratorio-biscotti-impasto', [0, 1230, 2160, 2160]],
}

/**
 * Ritagli fatti QUI e non col CSS, così il telefono non scarica pixel che poi non mostra.
 *  · `zona` [sinistra, alto, larghezza, altezza] in pixel della foto ritoccata: tiene fuori pupazzi e disegni Disney
 *    (10/12/2026, sera). Le foto escono più strette di 1200 px: i file grandi restano della larghezza del ritaglio.
 *      G11 sala gioco di Giugliano: fuori Paperino sul muro in alto e i pupazzi sul bordo della vasca delle palline.
 *      S07 la stessa sala da un altro lato: stesso motivo; resta il lato con gli armadietti e il tappeto.
 *      G06 stanza della nanna: fuori i pupazzi sui materassini (c'è Ih-Oh); restano stelle, tenda, Sindaco e culla.
 *      C08 sala del nido di Cesa: fuori lo scaffale col Topolino di peluche, a destra.
 * La foto di gruppo del personale e l'aula rossa di Cesa non sono più nella pagina (struttura del 10/12/2026, sera).
 */
const RITAGLI = {
  G11: { zona: [0, 280, 940, 782] },
  S07: { zona: [0, 440, 740, 1160] },
  G06: { zona: [436, 0, 1164, 727] },
  C08: { zona: [0, 100, 1230, 984] },
}

/** La zona [sinistra, alto, larghezza, altezza] della foto, in pixel. */
async function zona(sorgente, [left, top, width, height]) {
  return sharp(sorgente).rotate().extract({ left, top, width, height }).toBuffer()
}

/** Ritaglio a `rapporto` (larghezza/altezza), spostato verso il basso di `dallAlto` dello spazio che avanza. */
async function ritaglia(sorgente, rapporto, dallAlto) {
  const { width, height } = await sharp(sorgente).metadata()
  const alto = Math.round(width / rapporto)
  const top = Math.round((height - alto) * dallAlto)
  return sharp(sorgente).extract({ left: 0, top, width, height: alto }).toBuffer()
}

/** Le quattro larghezze; se la foto è più stretta di 1200 px, i file grandi restano della sua larghezza. */
async function tre(sorgente, nome) {
  for (const w of LARGHEZZE) {
    const immagine = sharp(sorgente).rotate().resize({ width: w, withoutEnlargement: true })
    await immagine.webp({ quality: w > 1000 ? 56 : w > 600 ? 62 : 68, effort: 6 }).toFile(join(USCITA, `${nome}-${w}.webp`))
  }
}

mkdirSync(USCITA, { recursive: true })
const fileRitoccate = readdirSync(ritoccate).filter((f) => f.endsWith('.jpg'))
for (const [codice, nome] of Object.entries(RITOCCATE)) {
  const file = fileRitoccate.find((f) => f.includes(`_${codice}-`))
  if (!file) throw new Error(`Manca la foto ritoccata ${codice} in ${ritoccate}`)
  const sorgente = join(ritoccate, file)
  await tre(RITAGLI[codice] ? await zona(sorgente, RITAGLI[codice].zona) : sorgente, nome)
}
for (const [file, [nome, z]] of Object.entries(FOTOGRAMMI)) await tre(await zona(join(fotogrammi, file), z), nome)

// L'anteprima per WhatsApp resta la festa del gelato, anche se la foto non è più nella pagina.
const festa = join(ritoccate, fileRitoccate.find((f) => f.includes('_L03-')))
await sharp(await ritaglia(festa, 1200 / 630, 0.35)).resize(1200, 630).jpeg({ quality: 80, mozjpeg: true })
  .toFile(join(USCITA, 'anteprima.jpg'))
// L'icona della scheda del browser: 32 px bastano, quella dell'app pesa 14 KB.
await sharp(join(process.cwd(), 'public', 'icon-192.png')).resize(32, 32).png({ compressionLevel: 9, palette: true })
  .toFile(join(process.cwd(), 'public', 'visita', 'icona-32.png'))

const pesi = readdirSync(USCITA).map((f) => statSync(join(USCITA, f)).size)
console.log(`${pesi.length} file in public/visita/foto, ${Math.round(pesi.reduce((a, b) => a + b, 0) / 1024)} KB in tutto`)
