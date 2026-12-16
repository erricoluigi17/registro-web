import { describe, it, expect } from 'vitest'
import {
  leggiListino,
  proponiImporto,
  quantitaConveniente,
  costoUnitarioProposto,
  type VoceListino, importoDellaVoce } from '@/lib/pagamenti/listino-ticket'

/**
 * Il listino dei ticket mensa di una sede (15/12/2026): da «quanti ticket» a «quanto si paga».
 * I numeri sono quelli decisi dal titolare: ticket singolo 4 €, pacchetto da 20 a 60 € (3 € l'uno).
 */

const GIUGLIANO: VoceListino[] = [
  { label: 'Ticket singolo', pezzi: 1, costo: 4 },
  { label: 'TICKET MENSA', pezzi: 20, costo: 60 },
]
const SOLO_PACCHETTO: VoceListino[] = [{ label: 'TICKET MENSA', pezzi: 20, costo: 60 }]

describe('proponiImporto — prima i pacchetti, poi i singoli', () => {
  it.each([
    [1, 4], [5, 20], [15, 60], [18, 72], [20, 60], [21, 64], [40, 120], [41, 124],
  ])('%i ticket → %i €', (quantita, totale) => {
    expect(proponiImporto(GIUGLIANO, quantita)?.totale).toBe(totale)
  })

  it('dice come ci arriva: un pacchetto e un singolo per 21', () => {
    expect(proponiImporto(GIUGLIANO, 21)).toEqual({
      totale: 64,
      pacchetti: [{ label: 'TICKET MENSA', pezzi: 20, volte: 1 }],
      singoli: 1,
    })
  })

  it('con più pacchetti parte dal più grande, in qualunque ordine siano scritti', () => {
    const listino = [{ label: 'Dieci', pezzi: 10, costo: 35 }, ...SOLO_PACCHETTO]
    expect(proponiImporto(listino, 30)?.totale).toBe(95)
  })

  it('senza il prezzo del singolo propone solo le quantità che i pacchetti coprono per intero', () => {
    expect(proponiImporto(SOLO_PACCHETTO, 20)?.totale).toBe(60)
    expect(proponiImporto(SOLO_PACCHETTO, 21)).toBeNull()
    expect(proponiImporto(SOLO_PACCHETTO, 1)).toBeNull()
  })

  it('listino vuoto o quantità che non è un numero intero di ticket → nessuna proposta', () => {
    expect(proponiImporto([], 1)).toBeNull()
    for (const q of [0, -1, 1.5, Number.NaN]) expect(proponiImporto(GIUGLIANO, q)).toBeNull()
  })

  it('i conti sono in centesimi: 3 ticket da 0,10 € fanno 0,30 €, non 0,30000000000000004', () => {
    expect(proponiImporto([{ label: '', pezzi: 1, costo: 0.1 }], 3)?.totale).toBe(0.3)
  })
})

describe('quantitaConveniente — più ticket allo stesso prezzo, o a meno', () => {
  it.each([[15], [16], [18], [19]])('%i ticket: 20 ne costano 60', (quantita) => {
    expect(quantitaConveniente(GIUGLIANO, quantita)).toEqual({ quantita: 20, totale: 60 })
  })

  it('vale anche oltre il primo pacchetto: 35 ticket (120 €) costano come 40', () => {
    expect(quantitaConveniente(GIUGLIANO, 35)).toEqual({ quantita: 40, totale: 120 })
  })

  it('non suggerisce niente quando comprare di più costa di più', () => {
    for (const q of [1, 14, 20, 21, 34]) expect(quantitaConveniente(GIUGLIANO, q)).toBeNull()
  })

  it('senza una proposta non c’è niente da confrontare', () => {
    expect(quantitaConveniente(SOLO_PACCHETTO, 18)).toBeNull()
  })
})

describe('costoUnitarioProposto — per la riga «quantità × costo» del bonifico', () => {
  it.each([[1, '4'], [5, '4'], [20, '3'], [40, '3']])('%i ticket → %s € l’uno', (quantita, atteso) => {
    expect(costoUnitarioProposto(GIUGLIANO, quantita)).toBe(atteso)
  })

  it('21 ticket non hanno UN costo al centesimo: vuoto, mai un prezzo inventato', () => {
    expect(costoUnitarioProposto(GIUGLIANO, 21)).toBe('')
  })

  it('senza proposta, o con un prezzo a zero, resta vuoto', () => {
    expect(costoUnitarioProposto([], 1)).toBe('')
    expect(costoUnitarioProposto([{ label: '', pezzi: 1, costo: 0 }], 1)).toBe('')
  })
})

describe('leggiListino — il JSON salvato non si prende per buono', () => {
  it('ciò che non è una lista è un listino vuoto', () => {
    for (const v of [null, undefined, {}, 'x', 3]) expect(leggiListino(v)).toEqual([])
  })

  it('scarta le voci senza pezzi interi o senza costo, e mette il singolo per primo', () => {
    expect(leggiListino([
      { label: 'TICKET MENSA', pezzi: 20, costo: 60 },
      { label: 'zero', pezzi: 0, costo: 5 },
      { label: 'mezzo', pezzi: 1.5, costo: 5 },
      { label: 'senza costo', pezzi: 10 },
      { label: 'costo nullo', pezzi: 10, costo: null },
      { label: 'negativo', pezzi: 10, costo: -1 },
      null,
      { pezzi: '1', costo: '4' },
    ])).toEqual([
      { label: '', pezzi: 1, costo: 4 },
      { label: 'TICKET MENSA', pezzi: 20, costo: 60 },
    ])
  })
})

describe('importoDellaVoce — la voce toccata vale il SUO prezzo', () => {
  const intero = { label: '20 pasti', pezzi: 20, costo: 60 }
  const fratelli = { label: '20 pasti fratelli', pezzi: 20, costo: 50 }

  it('di norma coincide con la proposta: niente da scrivere a mano', () => {
    expect(importoDellaVoce([intero], intero)).toBeNull()
  })
  it('due voci con gli stessi pezzi: la proposta prende la meno cara, la voce toccata no', () => {
    expect(importoDellaVoce([intero, fratelli], fratelli)).toBeNull()
    expect(importoDellaVoce([intero, fratelli], intero)).toBe('60')
  })
})
