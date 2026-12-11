import { describe, expect, it } from 'vitest'
import { CONTENUTI, DOMANDA_COOKIE, FRASE_CONSENSO, type ContenutiVisita } from '@/lib/landing/contenuti'
import { escapeHtml, paginaGrazie, paginaVisita } from '@/lib/landing/pagina'

/**
 * La pagina `/visita` è una stringa HTML costruita da una funzione pura: qui la si legge con il DOM di jsdom, come la
 * leggerebbe un telefono senza JavaScript (gli script inline non girano).
 */
const leggi = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const html = paginaVisita(CONTENUTI)
const doc = leggi(html)
const htmlGrazie = paginaGrazie(CONTENUTI)
const grazie = leggi(htmlGrazie)
const fascia = (b: string) => doc.querySelector(`[data-blocco="${b}"]`)!
/** Il testo che si legge, senza quello degli script e degli stili. */
const testoVisibile = (d: Document) => {
  const copia = d.body.cloneNode(true) as HTMLElement
  for (const x of copia.querySelectorAll('script, style')) x.remove()
  return copia.textContent ?? ''
}

/** Le tredici fasce approvate dal titolare il 10/12/2026, nell'ordine della landing dell'anno scorso, e il piede. */
const FASCE = [
  'apertura', 'perche', 'invito-1', 'sedi', 'bambini', 'metodo', 'invito-2', 'laboratori',
  'genitori', 'dubbi', 'posti', 'come-funziona', 'modulo', 'piede',
]

describe('pagina /visita · le fasce', () => {
  it('ci sono le 13 fasce e il piede, in quest’ordine', () => {
    expect([...doc.querySelectorAll('[data-blocco]')].map((e) => e.getAttribute('data-blocco'))).toEqual(FASCE)
  })

  it('i colori delle fasce si alternano come nel sito: verde, giallo, crema', () => {
    const colore = (b: string) => ['verde', 'giallo-f', 'crema'].find((c) => fascia(b).classList.contains(c))
    expect(['perche', 'invito-1', 'sedi', 'bambini', 'metodo', 'invito-2', 'laboratori', 'genitori', 'dubbi', 'posti', 'come-funziona', 'modulo']
      .map(colore)).toEqual(['verde', 'giallo-f', 'verde', 'crema', 'giallo-f', 'verde', 'crema', 'verde', 'crema', 'verde', 'giallo-f', 'crema'])
  })

  it('apertura: benvenuti, logo, servizi, bollino 2027/28, Sindaco, sedi, titolo e pulsante verso il modulo', () => {
    const a = fascia('apertura')
    expect(a.querySelector('.benvenuti')?.textContent).toBe('Benvenuti a')
    expect(a.querySelector('img.logo')?.getAttribute('src')).toBe('/visita/logo-giallo.webp')
    expect(a.querySelector('.servizi')?.textContent).toBe('Nido - Infanzia - Primaria - Campo estivo')
    expect(a.querySelector('svg.bollino')?.getAttribute('aria-label')).toBe('Iscrizioni 2027/28 Ora aperte')
    expect(a.querySelector('svg.bollino')?.textContent).toContain('2027/28')
    expect(a.querySelector('img.sindaco')?.getAttribute('fetchpriority')).toBe('high')
    expect(a.querySelector('.luoghi')?.textContent).toBe('Giugliano - Cesa - Aversa')
    expect(doc.querySelectorAll('h1')).toHaveLength(1)
    expect(a.querySelector('h1')?.textContent).toBe('La città dove cresce chi gioca')
    const bottone = a.querySelector('#bottone-apertura')!
    expect(bottone.getAttribute('href')).toBe('#modulo')
    expect(bottone.textContent).toBe('Prenotate la visita')
  })

  it('apertura: il pulsante viene prima del video, e il video è solo una copertina finché non lo si tocca', () => {
    const a = fascia('apertura')
    expect([...a.querySelectorAll('#bottone-apertura, a.video')].map((x) => x.id || x.className)).toEqual(['bottone-apertura', 'video'])
    expect(a.querySelector('video')).toBeNull()
    const video = a.querySelector('a.video')!
    expect(video.getAttribute('href')).toBe(CONTENUTI.apertura.video.src)
    // La copertina è il pezzo più grande del primo schermo (sul telefono si vede già la sua parte alta): si carica subito.
    expect(video.querySelector('img')?.hasAttribute('loading')).toBe(false)
  })

  it('perché scegliere Kidville: sei punti, ognuno con icona, titoletto e una riga', () => {
    const punti = fascia('perche').querySelectorAll('.punti li')
    expect(punti).toHaveLength(6)
    for (const p of punti) {
      expect(p.querySelector('.tondo img')?.getAttribute('src')).toMatch(/^\/visita\/icone\/[a-z]+\.webp$/)
      expect(p.querySelector('h3')?.textContent).toBeTruthy()
      expect(p.querySelector('p')?.textContent).toBeTruthy()
    }
    expect(fascia('perche').textContent).toContain('British Institutes')
  })

  it('le due fasce d’invito: Sindaco, titolo a due pesi, la riga delle visite e il pulsante', () => {
    for (const [b, leggero, forte] of [['invito-1', 'Venite a vedere', 'la scuola'], ['invito-2', 'Scegliete la sede', 'e prenotate']]) {
      const f = fascia(b)
      expect(f.querySelector('img.sindaco')).not.toBeNull()
      expect(f.querySelector('h2 span')?.textContent).toBe(leggero)
      expect(f.querySelector('h2 strong')?.textContent).toBe(forte)
      expect(f.textContent).toContain(CONTENUTI.rigaVisite)
      expect(f.querySelector('a.bottone')?.getAttribute('href')).toBe('#modulo')
    }
  })

  it('le sedi: tre, con foto, gradi e indirizzo; Aversa senza primaria', () => {
    const righe = fascia('sedi').querySelectorAll('[data-sede-scheda]')
    expect([...righe].map((r) => r.getAttribute('data-sede-scheda'))).toEqual(['giugliano', 'cesa', 'aversa'])
    for (const r of righe) {
      expect(r.querySelector('img.miniatura')).not.toBeNull()
      expect(r.querySelector('address')?.textContent).toBeTruthy()
    }
    expect(doc.querySelector('[data-sede-scheda="aversa"] .gradi')?.textContent).toBe('Nido - Infanzia')
    expect(doc.querySelector('[data-sede-scheda="cesa"] .gradi')?.textContent).toBe('Nido - Infanzia - Primaria')
  })

  it('le foto dei bambini: ognuna con la sua riga', () => {
    const foto = fascia('bambini').querySelectorAll('figure')
    expect(foto.length).toBe(CONTENUTI.fotoBambini.length)
    for (const f of foto) expect(f.querySelector('figcaption')?.textContent).toBeTruthy()
  })

  it('la giornata ha tre linguette, che funzionano senza JavaScript', () => {
    const radio = fascia('metodo').querySelectorAll('input[type="radio"][name="giornata"]')
    expect([...radio].map((r) => r.getAttribute('value'))).toEqual(['nido', 'infanzia', 'primaria'])
    expect(fascia('metodo').querySelectorAll('[data-giornata]')).toHaveLength(3)
    expect(html).toMatch(/#g-nido:checked~\.pannelli \[data-giornata=nido\]/)
  })

  it('la giornata: col link della sede, le foto di quella sede dove ci sono, con la didascalia giusta', () => {
    const NOMI = { giugliano: 'Kidville Giugliano', aversa: 'Kidville Aversa', cesa: 'Kidville Cesa' } as const
    const conAlternative = doc.querySelectorAll('.momento[data-alt]')
    expect(conAlternative.length).toBeGreaterThanOrEqual(4)
    for (const a of conAlternative) {
      for (const s of a.getAttribute('data-alt')!.split(' ')) {
        const fig = a.querySelector(`figure[data-foto="${s}"]`)
        expect(fig, s).not.toBeNull()
        expect(fig!.querySelector('figcaption')?.textContent).toContain(NOMI[s as keyof typeof NOMI])
        expect(fig!.querySelector('img')?.getAttribute('loading')).toBe('lazy')
      }
      expect(a.querySelectorAll('figure[data-foto="base"]')).toHaveLength(1)
    }
    expect(html).toMatch(/html\[data-sede=cesa\] \.momento\[data-alt~=cesa\] \[data-foto=base\]\{display:none\}/)
  })

  it.each(['generale', 'giugliano', 'aversa', 'cesa'] as const)('la giornata vista da %s: nessuna foto ripetuta nello stesso pannello', (vista) => {
    for (const eta of ['nido', 'infanzia', 'primaria'] as const) {
      const file = CONTENUTI.giornate[eta].map((m) => (vista !== 'generale' && m.perSede?.[vista]) || m.foto).map((f) => f.file)
      expect(new Set(file).size, `${eta} vista da ${vista}`).toBe(file.length)
    }
  })

  it('i laboratori: sette, tutti a vista, senza «informatico»', () => {
    const voci = fascia('laboratori').querySelectorAll('.lab li')
    expect([...voci].map((v) => v.querySelector('h3')?.textContent)).toEqual([
      'Danza', 'Musica', 'Arte', 'Teatro', 'Inglese col madrelingua', 'Psicomotricità', 'Robotica',
    ])
    expect(fascia('laboratori').textContent).not.toMatch(/informatic/i)
  })

  it('le recensioni: testo e firma «Nome · Kidville Sede · recensione su Google», mai un cognome', () => {
    const recensioni = fascia('genitori').querySelectorAll('.recensione')
    expect(recensioni.length).toBeGreaterThanOrEqual(3)
    for (const r of recensioni) {
      expect(r.querySelector('figcaption strong')?.textContent).toMatch(/^[A-ZÀ-Ý][a-zà-ÿ]+ · Kidville (Giugliano|Cesa|Aversa)$/)
      expect(r.querySelector('figcaption span')?.textContent).toBe('recensione su Google')
    }
    expect(fascia('genitori').querySelectorAll('.google li')).toHaveLength(CONTENUTI.genitori.google.length)
  })

  it('i dubbi: quattro domande che si aprono al tocco, senza script', () => {
    const voci = fascia('dubbi').querySelectorAll('details')
    expect([...voci].map((d) => d.querySelector('summary')?.textContent)).toEqual([
      'È troppo piccolo per il nido?', 'Giocano e basta?', 'L’inglese non lo farà alle elementari?', 'Sarà uno dei tanti?',
    ])
  })

  it('la nota sui posti, con l’anno in nero', () => {
    expect(fascia('posti').querySelector('strong')?.textContent).toBe('2027/28')
  })

  it('come funziona la visita: tre passi numerati', () => {
    expect([...fascia('come-funziona').querySelectorAll('.numero')].map((n) => n.textContent)).toEqual(['1', '2', '3'])
  })

  it('il pulsante fisso porta al modulo, e sta dopo il banner dei cookie (che lo nasconde quando è aperto)', () => {
    const fisso = doc.querySelector('#pulsante-fisso')!
    expect(fisso.getAttribute('href')).toBe('#modulo')
    expect(fisso.textContent).toBe('Prenotate la visita')
    expect(fisso.previousElementSibling?.id).toBe('biscotti')
    expect(html).toMatch(/\.biscotti\.aperto~\.fisso\{display:none\}/)
  })

  it('il piè di pagina ha ragione sociale, partita IVA attaccata al numero e privacy', () => {
    const piede = fascia('piede')
    expect(piede.textContent).toContain(CONTENUTI.piede.ragioneSociale)
    expect(piede.querySelector('.unito')?.textContent).toBe(`P.IVA ${CONTENUTI.piede.partitaIva}`)
    expect(piede.querySelector('a[href="/visita/privacy"]')).not.toBeNull()
  })

  it('niente WhatsApp sulla pagina delle visite: è sulla pagina di grazie', () => {
    expect(doc.querySelector('a[data-whatsapp]')).toBeNull()
  })
})

describe('pagina /visita · il modulo, come quello dell’anno scorso, funziona anche senza JavaScript', () => {
  const moduli = [...doc.querySelectorAll('form')]
  const f = moduli[0]

  it('un modulo solo, in fondo, che posta alla porta pubblica', () => {
    expect(moduli).toHaveLength(1)
    expect(f.closest('[data-blocco]')?.getAttribute('data-blocco')).toBe('modulo')
    expect(f.getAttribute('method')).toBe('post')
    expect(f.getAttribute('action')).toBe('/api/public/visita')
  })

  it('i campi, nell’ordine del sito: nome, cognome, telefono, email, sede, messaggio', () => {
    const campi = [...f.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')]
      .filter((x) => !x.closest('.esca')).map((x) => x.getAttribute('name'))
    expect(campi).toEqual(['nome', 'cognome', 'telefono', 'email', 'sede', 'messaggio'])
    expect([...f.querySelectorAll('[required]')].map((x) => x.getAttribute('name')))
      .toEqual(['nome', 'telefono', 'email', 'sede', 'privacy', 'cookie', 'cookie'])
  })

  it('il telefono apre la tastiera dei numeri, l’email quella dell’email', () => {
    const tel = f.querySelector('input[name="telefono"]')!
    expect(tel.getAttribute('type')).toBe('tel')
    expect(tel.getAttribute('inputmode')).toBe('tel')
    expect(tel.getAttribute('autocomplete')).toBe('tel')
    expect(f.querySelector('input[name="email"]')?.getAttribute('type')).toBe('email')
  })

  it('la sede è un menu, Cesa · Aversa · Giugliano, con «Per quale sede?» da scegliere', () => {
    const opzioni = [...f.querySelectorAll('select[name="sede"] option')]
    expect(opzioni.map((o) => o.getAttribute('value'))).toEqual(['', 'cesa', 'aversa', 'giugliano'])
    expect(opzioni[0].textContent).toBe('Per quale sede?')
    expect(opzioni[0].hasAttribute('disabled')).toBe(true)
    expect(f.textContent).not.toMatch(/prova/i)
  })

  it('l’età non si chiede: c’è solo il campo nascosto per quella del link', () => {
    const per = f.querySelectorAll('[name="per"]')
    expect(per).toHaveLength(1)
    expect(per[0].getAttribute('type')).toBe('hidden')
    expect(per[0].getAttribute('value')).toBe('')
    expect(f.querySelector('input[name="v"]')?.getAttribute('value')).toBe(CONTENUTI.versione)
  })

  it('la casella della privacy ha il testo del consenso, parola per parola, e porta all’informativa', () => {
    const casella = f.querySelector('input[type="checkbox"][name="privacy"]')!
    expect(casella.getAttribute('value')).toBe('si')
    const etichetta = casella.closest('label')!
    expect(etichetta.textContent).toBe(FRASE_CONSENSO)
    expect(etichetta.querySelector('a[href="/visita/privacy"]')?.textContent).toBe("l'Informativa sulla Privacy")
    expect(FRASE_CONSENSO).toMatch(/accetto di essere ricontattato, anche su WhatsApp\.$/)
  })

  it('ogni campo ha la sua etichetta (nascosta alla vista, letta da chi non vede), e gli id non si ripetono', () => {
    const id = [...doc.querySelectorAll('[id]')].map((e) => e.id)
    expect(new Set(id).size).toBe(id.length)
    // I due pulsanti dei cookie stanno DENTRO la loro etichetta (prova della domanda sui cookie).
    for (const x of f.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')) {
      expect(doc.querySelector(`label[for="${x.id}"]`), x.getAttribute('name') ?? '').not.toBeNull()
    }
  })

  it('la domanda sui cookie: «Accetto» e «No, grazie», obbligatoria, nessuna risposta già scelta', () => {
    const radio = [...f.querySelectorAll('input[type="radio"][name="cookie"]')]
    expect(radio.map((r) => r.getAttribute('value'))).toEqual(['si', 'no'])
    for (const r of radio) {
      expect(r.hasAttribute('required')).toBe(true)
      expect(r.hasAttribute('checked')).toBe(false)
    }
    expect(radio.map((r) => r.closest('label')?.textContent)).toEqual(['Accetto', 'No, grazie'])
    const scelta = f.querySelector('fieldset.scelta-cookie')!
    expect(scelta.querySelector('legend')?.textContent).toContain(DOMANDA_COOKIE)
    // Testo approvato da Luigi l'11/12/2026 («Sì, cambiala»). Pulsanti, ordine, peso e obbligo restano come sopra.
    expect(DOMANDA_COOKIE).toBe(
      'Ci aiutate a capire quali annunci fanno arrivare le famiglie a Kidville? Per saperlo usiamo i cookie di Meta e Google.',
    )
    // Le richieste arrivate con la domanda nuova si distinguono nel CRM: la versione della pagina avanza.
    expect(CONTENUTI.versione).toBe('2026-12-11.1')
    expect(f.querySelector('input[name="v"]')?.getAttribute('value')).toBe('2026-12-11.1')
    expect(scelta.querySelector('legend a')?.getAttribute('href')).toBe('/visita/privacy')
    // Dopo la casella della privacy, prima dell'esca e del pulsante.
    expect(scelta.previousElementSibling?.matches('label.consenso')).toBe(true)
    expect(scelta.nextElementSibling?.matches('.esca')).toBe(true)
  })

  it('i due pulsanti hanno lo stesso peso: una regola sola per tutti e due, nessuna per il sì o per il no', () => {
    expect(html).toMatch(/\.scelta-cookie label\{/)
    expect(html).not.toMatch(/\.scelta-cookie[^{}]*(\[value|\.si\b|\.no\b|:first|:last|:nth)/)
  })

  it('riquadro, casella e piè di pagina portano all’informativa della pagina; nessun link all’informativa dell’app', () => {
    for (const [d, h] of [[doc, html], [grazie, htmlGrazie]] as const) {
      expect(d.querySelector('#biscotti a')?.getAttribute('href')).toBe('/visita/privacy')
      expect(d.querySelector('footer.piede a')?.getAttribute('href')).toBe('/visita/privacy')
      expect(h).not.toContain('href="/privacy"')
    }
    expect(f.querySelector('label.consenso a')?.getAttribute('href')).toBe('/visita/privacy')
  })

  it('il riquadro dei cookie nomina Meta e Google; l’avviso dei dati nomina la risposta sui cookie', () => {
    for (const d of [doc, grazie]) expect(d.querySelector('#biscotti p')?.textContent).toContain('Cookie di Meta e Google, solo per sapere se gli annunci funzionano.')
    expect(f.querySelector('#modulo-errore')?.textContent).toBe(
      'Controllate i dati: servono il nome, un numero di telefono e un’email giusti, la sede, la risposta sui cookie e la spunta sulla privacy.')
  })

  it('l’esca c’è, nascosta, e non è un campo che il browser riempie da sé', () => {
    const esca = f.querySelector('input[name="sito_web"]')!
    expect(esca.getAttribute('autocomplete')).toBe('off')
    expect(esca.getAttribute('tabindex')).toBe('-1')
    expect(esca.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('il pulsante dice «Richiedi informazioni»', () => {
    expect(f.querySelector('button[type="submit"]')?.textContent).toBe('Richiedi informazioni')
  })

  it('l’avviso dei dati sbagliati si accende con l’ancora, senza script', () => {
    expect(f.querySelector('#modulo-errore')).not.toBeNull()
    expect(html).toMatch(/#modulo-errore:target\{display:block\}/)
  })
})

describe('pagina /visita · peso e regole', () => {
  it('nessun prezzo, nessuna altra scuola, mai «lead» e mai «dopo le 16» (nemmeno nella pagina di grazie)', () => {
    for (const d of [doc, grazie]) {
      const testo = testoVisibile(d)
      expect(testo).not.toMatch(/€|\beuro\b|\bretta\b|\brette\b/i)
      expect(testo).not.toMatch(/statale|scuola pubblica/i)
      expect(testo).not.toMatch(/\blead\b/i)
    }
    expect(html + htmlGrazie).not.toMatch(/dopo le 16/i)
  })

  it('niente script esterni nell’HTML: Pixel e tag di Google si caricano solo dopo «Accetto», da dentro gli script', () => {
    for (const [d, h] of [[doc, html], [grazie, htmlGrazie]] as const) {
      expect(d.querySelectorAll('script[src]')).toHaveLength(0)
      expect(h).not.toContain('<iframe')
      const senzaScript = h.replace(/<script>[\s\S]*?<\/script>/g, '')
      expect(senzaScript).not.toMatch(/googletagmanager\.com|connect\.facebook\.net/)
      const script = [...d.querySelectorAll('script')].map((x) => x.textContent ?? '').join('\n')
      expect(script).toContain('https://connect.facebook.net/')
      expect(script).toContain('https://www.googletagmanager.com/gtag/js?id=')
      // gtag deve spingere `arguments`: con un array Google non legge i comandi.
      expect(script).toContain('push(arguments)')
      expect(script).toContain(JSON.stringify(CONTENUTI.googleId))
    }
  })

  it('gli script inline pesano al massimo 8 KB in tutto, su tutte e due le pagine', () => {
    for (const d of [doc, grazie]) {
      const peso = [...d.querySelectorAll('script')].reduce((n, s) => n + new TextEncoder().encode(s.textContent ?? '').length, 0)
      expect(peso).toBeGreaterThan(500)
      expect(peso).toBeLessThanOrEqual(8 * 1024)
    }
  })

  it('caratteri del marchio dalla pagina stessa, mai da Google, e quelli del primo schermo precaricati', () => {
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
    for (const f of ['barlow-condensed-400', 'barlow-condensed-700', 'barlow-condensed-800', 'maven-pro']) expect(html).toContain(`/visita/${f}.woff2`)
    const precaricati = [...doc.querySelectorAll('link[rel="preload"][as="font"]')].map((l) => l.getAttribute('href'))
    expect(precaricati).toContain('/visita/barlow-condensed-800.woff2')
    expect(precaricati).toContain('/visita/maven-pro.woff2')
  })

  it('logo, Sindaco e copertina del video dell’apertura si caricano subito; il resto solo quando serve, con le misure dichiarate', () => {
    const img = [...doc.querySelectorAll('img')]
    expect(img.filter((i) => i.getAttribute('loading') !== 'lazy').map((i) => i.getAttribute('src')))
      .toEqual(['/visita/logo-giallo.webp', '/visita/sindaco.webp', CONTENUTI.apertura.video.copertina])
    for (const i of img) {
      expect(Number(i.getAttribute('width')), i.getAttribute('src') ?? '').toBeGreaterThan(0)
      expect(Number(i.getAttribute('height')), i.getAttribute('src') ?? '').toBeGreaterThan(0)
      expect(i.hasAttribute('alt'), i.getAttribute('src') ?? '').toBe(true)
    }
    for (const i of doc.querySelectorAll('img[srcset]')) expect(i.getAttribute('alt')).toBeTruthy()
  })

  it('nessun video parte da solo', () => {
    const conReel = leggi(paginaVisita({
      ...CONTENUTI,
      dubbi: { ...CONTENUTI.dubbi, elenco: CONTENUTI.dubbi.elenco.map((d) => ({ ...d, reel: { src: '/visita/reel.mp4', poster: '/visita/reel.jpg' } })) },
    }))
    const video = [...conReel.querySelectorAll('video')]
    expect(video.length).toBe(CONTENUTI.dubbi.elenco.length)
    for (const v of video) {
      expect(v.hasAttribute('autoplay')).toBe(false)
      expect(v.getAttribute('preload')).toBe('none')
    }
  })

  it('non si indicizza, e ha l’anteprima per WhatsApp', () => {
    expect(doc.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
    expect(doc.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBeTruthy()
    expect(doc.querySelector('meta[property="og:image"]')?.getAttribute('content')).toMatch(/^https:\/\/.+\.jpg$/)
    expect(doc.documentElement.getAttribute('lang')).toBe('it')
  })

  it('un testo dei contenuti esce con l’escape', () => {
    const cattivo: ContenutiVisita = { ...CONTENUTI, rigaVisite: '<img src=x onerror=alert(1)> & "ciao"' }
    const uscita = paginaVisita(cattivo)
    expect(uscita).not.toContain('<img src=x')
    expect(uscita).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;ciao&quot;')
    expect(escapeHtml(`<'&">`)).toBe('&lt;&#39;&amp;&quot;&gt;')
  })
})

describe('pagina /visita/grazie', () => {
  it('dice cosa succede adesso, con l’aspetto del sito, e offre WhatsApp', () => {
    expect(grazie.querySelector('.riuscito h1')?.textContent).toBe('Fatto.')
    expect(testoVisibile(grazie)).toContain('Vi scriviamo su WhatsApp per scegliere giorno e ora della visita.')
    expect(grazie.querySelector('img.logo')).not.toBeNull()
    expect(grazie.querySelector('img.sindaco')).not.toBeNull()
    expect(grazie.querySelector('a[data-whatsapp]')?.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/39\d{9,10}\?text=/)
  })

  it('se l’invio non è riuscito non è un vicolo cieco: WhatsApp e il numero, anche senza script', () => {
    const errore = grazie.getElementById('non-riuscito')!
    expect(errore.textContent).toContain(CONTENUTI.whatsapp.leggibile)
    expect(errore.querySelector('a[href^="tel:"]')).not.toBeNull()
    expect(htmlGrazie).toMatch(/#non-riuscito:target\{display:block\}/)
  })

  it('il piè di pagina non lascia il vuoto del pulsante fisso, che qui non c’è, e la pagina arriva in fondo allo schermo', () => {
    expect(grazie.querySelector('footer.piede')?.classList.contains('con-fisso')).toBe(false)
    expect(doc.querySelector('footer.piede')?.classList.contains('con-fisso')).toBe(true)
    expect(htmlGrazie).toMatch(/main\.grazie\{flex:1\}/)
  })

  it('non si indicizza e non carica script esterni', () => {
    expect(grazie.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
    expect(grazie.querySelectorAll('script[src]')).toHaveLength(0)
  })
})
