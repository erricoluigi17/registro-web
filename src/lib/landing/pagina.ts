/**
 * PAGINA DELLE VISITE · IL RENDERING. Funzione pura: contenuti → stringa HTML, con escape su ogni testo.
 *
 * Niente React e niente layout radice: il layout dell'app manda al telefono il catalogo delle lingue e i provider
 * dell'app (Capacitor, service worker), cioè il peso che su `lavora-con-noi` faceva perdere metà dei clic da Android.
 * Le due route (`src/app/visita/route.ts`, `src/app/visita/grazie/route.ts`) servono queste stringhe così come sono.
 *
 * Le tredici fasce sono quelle approvate dal titolare il 10/12/2026, nell'ordine della landing dell'anno scorso.
 */
import {
  COMUNE_SEDE, DOMANDA_COOKIE, ETA, FRASE_CONSENSO, NOME_ETA, SEDI_DEL_MENU, SEDI_SLUG,
  type ContenutiVisita, type DuePesi, type Foto, type Momento, type Sede,
} from './contenuti'
import { SCRIPT_GRAZIE, SCRIPT_TESTA, SCRIPT_VISITA, scriptConsenso } from './script'
import { CSS_GRAZIE, CSS_VISITA } from './stile'

/** Le intestazioni delle due pagine: HTML, e mai nei risultati dei motori di ricerca (si arriva dagli annunci). */
export const INTESTAZIONI_PAGINA: Readonly<Record<string, string>> = {
  'content-type': 'text/html; charset=utf-8',
  'x-robots-tag': 'noindex',
}

const ENTITA: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITA[c])
}
const e = escapeHtml

const LARGHEZZE = [480, 640, 828, 1200] as const
const srcFoto = (f: Foto, w: number) => `/visita/foto/${f.file}-${w}.webp`
const srcsetFoto = (f: Foto) => LARGHEZZE.map((w) => `${srcFoto(f, w)} ${w}w`).join(', ')
// Quanto è larga la foto sullo schermo, per scegliere il file giusto. Le prime condizioni sono per tablet e computer
// (stile.ts, `@media (min-width:700px)` e `(min-width:900px)`); sotto i 640 px vale l'ultima, come prima.
const MISURE_LARGA = '(min-width: 900px) 480px, (min-width: 640px) 560px, calc(100vw - 40px)'
const MISURE_STRISCIA = '(min-width: 900px) 360px, (min-width: 700px) 230px, (min-width: 640px) 320px, 78vw'
const MISURE_MOMENTO = '(min-width: 900px) 360px, (min-width: 700px) 350px, (min-width: 640px) 300px, 75vw'
const MISURE_MINIATURA = '(min-width: 900px) 360px, (min-width: 700px) 230px, 96px'

function img(f: Foto, misure: string, classe = ''): string {
  return `<img${classe ? ` class="${classe}"` : ''} src="${e(srcFoto(f, 828))}" srcset="${e(srcsetFoto(f))}" sizes="${misure}" ` +
    `width="${f.larghezza}" height="${f.altezza}" alt="${e(f.alt)}" loading="lazy" decoding="async">`
}

/** Il Sindaco 3D del marchio. In apertura è l'immagine principale; nelle fasce d'invito è decorazione. */
function sindaco(prima: boolean): string {
  const alt = prima ? 'Il Sindaco di Kidville che saluta' : ''
  const carica = prima ? ' fetchpriority="high"' : ' loading="lazy"'
  return `<img class="sindaco" src="/visita/sindaco.webp" width="360" height="540" alt="${alt}"${carica} decoding="async">`
}

export const logo = (prima: boolean) =>
  `<img class="logo" src="/visita/logo-giallo.webp" width="600" height="159" alt="Kidville"${prima ? '' : ' loading="lazy"'} decoding="async">`

/** La stella del bollino: 24 punte corte, come quella della landing dell'anno scorso. */
const STELLA = (() => {
  const punte = 24
  const p: string[] = []
  for (let i = 0; i < punte * 2; i++) {
    const a = (Math.PI * i) / punte - Math.PI / 2
    const r = i % 2 ? 86 : 99
    p.push(`${(100 + r * Math.cos(a)).toFixed(1)},${(100 + r * Math.sin(a)).toFixed(1)}`)
  }
  return `M${p.join('L')}Z`
})()

/** Il bollino «Iscrizioni 2027/28 ora aperte», ridisegnato in SVG (pesa meno di un'immagine e resta nitido). */
function bollino(c: ContenutiVisita): string {
  const b = c.apertura.bollino
  return `<svg class="bollino" viewBox="0 0 200 200" role="img" aria-label="${e(`${b.sopra} ${b.anno} ${b.sotto}`)}">` +
    `<defs><linearGradient id="kv-oro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FDC400"/>` +
    `<stop offset="1" stop-color="#F39200"/></linearGradient></defs><path d="${STELLA}" fill="url(#kv-oro)"/>` +
    `<g transform="rotate(-14 100 100)" fill="#006A5F" text-anchor="middle" font-family="KvBarlow,'Arial Narrow',sans-serif">` +
    `<text x="100" y="80" font-size="25" font-weight="800">${e(b.sopra.toUpperCase())}</text>` +
    `<text x="100" y="118" font-size="42" font-weight="800">${e(b.anno)}</text>` +
    `<rect x="50" y="128" width="100" height="3"/>` +
    `<text x="100" y="156" font-size="25" font-weight="400">${e(b.sotto.toUpperCase())}</text></g></svg>`
}

const TESTO_WHATSAPP = 'Buongiorno, vorrei prenotare una visita a Kidville.'
const linkWhatsapp = (c: ContenutiVisita) => `https://wa.me/${c.whatsapp.numero}?text=${encodeURIComponent(TESTO_WHATSAPP)}`

/** Lo spazio prima dell'ultima parola diventa indivisibile: se il testo va a capo, l'ultima parola non resta sola. */
const senzaVedova = (s: string) => s.replace(/ (\S+)$/, '\u00a0$1')

/** In un elenco «a · b · c» si va a capo solo fra una voce e l'altra, mai dentro una voce. */
const aCapoSoloFraLeVoci = (s: string) => s.split(' · ').map((x) => x.replace(/ /g, '\u00a0')).join(' · ')

/** Titolo «metà leggero e metà nero», come sulle fasce d'invito del sito. */
const duePesi = (t: DuePesi) => `<span>${e(t.leggero)}</span> <strong>${e(t.forte)}</strong>`
/** Le parti fra `**` diventano nere. */
const grassetti = (s: string) => s.split('**').map((x, i) => (i % 2 ? `<strong>${e(x)}</strong>` : e(x))).join('')

export function testa(c: ContenutiVisita, titolo: string, css: string): string {
  const descrizione = 'Nido, infanzia e primaria a Giugliano, Cesa e Aversa. Prenotate la visita: vi scriviamo su WhatsApp.'
  const font = (f: string) => `<link rel="preload" href="/visita/${f}.woff2" as="font" type="font/woff2" crossorigin>`
  return `<!doctype html><html lang="it"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">` +
    `<title>${e(titolo)}</title><meta name="description" content="${e(descrizione)}"><meta name="robots" content="noindex">` +
    `<meta name="theme-color" content="#01544c"><link rel="icon" href="/visita/icona-32.png">` +
    `<meta property="og:type" content="website"><meta property="og:locale" content="it_IT">` +
    `<meta property="og:title" content="${e(`Kidville · ${c.apertura.titolo}`)}"><meta property="og:description" content="${e(descrizione)}">` +
    `<meta property="og:image" content="${e(`${c.origine}/visita/foto/anteprima.jpg`)}">` +
    font('barlow-condensed-800') + font('barlow-condensed-700') + font('maven-pro') +
    `<script>${SCRIPT_TESTA}</script><style>${css}</style></head>`
}

export function piede(c: ContenutiVisita, conFisso: boolean): string {
  // Sulla pagina delle visite il fondo lascia spazio al pulsante fisso; sulla pagina di grazie il pulsante non c'è.
  return `<footer class="piede${conFisso ? ' con-fisso' : ''}" data-blocco="piede"><div class="dentro">` +
    `<p>${e(c.piede.ragioneSociale)} · <span class="unito">P.IVA ${e(c.piede.partitaIva)}</span></p>` +
    `<p><a href="/visita/privacy">Privacy</a> · <button type="button" id="rivedi-cookie">Cookie</button></p></div></footer>`
}

/** Il riquadro dei cookie, uguale sulle tre pagine. Il link porta all'informativa della pagina, non a quella dell'app. */
export function bannerCookie(): string {
  return `<div id="biscotti" class="biscotti" role="region" aria-label="Cookie"><p>Cookie di Meta e Google, solo per sapere ` +
    `se gli annunci funzionano. <a href="/visita/privacy">Privacy</a></p>` +
    `<div><button type="button" class="no">No</button><button type="button" class="si">Accetto</button></div></div>`
}

/** 1 · Apertura: il pulsante sta nella prima schermata del telefono; il video parte solo se lo si tocca. */
function apertura(c: ContenutiVisita): string {
  const a = c.apertura
  // Due metà: sul telefono una sotto l'altra, su computer affiancate come nella landing del sito (marchio a sinistra,
  // titolo e video a destra).
  return `<section class="apertura" id="apertura" data-blocco="apertura"><div class="dentro"><div class="lato-marchio">` +
    `<p class="benvenuti">${e(a.benvenuti)}</p>${logo(true)}<p class="servizi">${e(a.servizi)}</p>` +
    `<div class="scena">${sindaco(true)}${bollino(c)}</div>` +
    `<p class="luoghi">${e(a.sedi)}</p></div><div class="lato-titolo"><h1>${e(a.titolo)}</h1>` +
    `<p class="sotto">${e(aCapoSoloFraLeVoci(a.sottotitolo))}</p>` +
    `<a class="bottone giallo" id="bottone-apertura" href="#modulo">${e(a.pulsante)}</a>` +
    `<a class="video" href="${e(a.video.src)}" data-video data-copertina="${e(a.video.copertina)}" aria-label="Guardate il video di Kidville">` +
    `<img src="${e(a.video.copertina)}" width="${a.video.larghezza}" height="${a.video.altezza}" alt="" decoding="async">` +
    `<span class="play" aria-hidden="true"></span></a></div></div></section>`
}

/** 2 · Perché scegliere Kidville: una foto coi bambini e sei punti, ognuno col suo tondo giallo. */
function perche(c: ContenutiVisita): string {
  const p = c.perche
  const punti = p.punti.map((x) =>
    `<li><span class="tondo"><img src="/visita/icone/${e(x.icona)}.webp" width="128" height="128" alt="" loading="lazy" decoding="async"></span>` +
    `<div><h3>${e(x.titolo)}</h3><p>${e(x.testo)}</p></div></li>`).join('')
  return `<section class="perche verde" id="perche" data-blocco="perche"><div class="dentro">${img(p.foto, MISURE_LARGA)}` +
    `<div class="perche-testo"><h2>${e(p.titolo)}</h2><ul class="punti">${punti}</ul></div></div></section>`
}

/** 3 e 7 · Le fasce d'invito col Sindaco, gialla e verde, come nel sito. */
function invito(c: ContenutiVisita, n: 1 | 2): string {
  const colore = n === 1 ? 'giallo-f' : 'verde'
  return `<section class="invito ${colore}" id="invito-${n}" data-blocco="invito-${n}"><div class="dentro">${sindaco(false)}` +
    `<h2 class="grande">${duePesi(c.inviti[n - 1])}</h2><p>${e(c.rigaVisite)}</p>` +
    `<a class="bottone" href="#modulo">${e(c.apertura.pulsante)}</a></div></section>`
}

/** 4 · Le nostre sedi: tutte e tre in una schermata. */
function sedi(c: ContenutiVisita): string {
  const riga = (s: Sede) => `<li data-sede-scheda="${s.slug}">${img(s.foto, MISURE_MINIATURA, 'miniatura')}<div>` +
    `<h3><strong>Kidville</strong> ${e(s.comune)}</h3><p class="gradi">${e(s.gradi.map((x) => NOME_ETA[x]).join(' - '))}</p>` +
    `<address>${e(s.indirizzo)}</address></div></li>`
  return `<section class="sedi verde" id="sedi" data-blocco="sedi"><div class="dentro"><h2 class="grande">${e(c.sedi.titolo)}</h2>` +
    `<p class="sottotitolo">${e(senzaVedova(c.sedi.sottotitolo))}</p><ul class="elenco-sedi">${c.sedi.elenco.map(riga).join('')}</ul></div></section>`
}

/** 5 · Le foto con i bambini, da scorrere col dito. */
function bambini(c: ContenutiVisita): string {
  const foto = c.fotoBambini.map((b) => `<figure>${img(b.foto, MISURE_STRISCIA)}<figcaption>${e(b.riga)}</figcaption></figure>`).join('')
  return `<section class="bambini crema" id="bambini" data-blocco="bambini" aria-label="I bambini a Kidville">` +
    `<div class="scorre">${foto}</div></section>`
}

function figura(f: Foto, chiave: string): string {
  const didascalia = f.didascalia ? `<figcaption>${e(f.didascalia)}</figcaption>` : ''
  return `<figure data-foto="${chiave}">${img(f, MISURE_MOMENTO)}${didascalia}</figure>`
}

/**
 * Un momento della giornata. Con `perSede` porta anche le foto delle sedi: il CSS mostra quella della sede del link
 * (`html[data-sede]`) e nasconde quella di base. Le foto nascoste non si scaricano (`loading="lazy"` dentro un
 * elemento non visibile), quindi il peso della pagina non cambia.
 */
function momento(m: Momento): string {
  const alternative = SEDI_SLUG.filter((s) => m.perSede?.[s])
  const attributo = alternative.length ? ` data-alt="${alternative.join(' ')}"` : ''
  return `<article class="momento"${attributo}>${figura(m.foto, 'base')}` +
    alternative.map((s) => figura(m.perSede![s]!, s)).join('') +
    `<h4>${e(m.titolo)}</h4><p>${e(m.testo)}</p></article>`
}

/** 6 · Il nostro metodo e la giornata di vostro figlio, con le tre linguette (vanno anche senza JavaScript). */
function metodo(c: ContenutiVisita): string {
  const m = c.metodo
  const linguette = ETA.map((x, i) =>
    `<input type="radio" name="giornata" id="g-${x}" value="${x}"${i === 0 ? ' checked' : ''}>` +
    `<label for="g-${x}">${e(NOME_ETA[x])}</label>`).join('')
  const pannelli = ETA.map((x) =>
    `<div class="pannello" data-giornata="${x}"><div class="scorre">${c.giornate[x].map(momento).join('')}</div></div>`).join('')
  return `<section class="metodo giallo-f" id="metodo" data-blocco="metodo"><div class="dentro"><h2>${e(m.titolo)}</h2>` +
    `<p class="testo">${e(m.testo)}</p><h3 class="giornata-titolo" id="giornata">${e(m.giornata)}</h3>` +
    `<div class="linguette" role="group" aria-labelledby="giornata">${linguette}<div class="pannelli">${pannelli}</div></div></div></section>`
}

/** 8 · Laboratori: tutti e sette a vista, su due colonne. */
function laboratori(c: ContenutiVisita): string {
  const l = c.laboratori
  const voci = l.elenco.map((x) =>
    `<li><img src="/visita/icone/${e(x.icona)}.webp" width="128" height="128" alt="" loading="lazy" decoding="async">` +
    `<h3>${e(x.nome)}</h3><p>${e(x.riga)}</p></li>`).join('')
  return `<section class="laboratori crema" id="laboratori" data-blocco="laboratori"><div class="dentro">` +
    `<h2 class="grande">${e(l.titolo)}</h2><p class="sottotitolo">${e(senzaVedova(l.sottotitolo))}</p><ul class="lab">${voci}</ul></div></section>`
}

/** 9 · Cosa dicono i genitori: il voto su Google e le recensioni parola per parola, testo sul verde. */
function genitori(c: ContenutiVisita): string {
  const g = c.genitori
  const voti = g.google.map((x) =>
    `<li><span class="voto"><span aria-hidden="true">★</span> ${e(x.voto)}</span><strong>Kidville ${e(COMUNE_SEDE[x.sede])}</strong>` +
    `<span>${x.recensioni} recensioni su Google</span></li>`).join('')
  const testi = g.recensioni.map((r) =>
    `<figure class="recensione" data-recensione="${r.sede}"><blockquote><p>${e(r.testo)}</p></blockquote>` +
    `<figcaption><strong>${e(r.nome)} · Kidville ${e(COMUNE_SEDE[r.sede])}</strong> <span>recensione su Google</span></figcaption></figure>`).join('')
  return `<section class="genitori verde" id="genitori" data-blocco="genitori"><div class="dentro"><h2>${e(g.titolo)}</h2>` +
    `<ul class="google">${voti}</ul><div class="recensioni">${testi}</div></div></section>`
}

/** 10 · I dubbi più frequenti: si aprono al tocco. */
function dubbi(c: ContenutiVisita): string {
  const voci = c.dubbi.elenco.map((d) => {
    const reel = d.reel
      ? `<video controls playsinline preload="none" poster="${e(d.reel.poster)}" src="${e(d.reel.src)}"></video>`
      : ''
    return `<details><summary>${e(d.domanda)}</summary><p>${e(d.risposta)}</p>${reel}</details>`
  }).join('')
  return `<section class="dubbi crema" id="dubbi" data-blocco="dubbi"><div class="dentro"><h2>${e(c.dubbi.titolo)}</h2>` +
    `<div class="domande">${voci}</div></div></section>`
}

/** 12 · Come funziona la visita: tre passi coi numeri grandi. */
function come(c: ContenutiVisita): string {
  const passi = c.come.passi.map((p, i) => `<li><span class="numero" aria-hidden="true">${i + 1}</span><p>${e(p)}</p></li>`).join('')
  return `<section class="come giallo-f" id="come-funziona" data-blocco="come-funziona"><div class="dentro">` +
    `<h2 class="grande">${duePesi(c.come)}</h2><ol class="passi">${passi}</ol></div></section>`
}

/** Nel testo della casella, «l'Informativa sulla Privacy» porta alla pagina della privacy; il testo resta identico. */
function testoConsenso(): string {
  const chiave = "l'Informativa sulla Privacy"
  const [prima, dopo] = FRASE_CONSENSO.split(chiave)
  return `${e(prima)}<a href="/visita/privacy">${e(chiave)}</a>${e(dopo ?? '')}`
}

/** Un campo del modulo. Su tablet e computer nome, cognome, telefono ed email stanno a due a due (`mezzo`). */
function campo(nome: string, etichetta: string, tipo: string, completa: string, max: number, obbligatorio: boolean): string {
  return `<div class="campo mezzo"><label class="nascosta" for="m-${nome}">${e(etichetta)}</label>` +
    `<input id="m-${nome}" name="${nome}" type="${tipo}" autocomplete="${completa}" maxlength="${max}" placeholder="${e(etichetta)}"` +
    `${obbligatorio ? ' required' : ''}></div>`
}

/**
 * La domanda sui cookie nel modulo: due pulsanti di pari peso, obbligatoria (anche senza JavaScript, coi `required`),
 * nessuna risposta già scelta. Lo script la allinea al riquadro: è una scelta sola.
 */
function sceltaCookie(): string {
  return `<fieldset class="scelta-cookie"><legend>${e(DOMANDA_COOKIE)} <a href="/visita/privacy">Informativa</a></legend>` +
    `<label><input type="radio" name="cookie" value="si" required><span>Accetto</span></label>` +
    `<label><input type="radio" name="cookie" value="no" required><span>No, grazie</span></label></fieldset>`
}

/** 13 · Il modulo, come quello dell'anno scorso. La sede si sceglie dal menu (lo script la prende dal link). */
function modulo(c: ContenutiVisita): string {
  const m = c.modulo
  const opzioni = SEDI_DEL_MENU.map((s) => `<option value="${s}">Sede di ${e(COMUNE_SEDE[s])}</option>`).join('')
  return `<section class="modulo crema" id="modulo" data-blocco="modulo"><div class="dentro"><h2 class="grande">${e(m.titolo)}</h2>` +
    `<p class="sottotitolo">${e(m.sottotitolo)}</p><form class="kv" method="post" action="/api/public/visita">` +
    `<p class="avviso" id="modulo-errore" role="alert">Controllate i dati: servono il nome, un numero di telefono e ` +
    `un’email giusti, la sede, la risposta sui cookie e la spunta sulla privacy.</p>` +
    campo('nome', 'Nome', 'text', 'given-name', 60, true) +
    campo('cognome', 'Cognome', 'text', 'family-name', 60, false) +
    `<div class="campo mezzo"><label class="nascosta" for="m-telefono">Telefono</label>` +
    `<input id="m-telefono" name="telefono" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" placeholder="Telefono" required>` +
    `<p class="errore-numero" aria-live="polite">Controllate il numero: sembra incompleto.</p></div>` +
    campo('email', 'Email', 'email', 'email', 120, true) +
    `<div class="campo tendina"><label class="nascosta" for="m-sede">Per quale sede?</label>` +
    `<select id="m-sede" name="sede" required><option value="" disabled selected>Per quale sede?</option>${opzioni}</select></div>` +
    `<div class="campo"><label class="nascosta" for="m-messaggio">Messaggio</label>` +
    `<textarea id="m-messaggio" name="messaggio" rows="4" maxlength="1000" placeholder="Messaggio"></textarea></div>` +
    `<label class="consenso"><input type="checkbox" name="privacy" value="si" required><span>${testoConsenso()}</span></label>` +
    sceltaCookie() +
    `<div class="esca" aria-hidden="true"><label for="m-sito">Lasciate vuoto questo campo</label>` +
    `<input id="m-sito" name="sito_web" type="text" tabindex="-1" autocomplete="off"></div>` +
    `<input type="hidden" name="per" value=""><input type="hidden" name="v" value="${e(c.versione)}">` +
    `<button type="submit" class="invia" data-testo="${e(m.pulsante)}">${e(m.pulsante)}</button></form></div></section>`
}

/** La pagina `/visita`: le tredici fasce e il pulsante fisso. */
export function paginaVisita(c: ContenutiVisita): string {
  return testa(c, 'Kidville · Prenotate la visita', CSS_VISITA) + '<body><main>' +
    apertura(c) + perche(c) + invito(c, 1) + sedi(c) + bambini(c) + metodo(c) + invito(c, 2) + laboratori(c) +
    genitori(c) + dubbi(c) +
    `<section class="posti verde" id="posti" data-blocco="posti"><div class="dentro"><p>${grassetti(c.posti)}</p></div></section>` +
    come(c) + modulo(c) + '</main>' + piede(c, true) + bannerCookie() +
    `<a id="pulsante-fisso" class="fisso bottone giallo" href="#modulo">${e(c.apertura.pulsante)}</a>` +
    `<script>${scriptConsenso(c.pixelId, c.googleId)}</script><script>${SCRIPT_VISITA}</script></body></html>`
}

/** La pagina `/visita/grazie`. Riceve dal link solo sede, età e un identificativo casuale: mai nome o numero. */
export function paginaGrazie(c: ContenutiVisita): string {
  const wa = `<a class="bottone giallo" data-whatsapp href="${e(linkWhatsapp(c))}">Apri WhatsApp</a>`
  const reel = c.reelGrazie
    ? `<p>Intanto, Kidville in trenta secondi:</p><video controls playsinline preload="none" poster="${e(c.reelGrazie.poster)}" ` +
      `src="${e(c.reelGrazie.src)}"></video>`
    : ''
  return testa(c, 'Kidville · Richiesta ricevuta', CSS_GRAZIE) + '<body>' +
    `<main class="grazie"><div class="dentro">${logo(true)}` +
    `<div id="non-riuscito" role="alert"><h1>L’invio non è riuscito</h1><p>Non è colpa vostra. Scriveteci su ` +
    `WhatsApp, o chiamateci al <a href="tel:+${e(c.whatsapp.numero)}">${e(c.whatsapp.leggibile)}</a>: vi rispondiamo noi.</p>` +
    `${wa}<p><a href="/visita">Torna alla pagina</a></p></div>` +
    `<div class="riuscito">${sindaco(true)}<h1>Fatto.</h1>` +
    `<p>Vi scriviamo su WhatsApp per scegliere giorno e ora della visita.</p>` +
    `<h2>Preferite scriverci voi adesso?</h2>${wa}${reel}</div></div></main>` +
    piede(c, false) + bannerCookie() +
    `<script>${scriptConsenso(c.pixelId, c.googleId)}</script><script>${SCRIPT_GRAZIE}</script></body></html>`
}
