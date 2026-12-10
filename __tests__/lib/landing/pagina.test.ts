import { describe, expect, it } from 'vitest'
import { CONTENUTI, FRASE_CONSENSO, type ContenutiVisita } from '@/lib/landing/contenuti'
import { escapeHtml, paginaGrazie, paginaVisita } from '@/lib/landing/pagina'

/**
 * La pagina `/visita` è una stringa HTML costruita da una funzione pura: qui la si legge con il DOM di jsdom, come la
 * leggerebbe un telefono senza JavaScript (gli script inline non girano).
 */
const leggi = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const html = paginaVisita(CONTENUTI)
const doc = leggi(html)
const grazie = leggi(paginaGrazie(CONTENUTI))

const BLOCCHI = [
  'testata', 'primo-schermo', 'modulo', 'giornata', 'cosa-trovate', 'genitori',
  'dubbi', 'numeri', 'sedi', 'come-funziona', 'modulo-fine', 'piede',
]

describe('pagina /visita · i blocchi del piano', () => {
  it('ci sono i 12 blocchi, in quest’ordine', () => {
    const trovati = [...doc.querySelectorAll('[data-blocco]')].map((e) => e.getAttribute('data-blocco'))
    expect(trovati).toEqual(BLOCCHI)
  })

  it('la testata non ha menu né link che portano via', () => {
    const testata = doc.querySelector('[data-blocco="testata"]')!
    expect(testata.querySelectorAll('a, nav')).toHaveLength(0)
    expect(testata.textContent).toContain('La città dove cresce chi\u00a0gioca')
  })

  it('il motto non lascia «gioca» da solo, e «P.IVA» resta attaccata al numero', () => {
    expect(doc.querySelector('[data-blocco="testata"] p')?.textContent).toMatch(/chi\u00a0gioca$/)
    expect(doc.querySelector('[data-blocco="piede"] .unito')?.textContent).toBe(`P.IVA ${CONTENUTI.piede.partitaIva}`)
    expect(html).toMatch(/\.unito\{white-space:nowrap\}/)
  })

  it('le recensioni hanno lunghezze vicine (la fila prende l’altezza della più lunga)', () => {
    const lunghezze = CONTENUTI.recensioni.map((r) => r.testo.length)
    expect(Math.max(...lunghezze)).toBeLessThanOrEqual(260)
  })

  it('sotto il nome dell’età un testo corto, che sta su una riga', () => {
    for (const p of doc.querySelectorAll('form .scelta small')) expect(p.textContent!.length).toBeLessThanOrEqual(10)
  })

  it('il pulsante fisso porta al modulo', () => {
    const fisso = doc.querySelector('#pulsante-fisso')!
    expect(fisso.getAttribute('href')).toBe('#modulo')
    expect(fisso.textContent).toContain('Prenotate la visita')
  })

  it('i quattro titoli sono tutti nell’HTML (il CSS mostra quello dell’età del link)', () => {
    for (const chiave of ['generale', 'nido', 'infanzia', 'primaria'] as const) {
      const titolo = doc.querySelector(`[data-titolo="${chiave}"]`)
      expect(titolo?.textContent).toBe(CONTENUTI.titoli[chiave])
    }
    expect(doc.querySelectorAll('h1')).toHaveLength(1)
  })

  it('il primo schermo ha la riga delle prove e quella delle visite dopo le 16', () => {
    const primo = doc.querySelector('[data-blocco="primo-schermo"]')!.textContent!
    for (const prova of CONTENUTI.prove) expect(primo).toContain(prova)
    expect(primo).toContain(CONTENUTI.rigaVisite)
  })

  it('la giornata ha tre linguette, che funzionano senza JavaScript', () => {
    const radio = doc.querySelectorAll('[data-blocco="giornata"] input[type="radio"][name="giornata"]')
    expect([...radio].map((r) => r.getAttribute('value'))).toEqual(['nido', 'infanzia', 'primaria'])
    expect(doc.querySelectorAll('[data-blocco="giornata"] [data-giornata]')).toHaveLength(3)
  })

  it('la giornata: col link della sede, le foto di quella sede dove ci sono, con la didascalia giusta', () => {
    const NOMI = { giugliano: 'Kidville Giugliano', aversa: 'Kidville Aversa', cesa: 'Kidville Cesa' } as const
    const conAlternative = doc.querySelectorAll('.momento[data-alt]')
    expect(conAlternative.length).toBeGreaterThanOrEqual(6)
    for (const a of conAlternative) {
      const sedi = a.getAttribute('data-alt')!.split(' ')
      for (const s of sedi) {
        const fig = a.querySelector(`figure[data-foto="${s}"]`)
        expect(fig, s).not.toBeNull()
        expect(fig!.querySelector('figcaption')?.textContent).toContain(NOMI[s as keyof typeof NOMI])
        expect(fig!.querySelector('img')?.getAttribute('loading')).toBe('lazy')
      }
      expect(a.querySelectorAll('figure[data-foto="base"]')).toHaveLength(1)
    }
    expect(html).toMatch(/html\[data-sede=cesa\] \.momento\[data-alt~=cesa\] \[data-foto=base\]/)
    expect(html).toMatch(/html\[data-sede=cesa\] \.momento \[data-foto=cesa\]/)
  })

  it.each(['generale', 'giugliano', 'aversa', 'cesa'] as const)('la giornata vista da %s: nessuna foto ripetuta nello stesso pannello', (vista) => {
    for (const eta of ['nido', 'infanzia', 'primaria'] as const) {
      const file = CONTENUTI.giornate[eta].map((m) => (vista !== 'generale' && m.perSede?.[vista]) || m.foto).map((f) => f.file)
      expect(new Set(file).size, `${eta} vista da ${vista}`).toBe(file.length)
    }
  })

  it('il primo momento del nido e dell’infanzia mostra la sede del link', () => {
    for (const s of ['aversa', 'cesa'] as const) {
      expect(CONTENUTI.giornate.nido[0].perSede?.[s]?.didascalia).toContain(s === 'cesa' ? 'Kidville Cesa' : 'Kidville Aversa')
    }
    expect(CONTENUTI.giornate.infanzia[0].perSede?.aversa?.didascalia).toContain('Kidville Aversa')
  })

  it('le schede delle sedi: Aversa senza primaria, un pulsante che sceglie la sede', () => {
    const aversa = doc.querySelector('[data-sede-scheda="aversa"]')!
    expect(aversa.textContent).not.toMatch(/primaria/i)
    const pulsante = aversa.querySelector('a[data-scegli-sede="aversa"]')!
    expect(pulsante.getAttribute('href')).toBe('?sede=aversa#modulo')
    expect(pulsante.textContent).toContain('Prenotate la visita ad Aversa')
    expect(doc.querySelector('a[data-scegli-sede="cesa"]')!.textContent).toContain('a Cesa')
  })

  it('il secondo modulo ha sotto il link per scriverci su WhatsApp', () => {
    const fine = doc.querySelector('[data-blocco="modulo-fine"]')!
    const wa = fine.querySelector('a[data-whatsapp]')!
    expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/39\d{9,10}\?text=/)
  })

  it('il piè di pagina ha ragione sociale, partita IVA e privacy', () => {
    const piede = doc.querySelector('[data-blocco="piede"]')!
    expect(piede.textContent).toContain(CONTENUTI.piede.ragioneSociale)
    expect(piede.textContent).toContain(CONTENUTI.piede.partitaIva)
    expect(piede.querySelector('a[href="/privacy"]')).not.toBeNull()
  })

  it('i posti liberi non compaiono finché non ci sono i numeri veri', () => {
    expect(doc.querySelector('[data-posti-liberi]')).toBeNull()
    const conPosti = leggi(paginaVisita({ ...CONTENUTI, postiLiberi: { cesa: { nido: 3 } } }))
    expect(conPosti.querySelector('[data-posti-liberi]')?.textContent).toContain('3')
  })
})

describe('pagina /visita · il modulo funziona anche senza JavaScript', () => {
  const moduli = [...doc.querySelectorAll('form')]

  it('due moduli, che postano alla porta pubblica', () => {
    expect(moduli).toHaveLength(2)
    for (const f of moduli) {
      expect(f.getAttribute('method')).toBe('post')
      expect(f.getAttribute('action')).toBe('/api/public/visita')
    }
  })

  it('sede ed età sono pulsanti radio, poi nome e cellulare', () => {
    for (const f of moduli) {
      expect([...f.querySelectorAll('input[name="sede"]')].map((r) => r.getAttribute('value'))).toEqual(['giugliano', 'aversa', 'cesa'])
      expect([...f.querySelectorAll('input[name="per"]')].map((r) => r.getAttribute('value'))).toEqual(['nido', 'infanzia', 'primaria'])
      expect(f.querySelector('input[name="nome"]')?.getAttribute('autocomplete')).toBe('given-name')
      const cell = f.querySelector('input[name="cellulare"]')!
      expect(cell.getAttribute('type')).toBe('tel')
      expect(cell.hasAttribute('required')).toBe(true)
      expect(f.querySelector('input[name="v"]')?.getAttribute('value')).toBe(CONTENUTI.versione)
      expect(f.querySelector('button[type="submit"]')?.textContent).toContain('Prenotate la visita')
    }
  })

  it('gli id non si ripetono fra i due moduli (le etichette restano attaccate al loro campo)', () => {
    const id = [...doc.querySelectorAll('[id]')].map((e) => e.id)
    expect(new Set(id).size).toBe(id.length)
    for (const l of doc.querySelectorAll('label[for]')) expect(doc.getElementById(l.getAttribute('for')!)).not.toBeNull()
  })

  it('l’esca c’è, nascosta, e non è un campo che il browser riempie da sé', () => {
    for (const f of moduli) {
      const esca = f.querySelector('input[name="sito_web"]')!
      expect(esca.getAttribute('autocomplete')).toBe('off')
      expect(esca.getAttribute('tabindex')).toBe('-1')
      expect(esca.closest('[aria-hidden="true"]')).not.toBeNull()
    }
  })

  it('sotto il cellulare la frase del consenso e l’informativa, senza caselle da spuntare', () => {
    for (const f of moduli) {
      expect(f.textContent).toContain(FRASE_CONSENSO)
      expect(f.querySelector('a[href="/privacy"]')).not.toBeNull()
      expect(f.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    }
  })

  it('l’avviso dei dati sbagliati si accende con l’ancora, senza script', () => {
    expect(doc.getElementById('modulo-errore')).not.toBeNull()
    expect(html).toMatch(/#modulo-errore:target/)
  })
})

describe('pagina /visita · peso e regole', () => {
  it('nessun prezzo e nessuna altra scuola', () => {
    const testo = doc.body.textContent!
    expect(testo).not.toMatch(/€|\beuro\b|\bretta\b|\brette\b/i)
    expect(testo).not.toMatch(/statale|scuola pubblica/i)
  })

  it('niente script esterni nell’HTML: il Pixel si carica solo dopo «Accetto»', () => {
    expect(doc.querySelectorAll('script[src]')).toHaveLength(0)
    expect(html).not.toContain('<iframe')
  })

  it('gli script inline pesano al massimo 8 KB in tutto', () => {
    const peso = [...doc.querySelectorAll('script')].reduce((n, s) => n + new TextEncoder().encode(s.textContent ?? '').length, 0)
    expect(peso).toBeGreaterThan(500)
    expect(peso).toBeLessThanOrEqual(8 * 1024)
  })

  it('la prima foto si carica subito, tutte le altre solo quando servono, con le misure dichiarate', () => {
    const img = [...doc.querySelectorAll('img')]
    expect(img[0].getAttribute('fetchpriority')).toBe('high')
    expect(img[0].getAttribute('loading')).toBeNull()
    expect(doc.querySelector('link[rel="preload"][as="image"]')?.getAttribute('imagesrcset')).toContain(CONTENUTI.hero.file)
    for (const i of img.slice(1)) {
      expect(i.getAttribute('loading'), i.getAttribute('src') ?? '').toBe('lazy')
      expect(Number(i.getAttribute('width'))).toBeGreaterThan(0)
      expect(Number(i.getAttribute('height'))).toBeGreaterThan(0)
    }
    for (const i of img) expect(i.getAttribute('alt')).toBeTruthy()
  })

  it('nessun video parte da solo', () => {
    const conReel = leggi(paginaVisita({ ...CONTENUTI, dubbi: CONTENUTI.dubbi.map((d) => ({ ...d, reel: { src: '/visita/reel.mp4', poster: '/visita/reel.jpg' } })) }))
    const video = [...conReel.querySelectorAll('video')]
    expect(video.length).toBe(CONTENUTI.dubbi.length)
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
  it('dice cosa succede adesso e offre WhatsApp', () => {
    expect(grazie.body.textContent).toContain('Vi scriviamo su WhatsApp tra pochi minuti')
    expect(grazie.querySelector('a[data-whatsapp]')?.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/39\d{9,10}\?text=/)
  })

  it('se l’invio non è riuscito non è un vicolo cieco: WhatsApp e il numero, anche senza script', () => {
    const errore = grazie.getElementById('non-riuscito')!
    expect(errore.textContent).toContain(CONTENUTI.whatsapp.leggibile)
    expect(errore.querySelector('a[href^="tel:"]')).not.toBeNull()
    expect(paginaGrazie(CONTENUTI)).toMatch(/#non-riuscito:target/)
  })

  it('il piè di pagina non lascia il vuoto del pulsante fisso, che qui non c’è, e la pagina arriva in fondo allo schermo', () => {
    expect(grazie.querySelector('footer.piede')?.classList.contains('con-fisso')).toBe(false)
    expect(doc.querySelector('footer.piede')?.classList.contains('con-fisso')).toBe(true)
    expect(paginaGrazie(CONTENUTI)).toMatch(/main\.grazie\{flex:1\}/)
  })

  it('non si indicizza e non carica script esterni', () => {
    expect(grazie.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
    expect(grazie.querySelectorAll('script[src]')).toHaveLength(0)
  })
})
