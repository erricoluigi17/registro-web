/**
 * PAGINA DELLE VISITE · IL RENDERING. Funzione pura: contenuti → stringa HTML, con escape su ogni testo.
 *
 * Niente React e niente layout radice: il layout dell'app manda al telefono il catalogo delle lingue e i provider
 * dell'app (Capacitor, service worker), cioè il peso che su `lavora-con-noi` faceva perdere metà dei clic da Android.
 * Le due route (`src/app/visita/route.ts`, `src/app/visita/grazie/route.ts`) servono queste stringhe così come sono.
 */
import {
  ANNI_ETA, COMUNE_SEDE, ETA, FRASE_CONSENSO, NOME_ETA, SEDI_SLUG,
  type ContenutiVisita, type Eta, type Foto, type Momento, type SchedaSede, type SedeSlug,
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
const MISURE_PRIMA = '(min-width: 700px) 648px, 100vw'
const MISURE_CARTA = '(min-width: 700px) 320px, 78vw'

function img(f: Foto, misure: string, prima = false): string {
  const carica = prima ? ' fetchpriority="high"' : ' loading="lazy"'
  return `<img src="${e(srcFoto(f, 828))}" srcset="${e(srcsetFoto(f))}" sizes="${misure}" width="${f.larghezza}" ` +
    `height="${f.altezza}" alt="${e(f.alt)}"${carica} decoding="async">`
}

const TESTO_WHATSAPP = 'Buongiorno, vorrei prenotare una visita a Kidville.'
const linkWhatsapp = (c: ContenutiVisita) => `https://wa.me/${c.whatsapp.numero}?text=${encodeURIComponent(TESTO_WHATSAPP)}`
const preposizione = (s: SedeSlug) => (s === 'aversa' ? 'ad' : 'a')

function testa(c: ContenutiVisita, titolo: string, css: string, precarica: string): string {
  const descrizione = 'Nido, infanzia e primaria a Giugliano, Aversa e Cesa. Prenotate la visita: vi scriviamo su WhatsApp.'
  return `<!doctype html><html lang="it"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">` +
    `<title>${e(titolo)}</title><meta name="description" content="${e(descrizione)}"><meta name="robots" content="noindex">` +
    `<meta name="theme-color" content="#006A5F"><link rel="icon" href="/visita/icona-32.png">` +
    `<meta property="og:type" content="website"><meta property="og:locale" content="it_IT">` +
    `<meta property="og:title" content="${e(`Kidville · ${c.payoff}`)}"><meta property="og:description" content="${e(descrizione)}">` +
    `<meta property="og:image" content="${e(`${c.origine}/visita/foto/anteprima.jpg`)}">` +
    `<link rel="preload" href="/visita/barlow-700.woff2" as="font" type="font/woff2" crossorigin>${precarica}` +
    `<script>${SCRIPT_TESTA}</script><style>${css}</style></head>`
}

function testata(c: ContenutiVisita, blocco: boolean): string {
  return `<header class="testata"${blocco ? ' data-blocco="testata"' : ''}><div class="dentro">` +
    `<span class="logo" role="img" aria-label="Kidville"></span><p>${e(senzaVedova(c.payoff))}</p></div></header>`
}

/** Lo spazio prima dell'ultima parola diventa indivisibile: se il testo va a capo, l'ultima parola non resta sola. */
const senzaVedova = (s: string) => s.replace(/ (\S+)$/, '\u00a0$1')

function piede(c: ContenutiVisita, blocco: boolean): string {
  // Sulla pagina delle visite il fondo lascia spazio al pulsante fisso; sulla pagina di grazie il pulsante non c'è.
  return `<footer class="piede${blocco ? ' con-fisso' : ''}"${blocco ? ' data-blocco="piede"' : ''}><div class="dentro">` +
    `<p>${e(c.piede.ragioneSociale)} · <span class="unito">P.IVA ${e(c.piede.partitaIva)}</span></p>` +
    `<p><a href="/privacy">Privacy</a> · <button type="button" id="rivedi-cookie">Cookie</button></p></div></footer>`
}

function bannerCookie(): string {
  return `<div id="biscotti" class="biscotti" role="region" aria-label="Cookie"><p>Cookie di Meta solo per sapere se gli ` +
    `annunci funzionano. <a href="/privacy">Privacy</a></p>` +
    `<div><button type="button" class="no">No</button><button type="button" class="si">Accetto</button></div></div>`
}

function modulo(c: ContenutiVisita, p: 'a' | 'b', conAvviso: boolean): string {
  const avviso = conAvviso
    ? `<p class="avviso" id="modulo-errore" role="alert">Controllate i dati: servono la sede, l’età, il vostro nome ` +
      `e un numero di cellulare giusto.</p>`
    : ''
  const sedi = SEDI_SLUG.map((s) =>
    `<label class="scelta"><input type="radio" name="sede" value="${s}" id="${p}-sede-${s}" required>` +
    `<span>${e(COMUNE_SEDE[s])}</span></label>`).join('')
  const eta = ETA.map((x) =>
    `<label class="scelta"><input type="radio" name="per" value="${x}" id="${p}-per-${x}" required>` +
    `<span>${e(NOME_ETA[x])}<small>${e(ANNI_ETA[x])}</small></span></label>`).join('')
  return `<form class="kv" method="post" action="/api/public/visita">${avviso}` +
    `<fieldset class="scegli-sede"><legend>Quale sede?</legend><div class="scelte">${sedi}</div></fieldset>` +
    `<p class="solo-prova etichetta">Sede di prova</p>` +
    `<fieldset class="passo-2"><legend>Per quale età?</legend><div class="scelte">${eta}</div>` +
    `<p class="nota-aversa">Ad Aversa ci sono il nido e l’infanzia.</p></fieldset>` +
    `<div class="passo-3"><div class="campo"><label class="etichetta" for="${p}-nome">Il vostro nome</label>` +
    `<input id="${p}-nome" name="nome" type="text" autocomplete="given-name" maxlength="60" required></div>` +
    `<div class="campo"><label class="etichetta" for="${p}-cellulare">Il vostro cellulare</label>` +
    `<input id="${p}-cellulare" name="cellulare" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" required>` +
    `<p class="aiuto">Vi scriviamo qui su WhatsApp per scegliere giorno e ora.</p>` +
    `<p class="errore-numero" aria-live="polite">Controllate il numero: sembra incompleto.</p></div>` +
    `<p class="consenso">${e(FRASE_CONSENSO)} <a href="/privacy">Informativa privacy</a>.</p>` +
    `<div class="esca" aria-hidden="true"><label for="${p}-sito">Lasciate vuoto questo campo</label>` +
    `<input id="${p}-sito" name="sito_web" type="text" tabindex="-1" autocomplete="off"></div>` +
    `<input type="hidden" name="v" value="${e(c.versione)}">` +
    `<button type="submit" class="bottone" data-testo="Prenotate la visita">Prenotate la visita</button></div></form>`
}

function figura(f: Foto, chiave: 'base' | SedeSlug): string {
  const didascalia = f.didascalia ? `<figcaption>${e(f.didascalia)}</figcaption>` : ''
  return `<figure data-foto="${chiave}">${img(f, MISURE_CARTA)}${didascalia}</figure>`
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
    `<h3>${e(m.titolo)}</h3><p>${e(m.testo)}</p></article>`
}

function giornata(c: ContenutiVisita): string {
  const linguette = ETA.map((x, i) =>
    `<input type="radio" name="giornata" id="g-${x}" value="${x}"${i === 0 ? ' checked' : ''}>` +
    `<label for="g-${x}">${e(NOME_ETA[x])}</label>`).join('')
  const pannelli = ETA.map((x) =>
    `<div class="pannello" data-giornata="${x}"><div class="scorre">${c.giornate[x].map(momento).join('')}</div></div>`).join('')
  return `<section class="giornata" id="giornata" data-blocco="giornata"><div class="dentro"><h2>La giornata di vostro figlio</h2>` +
    `<div class="linguette">${linguette}<div class="pannelli">${pannelli}</div></div></div></section>`
}

const nomeSede = (c: ContenutiVisita, s: SedeSlug) => c.sedi.find((x) => x.slug === s)?.nome ?? `Kidville ${COMUNE_SEDE[s]}`

function recensioni(c: ContenutiVisita): string {
  const carte = c.recensioni.map((r) =>
    `<figure class="carta" data-recensione="${r.sede}"><span class="stelle" aria-label="${r.stelle} stelle su 5">` +
    `${'★'.repeat(r.stelle)}</span><blockquote>${e(r.testo)}</blockquote>` +
    `<figcaption class="firma">Recensione su Google · ${e(nomeSede(c, r.sede))}</figcaption></figure>`).join('')
  return `<section class="genitori" id="genitori" data-blocco="genitori"><div class="dentro"><h2>Cosa dicono i genitori</h2>` +
    `<div class="scorre">${carte}</div></div></section>`
}

function dubbi(c: ContenutiVisita): string {
  const voci = c.dubbi.map((d) => {
    const reel = d.reel
      ? `<video controls playsinline preload="none" poster="${e(d.reel.poster)}" src="${e(d.reel.src)}"></video>`
      : ''
    return `<details><summary>«${e(d.domanda)}»</summary><p>${e(d.risposta)}</p>${reel}</details>`
  }).join('')
  return `<section class="dubbi" id="dubbi" data-blocco="dubbi"><div class="dentro"><h2>I dubbi più frequenti</h2>${voci}</div></section>`
}

function numeri(c: ContenutiVisita): string {
  const cifre = c.numeri.map((n) =>
    `<div><span class="cifra${n.cifra.length > 5 ? ' parola' : ''}">${e(n.cifra)}</span><p>${e(n.testo)}</p></div>`).join('')
  return `<section class="numeri" id="numeri" data-blocco="numeri"><div class="dentro"><h2>Kidville in numeri</h2>` +
    `<div class="cifre">${cifre}</div><figure>${img(c.fotoPersonale, '(min-width: 700px) 648px, 100vw')}` +
    `<figcaption>Il personale di Kidville, tutto insieme.</figcaption></figure></div></section>`
}

function scheda(s: SchedaSede): string {
  const foto = s.foto.map((f) => img(f, '(min-width: 700px) 300px, 70vw')).join('')
  const google = s.google
    ? `<p class="google"><span class="stelle" aria-hidden="true">★</span> ${e(s.google.voto)} su Google · ` +
      `${s.google.recensioni} recensioni</p>`
    : ''
  return `<article class="carta sede" data-sede-scheda="${s.slug}"><h3>${e(s.nome)}</h3><div class="scorre">${foto}</div>` +
    `<address>${e(s.indirizzo)}</address><ul class="servizi">${s.servizi.map((x) => `<li>${e(NOME_ETA[x])}</li>`).join('')}</ul>` +
    `<ul class="elenco">${s.soloQui.map((x) => `<li>${e(x)}</li>`).join('')}</ul>${google}` +
    `<a class="bottone" href="?sede=${s.slug}#modulo" data-scegli-sede="${s.slug}">Prenotate la visita ` +
    `${preposizione(s.slug)} ${e(COMUNE_SEDE[s.slug])}</a></article>`
}

function postiLiberi(c: ContenutiVisita): string {
  if (!c.postiLiberi) return ''
  const righe: string[] = []
  for (const s of SEDI_SLUG) {
    const perEta = c.postiLiberi[s]
    if (!perEta) continue
    const voci = (Object.entries(perEta) as [Eta, number][]).map(([x, n]) => `${NOME_ETA[x].toLowerCase()} ${n}`)
    if (voci.length) righe.push(`${COMUNE_SEDE[s]}: ${voci.join(', ')}`)
  }
  return righe.length ? `<p class="carta" data-posti-liberi>Posti ancora liberi · ${e(righe.join(' · '))}</p>` : ''
}

/** La pagina `/visita`: i dodici blocchi del piano e il pulsante fisso. */
export function paginaVisita(c: ContenutiVisita): string {
  const precarica = `<link rel="preload" as="image" imagesrcset="${e(srcsetFoto(c.hero))}" imagesizes="${MISURE_PRIMA}" fetchpriority="high">`
  const titoli = (['generale', ...ETA] as const).map((k) => `<span data-titolo="${k}">${e(c.titoli[k])}</span>`).join('')
  return testa(c, 'Kidville · Prenotate la visita', CSS_VISITA, precarica) + '<body>' + testata(c, true) + '<main>' +
    `<section class="primo" id="primo-schermo" data-blocco="primo-schermo"><div class="dentro">` +
    `<div class="foto">${img(c.hero, MISURE_PRIMA, true)}</div><h1>${titoli}</h1>` +
    `<ul class="prove">${c.prove.map((x) => `<li>${e(x)}</li>`).join('')}</ul><p class="visite">${e(c.rigaVisite)}</p></div></section>` +
    `<section class="modulo" id="modulo" data-blocco="modulo"><div class="dentro">${modulo(c, 'a', true)}</div></section>` +
    giornata(c) +
    `<section class="cosa" id="cosa-trovate" data-blocco="cosa-trovate"><div class="dentro"><h2>Cosa trovate a Kidville</h2>` +
    `<ul class="elenco">${c.cosaTrovate.map((x) => `<li>${e(x)}</li>`).join('')}</ul></div></section>` +
    recensioni(c) + dubbi(c) + numeri(c) +
    `<section class="sedi" id="sedi" data-blocco="sedi"><div class="dentro"><h2>Le tre sedi</h2>` +
    `<div class="elenco-sedi">${c.sedi.map(scheda).join('')}</div></div></section>` +
    `<section class="come" id="come-funziona" data-blocco="come-funziona"><div class="dentro"><h2>Come funziona la visita</h2>` +
    `<ol class="passi">${c.passi.map((x) => `<li>${e(x)}</li>`).join('')}</ol>${postiLiberi(c)}</div></section>` +
    `<section class="modulo" id="modulo-fine" data-blocco="modulo-fine"><div class="dentro"><h2>Prenotate la visita</h2>` +
    `${modulo(c, 'b', false)}<p class="whatsapp">Preferite scriverci? <a data-whatsapp href="${e(linkWhatsapp(c))}">` +
    `Apri WhatsApp</a></p></div></section></main>` +
    piede(c, true) +
    `<a id="pulsante-fisso" class="fisso bottone" href="#modulo">Prenotate la visita</a>` + bannerCookie() +
    `<script>${scriptConsenso(c.pixelId)}</script><script>${SCRIPT_VISITA}</script></body></html>`
}

/** La pagina `/visita/grazie`. Riceve dal link solo sede, età e un identificativo casuale: mai nome o numero. */
export function paginaGrazie(c: ContenutiVisita): string {
  const wa = `<a class="bottone" data-whatsapp href="${e(linkWhatsapp(c))}">Apri WhatsApp</a>`
  const reel = c.reelGrazie
    ? `<p>Intanto, Kidville in trenta secondi:</p><video controls playsinline preload="none" poster="${e(c.reelGrazie.poster)}" ` +
      `src="${e(c.reelGrazie.src)}"></video>`
    : ''
  return testa(c, 'Kidville · Richiesta ricevuta', CSS_GRAZIE, '') + '<body>' + testata(c, false) +
    `<main class="grazie"><div class="dentro">` +
    `<div id="non-riuscito" class="carta" role="alert"><h1>L’invio non è riuscito</h1><p>Non è colpa vostra. Scriveteci su ` +
    `WhatsApp, o chiamateci al <a href="tel:+${e(c.whatsapp.numero)}">${e(c.whatsapp.leggibile)}</a>: vi rispondiamo noi.</p>` +
    `${wa}<p><a href="/visita">Torna alla pagina</a></p></div>` +
    `<div class="riuscito"><div class="spunta" aria-hidden="true">✓</div><h1>Fatto.</h1>` +
    `<p>Vi scriviamo su WhatsApp tra pochi minuti per scegliere giorno e ora, dopo le 16.</p>` +
    `<h2>Preferite scriverci voi adesso?</h2>${wa}${reel}</div></div></main>` +
    piede(c, false) + bannerCookie() +
    `<script>${scriptConsenso(c.pixelId)}</script><script>${SCRIPT_GRAZIE}</script></body></html>`
}
