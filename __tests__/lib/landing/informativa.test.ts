import { describe, expect, it } from 'vitest'
import { CONTENUTI } from '@/lib/landing/contenuti'
import { paginaInformativa } from '@/lib/landing/informativa'

/**
 * L'informativa della pagina delle visite (`/visita/privacy`, spec dei tracciamenti del 10/12/2026). Il testo è una
 * bozza che il titolare fa vedere al responsabile della protezione dei dati: qui si fissano l'ordine dei titoli, la
 * riga approvata sulla visita fissata e le regole della pagina. Titolare, contatti e diritti vengono dall'informativa
 * generale (`src/app/privacy/page.tsx`): niente si inventa.
 */
const html = paginaInformativa(CONTENUTI)
const doc = new DOMParser().parseFromString(html, 'text/html')
const testoVisibile = () => {
  const copia = doc.body.cloneNode(true) as HTMLElement
  for (const x of copia.querySelectorAll('script, style')) x.remove()
  return (copia.textContent ?? '').replace(/\s+/g, ' ')
}
/** Il testo della sezione col titolo dato. */
const sezione = (titolo: string) => {
  const h2 = [...doc.querySelectorAll('h2')].find((h) => h.textContent === titolo)
  return (h2?.closest('section')?.textContent ?? '').replace(/\s+/g, ' ')
}

const TITOLI = [
  'Chi siamo', 'I dati del modulo', 'Vi ricontattiamo, anche su WhatsApp', 'I cookie di Meta e Google',
  'Il contatto comunicato a Meta', 'La visita fissata', 'Come dire di no', 'I vostri diritti',
]

// Scelta di Luigi dell'11/12/2026 («Numero ed email»): la frase dice quello che si manda davvero.
const BOZZA_APPROVATA =
  'Per capire se i nostri annunci funzionano, quando una famiglia fissa una visita comunichiamo a Meta i suoi numeri ' +
  'di telefono e, se c’è, la sua email, in forma cifrata. Meta li usa per riconoscere se chi ha fissato la visita ' +
  'aveva visto un nostro annuncio. Non comunichiamo il nome, i messaggi né alcun dato dei bambini. Chi non vuole può ' +
  'scriverci in qualsiasi momento.'

// Approvati da Luigi l'11/12/2026 («si mettili»), con «a Meta e a Google» nel secondo capoverso di «Come dire di no».
// Restano bozza per il responsabile della protezione dei dati.
const COOKIE_NOSTRI_APPROVATO =
  'In tutti e due i casi resta un cookie nostro, kv_consenso, che ricorda la vostra risposta per sei mesi. Se inviate ' +
  'il modulo dopo «Accetto», la pagina ne scrive un secondo, kv_richiesta: un codice a caso della vostra richiesta, ' +
  'senza nome né numero, che serve solo a farci arrivare un vostro «No» dato dopo. Vale solo per le pagine delle ' +
  'visite, dura sei mesi e si cancella quando scegliete «No».'
const COME_DIRE_DI_NO_APPROVATO = [
  'Ai cookie: toccate «Cookie» in fondo alla pagina e scegliete «No». Da quel momento la pagina non manda più niente ' +
    'a Meta e a Google. Se da questo telefono avevate già inviato il modulo con «Accetto», il vostro «No» arriva anche ' +
    'a noi: le visite che fisserete da lì in poi non le comunichiamo né a Meta né a Google.',
  'Alla visita fissata comunicata a Meta e a Google, anche se ci avete scritto o telefonato senza passare da questa ' +
    'pagina: scriveteci a info@kidville.it o ditelo alla segreteria, anche su WhatsApp. Lo segniamo sulla vostra ' +
    'scheda e da quel momento non comunichiamo le vostre visite né a Meta né a Google. Una visita già comunicata non ' +
    'si può ritirare.',
]
/** I capoversi della sezione col titolo dato, uno per `<p>`. */
const capoversi = (titolo: string) => {
  const h2 = [...doc.querySelectorAll('h2')].find((h) => h.textContent === titolo)
  return [...(h2?.closest('section')?.querySelectorAll('p') ?? [])].map((x) => (x.textContent ?? '').replace(/\s+/g, ' '))
}

describe('informativa della pagina delle visite', () => {
  it('i cookie nostri: il testo approvato l’11/12, con kv_richiesta, e non più «un solo cookie»', () => {
    expect(capoversi('I cookie di Meta e Google')).toContain(
      'Con «No, grazie» non si carica niente. ' + COOKIE_NOSTRI_APPROVATO,
    )
    expect(testoVisibile()).not.toContain('un solo cookie nostro')
  })

  it('la versione in fondo è quella dell’11 dicembre 2026', () => {
    expect(doc.querySelector('p.data')?.textContent).toBe('Versione dell’11 dicembre 2026.')
  })

  it('come dire di no: i due capoversi approvati l’11/12, parola per parola e soli', () => {
    expect(capoversi('Come dire di no')).toEqual(COME_DIRE_DI_NO_APPROVATO)
    // il recapito resta un collegamento
    const sez = [...doc.querySelectorAll('h2')].find((h) => h.textContent === 'Come dire di no')?.closest('section')
    expect(sez?.querySelector('a[href="mailto:info@kidville.it"]')).not.toBeNull()
  })

  it('gli otto titoli, in quest’ordine', () => {
    expect([...doc.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(TITOLI)
  })

  it('sotto «La visita fissata» c’è la bozza approvata, parola per parola', () => {
    expect(sezione('La visita fissata')).toContain(BOZZA_APPROVATA)
  })

  it('nessuna pagina promette più «il solo numero», e l’email non si ripete nell’elenco', () => {
    expect(testoVisibile()).not.toMatch(/solo numero/i)
    expect(sezione('La visita fissata')).not.toContain('cifrata allo stesso modo')
  })

  it('la visita fissata: vale per ogni famiglia, Google solo per chi ha accettato, il «No» vale sempre', () => {
    const t = sezione('La visita fissata')
    expect(t).toMatch(/ogni famiglia, anche (per )?chi ci scrive o ci telefona/)
    expect(t).toMatch(/Google.*identificativo anonimo/)
    expect(t).toMatch(/«No, grazie».*non (la )?comunichiamo/)
    expect(t).toMatch(/non (è|siamo in grado di) riconosc/)
  })

  it('come dire di no: la scelta sui cookie si cambia dal pulsante «Cookie» in fondo alla pagina', () => {
    expect(sezione('Come dire di no')).toContain('«Cookie»')
    expect(doc.querySelector('#rivedi-cookie')).not.toBeNull()
  })

  it('titolare, contatti e diritti come nell’informativa generale', () => {
    const chi = sezione('Chi siamo')
    expect(chi).toContain('SCUOLA DELL’INFANZIA LA FAVOLA SOCIETA’ COOPERATIVA')
    expect(chi).toContain(CONTENUTI.piede.partitaIva)
    expect(chi).toContain('info@kidville.it')
    const diritti = sezione('I vostri diritti')
    expect(diritti).toContain('articoli 15-22')
    expect(diritti).toContain('Garante per la protezione dei dati personali')
    expect(diritti).toContain('entro un mese')
  })

  it('non si indicizza, non carica script esterni, mai «lead»', () => {
    expect(doc.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
    expect(doc.querySelectorAll('script[src]')).toHaveLength(0)
    expect(testoVisibile()).not.toMatch(/\blead\b/i)
    expect(html).not.toMatch(/dopo le 16/i)
  })

  it('ha il piè di pagina, il riquadro dei cookie e lo script del consenso, e riporta al modulo', () => {
    expect(doc.querySelector('footer.piede')).not.toBeNull()
    expect(doc.querySelector('#biscotti')).not.toBeNull()
    expect([...doc.querySelectorAll('script')].map((s) => s.textContent).join('')).toContain('kv_consenso')
    expect(doc.querySelector('a[href="/visita#modulo"]')).not.toBeNull()
    expect(doc.querySelector('h1')?.textContent).toBe('Informativa della pagina delle visite')
  })
})
