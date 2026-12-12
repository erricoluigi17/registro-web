// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { codiciAnnuncio } from '@/lib/landing/codici'

/**
 * I codici dell'annuncio che il server salva con la richiesta, SOLO quando la famiglia ha risposto «Accetto» nel
 * modulo (lo decide la porta, non questa funzione). Ogni valore deve avere la forma nota: tutto il resto si scarta,
 * perché finisce nel CRM e poi, alla visita fissata, a Meta e a Google. Valori tutti inventati.
 */
const req = (cookie: string) => new Request('https://app.invalid/x', { headers: { cookie } })
const ORA = new Date('2026-12-10T10:00:00.000Z')
const ID = 'G-PQ6XBNW9GZ'

describe('codiciAnnuncio', () => {
  it('legge i cookie di Meta e di Google nelle forme note', () => {
    expect(codiciAnnuncio(req('_fbp=fb.1.1700000000000.1234567890; _fbc=fb.1.1700000000001.AbC-1; _ga=GA1.1.1234567890.1700000000; _ga_PQ6XBNW9GZ=GS2.1.s1765360000$o1$g0$t1765360000$j60$l0$h0'), {}, ORA, ID))
      .toEqual({ fbp: 'fb.1.1700000000000.1234567890', fbc: 'fb.1.1700000000001.AbC-1', ga: '1234567890.1700000000', ga_sessione: '1765360000' })
  })

  it('la sessione anche nella forma vecchia', () => {
    expect(codiciAnnuncio(req('_ga_PQ6XBNW9GZ=GS1.1.1765360000.3.1.1765360100.0.0.0'), {}, ORA, ID)).toEqual({ ga_sessione: '1765360000' })
  })

  it('la sessione di un’altra proprietà non si prende', () => {
    expect(codiciAnnuncio(req('_ga_ALTRA12345=GS2.1.s1765360000$o1'), {}, ORA, ID)).toEqual({})
  })

  it('senza _fbc lo ricava dal fbclid del modulo', () => {
    expect(codiciAnnuncio(req(''), { fbclid: 'IwAR0prova' }, ORA, ID)).toEqual({ fbc: `fb.1.${ORA.getTime()}.IwAR0prova` })
  })

  it('con un _fbc valido il fbclid non lo sostituisce', () => {
    expect(codiciAnnuncio(req('_fbc=fb.1.1700000000001.AbC-1'), { fbclid: 'IwAR0prova' }, ORA, ID)).toEqual({ fbc: 'fb.1.1700000000001.AbC-1' })
  })

  it('i clic di Google arrivano dal modulo', () => {
    expect(codiciAnnuncio(req(''), { gclid: 'Cj0KCQprova_1-2', wbraid: 'CLjQprova12' }, ORA, ID)).toEqual({ gclid: 'Cj0KCQprova_1-2', wbraid: 'CLjQprova12' })
  })

  it('un valore che non ha la forma attesa si scarta', () => {
    expect(codiciAnnuncio(req(`_ga=<script>; _fbp=${'x'.repeat(300)}; _ga_PQ6XBNW9GZ=GS9.1.abc`), { gclid: 'a b', fbclid: 'x y' }, ORA, ID)).toEqual({})
  })

  it('un _fbp lunghissimo con la forma giusta ma troppe cifre si scarta', () => {
    expect(codiciAnnuncio(req(`_fbp=fb.1.1700000000000.${'1'.repeat(40)}`), {}, ORA, ID)).toEqual({})
  })
})
