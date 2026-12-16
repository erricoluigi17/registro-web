import { describe, it, expect } from 'vitest'
import {
  decisioneInVigore,
  primaEntrataValida,
  statoGiornata,
  timbratureValide,
  turnoDelGiorno,
  type Decisione,
  type OrarioSede,
  type Timbratura,
  type Turno,
  type TurnoPersonale,
  type Variazione,
} from '@/lib/timbrature/giornata'

// Roma: CET (+1) fino al 27/03/2027, CEST (+2) dal 28/03/2027.
const G = '2027-03-26'
const TURNO: Turno = { inizio: '08:00', fine: '16:00', tolleranzaMin: 10 }

let n = 0
const ent = (iso: string, extra: Partial<Timbratura> = {}): Timbratura => ({
  id: `t${++n}`,
  verso: 'entrata',
  avvenutaIl: iso,
  metodo: 'qr',
  scuolaId: 's1',
  annullaId: null,
  soloAnnulla: false,
  ...extra,
})
const dec = (esito: Decisione['esito'], decisaIl: string): Decisione => ({ esito, decisaDa: 'u1', decisaIl })
const conc = (ora: string, dal = G, al = G): Variazione => ({ id: `v${++n}`, tipo: 'entrata_concordata', dal, al, ora })
const assenza = (): Variazione => ({ id: `v${++n}`, tipo: 'assenza', dal: G, al: G, ora: null })

const calcola = (
  timbrature: Timbratura[],
  extra: { variazioni?: Variazione[]; decisioni?: Decisione[]; adesso?: string; giorno?: string } = {},
) =>
  statoGiornata({
    giorno: extra.giorno ?? G,
    turno: TURNO,
    timbrature,
    variazioni: extra.variazioni ?? [],
    decisioni: extra.decisioni ?? [],
    adesso: new Date(extra.adesso ?? '2027-03-26T11:00:00Z'),
  })

describe('statoGiornata', () => {
  it('una decisione presa PRIMA della registrazione dell\u2019entrata valida non conta: torna da decidere', () => {
    const entrata = ent('2027-03-26T07:17:00Z', { registrataIl: '2027-03-26T09:00:00Z' })
    const prima = dec('non_comunicato', '2027-03-26T08:00:00Z')
    expect(calcola([entrata], { decisioni: [prima] }).stato).toBe('ritardo_da_decidere')
    // Una decisione presa dopo la registrazione conta, e tra più decisioni valide vale l\u2019ultima.
    const dopo = dec('comunicato', '2027-03-26T09:30:00Z')
    expect(calcola([entrata], { decisioni: [prima, dopo] }).stato).toBe('ritardo_comunicato')
    // Senza registrazione nota (righe vecchie) vale come prima.
    expect(calcola([ent('2027-03-26T07:17:00Z')], { decisioni: [prima] }).stato).toBe('ritardo_non_comunicato')
  })

  it('una correzione dell\u2019entrata (riga nuova, registrata dopo) supera la decisione già presa', () => {
    const vecchia = ent('2027-03-26T07:17:00Z', { registrataIl: '2027-03-26T07:17:00Z' })
    const nuova = ent('2027-03-26T07:20:00Z', { annullaId: vecchia.id, registrataIl: '2027-03-26T10:00:00Z', metodo: 'manuale' })
    const d = dec('non_comunicato', '2027-03-26T09:00:00Z')
    expect(calcola([vecchia, nuova], { decisioni: [d] }).stato).toBe('ritardo_da_decidere')
  })

  it('08:09:59 è puntuale, 08:10:00 è ritardo da decidere di 10 minuti', () => {
    expect(calcola([ent('2027-03-26T07:09:59Z')]).stato).toBe('puntuale')
    const r = calcola([ent('2027-03-26T07:10:00Z')])
    expect(r.stato).toBe('ritardo_da_decidere')
    expect(r.minutiRitardo).toBe(10)
  })

  it('il ritardo deciso «non comunicato» resta tale, con i minuti', () => {
    const r = calcola([ent('2027-03-26T07:17:00Z')], { decisioni: [dec('non_comunicato', '2027-03-26T08:00:00Z')] })
    expect(r.stato).toBe('ritardo_non_comunicato')
    expect(r.minutiRitardo).toBe(17)
  })

  it('vale l\'ultima decisione, in qualunque ordine arrivino le righe', () => {
    const a = dec('comunicato', '2027-03-26T08:00:00Z')
    const b = dec('non_comunicato', '2027-03-26T09:00:00Z')
    const t = [ent('2027-03-26T07:17:00Z')]
    expect(calcola(t, { decisioni: [a, b] }).stato).toBe('ritardo_non_comunicato')
    expect(calcola(t, { decisioni: [b, a] }).stato).toBe('ritardo_non_comunicato')
    expect(calcola(t, { decisioni: [dec('non_comunicato', '2027-03-26T08:00:00Z'), dec('comunicato', '2027-03-26T09:00:00Z')] }).stato).toBe('ritardo_comunicato')
  })

  it('entrata concordata 09:00: alle 08:55 è comunicato (55 min), alle 09:15 da decidere (75 min)', () => {
    const r1 = calcola([ent('2027-03-26T07:55:00Z')], { variazioni: [conc('09:00')] })
    expect(r1.stato).toBe('ritardo_comunicato')
    expect(r1.minutiRitardo).toBe(55)
    expect(r1.oraAttesa).toBe('09:00')
    const r2 = calcola([ent('2027-03-26T08:15:00Z')], { variazioni: [conc('09:00')] })
    expect(r2.stato).toBe('ritardo_da_decidere')
    expect(r2.minutiRitardo).toBe(75)
  })

  it('l\'ora concordata accetta anche HH:MM:SS (come arriva dal database)', () => {
    expect(calcola([ent('2027-03-26T07:55:00Z')], { variazioni: [conc('09:00:00')] }).stato).toBe('ritardo_comunicato')
  })

  it('una decisione esplicita prevale sull\'entrata concordata', () => {
    const r = calcola([ent('2027-03-26T07:55:00Z')], {
      variazioni: [conc('09:00')],
      decisioni: [dec('non_comunicato', '2027-03-26T09:00:00Z')],
    })
    expect(r.stato).toBe('ritardo_non_comunicato')
    expect(r.minutiRitardo).toBe(55)
  })

  it('senza timbrature: in attesa alle 08:09, non timbrato alle 08:10', () => {
    expect(calcola([], { adesso: '2027-03-26T07:09:00Z' }).stato).toBe('in_attesa')
    expect(calcola([], { adesso: '2027-03-26T07:10:00Z' }).stato).toBe('non_timbrato')
  })

  it('senza timbrature con entrata concordata: si aspetta fino a ora concordata + tolleranza', () => {
    const v = { variazioni: [conc('09:00')] }
    expect(calcola([], { ...v, adesso: '2027-03-26T08:09:00Z' }).stato).toBe('in_attesa')
    expect(calcola([], { ...v, adesso: '2027-03-26T08:10:00Z' }).stato).toBe('non_timbrato')
  })

  it('assenza segnata senza timbrature = assente; con timbratura vince la timbratura', () => {
    expect(calcola([], { variazioni: [assenza()] }).stato).toBe('assente')
    expect(calcola([ent('2027-03-26T07:00:00Z')], { variazioni: [assenza()] }).stato).toBe('puntuale')
  })

  it('entrata corretta con una riga che la sostituisce alle 08:20: ritardo da decidere, 20 min', () => {
    const a = ent('2027-03-26T07:00:00Z')
    const b = ent('2027-03-26T07:20:00Z', { annullaId: a.id })
    const r = calcola([a, b])
    expect(r.stato).toBe('ritardo_da_decidere')
    expect(r.minutiRitardo).toBe(20)
  })

  it('entrata annullata con soloAnnulla e nessun\'altra, ore 12:00: non timbrato', () => {
    const a = ent('2027-03-26T07:00:00Z')
    const x = ent('2027-03-26T07:30:00Z', { annullaId: a.id, soloAnnulla: true })
    const r = calcola([a, x], { adesso: '2027-03-26T11:00:00Z' })
    expect(r.stato).toBe('non_timbrato')
    expect(r.entrata).toBeNull()
  })

  it('ora legale: 08:17 del 26/03/2027 (07:17Z) e del 29/03/2027 (06:17Z) sono lo stesso ritardo di 17 minuti', () => {
    const prima = calcola([ent('2027-03-26T07:17:00Z')])
    const dopo = calcola([ent('2027-03-29T06:17:00Z')], { giorno: '2027-03-29', adesso: '2027-03-29T10:00:00Z' })
    expect(prima.stato).toBe('ritardo_da_decidere')
    expect(dopo.stato).toBe(prima.stato)
    expect(prima.minutiRitardo).toBe(17)
    expect(dopo.minutiRitardo).toBe(17)
  })

  it('scarta le timbrature che a Roma cadono in un altro giorno', () => {
    // 23:30Z del 25 = 00:30 del 26 a Roma (conta); 23:30Z del 26 = 00:30 del 27 (non conta).
    const r = calcola([ent('2027-03-26T23:30:00Z', { verso: 'uscita' }), ent('2027-03-25T07:00:00Z')])
    expect(r.entrata).toBeNull()
    expect(r.uscita).toBeNull()
    expect(r.stato).toBe('non_timbrato')
  })

  it('entrata = prima entrata valida, uscita = ultima uscita valida', () => {
    const r = calcola([
      ent('2027-03-26T07:00:00Z'),
      ent('2027-03-26T07:30:00Z'),
      ent('2027-03-26T11:00:00Z', { verso: 'uscita' }),
      ent('2027-03-26T14:55:00Z', { verso: 'uscita' }),
    ])
    expect(r.entrata).toBe('2027-03-26T07:00:00Z')
    expect(r.uscita).toBe('2027-03-26T14:55:00Z')
  })

  it('turno nullo = riposo', () => {
    const r = statoGiornata({ giorno: G, turno: null, timbrature: [], variazioni: [], decisioni: [], adesso: new Date('2027-03-26T11:00:00Z') })
    expect(r.stato).toBe('riposo')
  })
})

describe('timbratureValide', () => {
  it('regge le catene: A sostituita da B, B sostituita da C = resta solo C', () => {
    const a = ent('2027-03-26T07:00:00Z')
    const b = ent('2027-03-26T07:10:00Z', { annullaId: a.id })
    const c = ent('2027-03-26T07:20:00Z', { annullaId: b.id })
    expect(timbratureValide([c, a, b]).map((t) => t.id)).toEqual([c.id])
  })

  it('toglie le righe soloAnnulla e riordina per ora', () => {
    const a = ent('2027-03-26T09:00:00Z')
    const b = ent('2027-03-26T07:00:00Z')
    const x = ent('2027-03-26T10:00:00Z', { annullaId: a.id, soloAnnulla: true })
    expect(timbratureValide([a, x, b]).map((t) => t.id)).toEqual([b.id])
  })
})

describe('turnoDelGiorno', () => {
  const orari: OrarioSede[] = [
    { dal: '2027-01-01', inizio: '08:00:00', fine: '16:00:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 },
    { dal: '2027-03-15', inizio: '08:30', fine: '16:30', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 5 },
  ]

  it('orario di sede cambiato dal giorno 15: il 14 vale 8:00 con 10, il 15 vale 8:30 con 5', () => {
    expect(turnoDelGiorno(orari, [], '2027-03-12')).toEqual({ inizio: '08:00', fine: '16:00', tolleranzaMin: 10 })
    expect(turnoDelGiorno(orari, [], '2027-03-15')).toEqual({ inizio: '08:30', fine: '16:30', tolleranzaMin: 5 })
  })

  it('prima del primo orario e nei giorni non lavorativi = null', () => {
    expect(turnoDelGiorno(orari, [], '2026-12-31')).toBeNull()
    expect(turnoDelGiorno(orari, [], '2027-03-13')).toBeNull() // sabato
    expect(turnoDelGiorno([], [], '2027-03-12')).toBeNull()
  })

  it('eccezione 9-13 dal 15 (lunedì): il 8 vale 8-16, il 15 vale 9-13, tolleranza di sede', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    const ecc: TurnoPersonale[] = [{ giornoSettimana: 1, inizio: '09:00:00', fine: '13:00:00', dal: '2027-03-15', al: null, creatoIl: '2027-01-01T00:00:00Z' }]
    expect(turnoDelGiorno(base, ecc, '2027-03-08')).toEqual({ inizio: '08:00', fine: '16:00', tolleranzaMin: 10 })
    expect(turnoDelGiorno(base, ecc, '2027-03-15')).toEqual({ inizio: '09:00', fine: '13:00', tolleranzaMin: 10 })
    expect(turnoDelGiorno(base, ecc, '2027-03-16')).toEqual({ inizio: '08:00', fine: '16:00', tolleranzaMin: 10 }) // martedì
  })

  it('eccezione con inizio nullo = non lavora; scaduta (al) non vale; vince la più recente', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    const riposo: TurnoPersonale = { giornoSettimana: 1, inizio: null, fine: null, dal: '2027-03-01', al: '2027-03-14', creatoIl: '2027-01-01T00:00:00Z' }
    expect(turnoDelGiorno(base, [riposo], '2027-03-08')).toBeNull()
    expect(turnoDelGiorno(base, [riposo], '2027-03-15')).not.toBeNull()
    const a: TurnoPersonale = { giornoSettimana: 1, inizio: '09:00', fine: '13:00', dal: '2027-03-01', al: null, creatoIl: '2027-01-01T00:00:00Z' }
    const b: TurnoPersonale = { giornoSettimana: 1, inizio: '10:00', fine: '14:00', dal: '2027-03-08', al: null, creatoIl: '2027-01-01T00:00:00Z' }
    expect(turnoDelGiorno(base, [a, b], '2027-03-08')?.inizio).toBe('10:00')
  })

  it('un\'eccezione può far lavorare in un giorno che la sede non copre (sabato)', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    const sab: TurnoPersonale[] = [{ giornoSettimana: 6, inizio: '09:00', fine: '12:00', dal: '2027-01-01', al: null, creatoIl: '2027-01-01T00:00:00Z' }]
    expect(turnoDelGiorno(base, sab, '2027-03-13')).toEqual({ inizio: '09:00', fine: '12:00', tolleranzaMin: 10 })
  })
})

describe('correzioni 1', () => {
  const u = (iso: string) => ent(iso, { verso: 'uscita' })

  it('tolleranza 0: 07:55 e 08:00:00 sono puntuali con 0 minuti; 08:01 è ritardo', () => {
    const t0: Turno = { inizio: '08:00', fine: '16:00', tolleranzaMin: 0 }
    const run = (iso: string) =>
      statoGiornata({ giorno: G, turno: t0, timbrature: [ent(iso)], variazioni: [], decisioni: [], adesso: new Date('2027-03-26T11:00:00Z') })
    expect(run('2027-03-26T06:55:00Z')).toMatchObject({ stato: 'puntuale', minutiRitardo: 0 })
    expect(run('2027-03-26T07:00:00Z')).toMatchObject({ stato: 'puntuale', minutiRitardo: 0 })
    // 08:00:59: il minuto non è ancora finito, la soglia è di un minuto intero (non di un secondo)
    expect(run('2027-03-26T07:00:59Z')).toMatchObject({ stato: 'puntuale', minutiRitardo: 0 })
    expect(run('2027-03-26T07:01:00Z')).toMatchObject({ stato: 'ritardo_da_decidere', minutiRitardo: 1 })
  })

  it('puntuale = 0 minuti di ritardo anche se entra 9 minuti dopo', () => {
    expect(calcola([ent('2027-03-26T07:09:59Z')]).minutiRitardo).toBe(0)
  })

  it('un annullamento datato il giorno dopo annulla l\'entrata del 26', () => {
    const a = ent('2027-03-26T07:30:00Z')
    const x = ent('2027-03-27T07:00:00Z', { annullaId: a.id, soloAnnulla: true })
    const r = calcola([a, x], { adesso: '2027-03-26T11:00:00Z' })
    expect(r.entrata).toBeNull()
    expect(r.stato).toBe('non_timbrato')
  })

  it('due eccezioni con lo stesso dal: vince la più recente per creatoIl, in entrambi gli ordini', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    const vecchia: TurnoPersonale = { giornoSettimana: 1, inizio: '09:00', fine: '13:00', dal: '2027-03-01', al: null, creatoIl: '2027-02-01T10:00:00Z' }
    const nuova: TurnoPersonale = { giornoSettimana: 1, inizio: '10:00', fine: '14:00', dal: '2027-03-01', al: null, creatoIl: '2027-02-02T10:00:00Z' }
    expect(turnoDelGiorno(base, [vecchia, nuova], '2027-03-08')?.inizio).toBe('10:00')
    expect(turnoDelGiorno(base, [nuova, vecchia], '2027-03-08')?.inizio).toBe('10:00')
  })

  it('confine della concordata: 09:09:59 comunicato, 09:10:00 da decidere', () => {
    const v = { variazioni: [conc('09:00')] }
    expect(calcola([ent('2027-03-26T08:09:59Z')], v).stato).toBe('ritardo_comunicato')
    expect(calcola([ent('2027-03-26T08:10:00Z')], v).stato).toBe('ritardo_da_decidere')
  })

  it('eccezione valida nel suo giorno al, non più il lunedì dopo', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    const e: TurnoPersonale[] = [{ giornoSettimana: 1, inizio: '09:00', fine: '13:00', dal: '2027-03-01', al: '2027-03-15', creatoIl: '2027-02-01T00:00:00Z' }]
    expect(turnoDelGiorno(base, e, '2027-03-15')?.inizio).toBe('09:00')
    expect(turnoDelGiorno(base, e, '2027-03-22')?.inizio).toBe('08:00')
  })

  it('ora malformata: RangeError esplicito', () => {
    const base: OrarioSede[] = [{ dal: '2027-01-01', inizio: '8:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranzaMin: 10 }]
    expect(() => turnoDelGiorno(base, [], '2027-03-08')).toThrow(RangeError)
    expect(() => calcola([], { variazioni: [conc('')] })).toThrow(RangeError)
  })

  it('entrata concordata prima dell\'inizio del turno vale come l\'inizio', () => {
    const r = calcola([], { variazioni: [conc('07:00')], adesso: '2027-03-26T07:09:00Z' })
    expect(r.oraAttesa).toBe('08:00')
    expect(r.stato).toBe('in_attesa')
    expect(calcola([], { variazioni: [conc('07:00')], adesso: '2027-03-26T07:10:00Z' }).stato).toBe('non_timbrato')
  })

  it('assenza segnata ma con una sola uscita valida: l\'assenza non conta', () => {
    const v = { variazioni: [assenza()] }
    expect(calcola([u('2027-03-26T10:00:00Z')], { ...v, adesso: '2027-03-26T11:00:00Z' }).stato).toBe('non_timbrato')
    expect(calcola([u('2027-03-26T10:00:00Z')], { ...v, adesso: '2027-03-26T07:05:00Z' }).stato).toBe('in_attesa')
  })

  it('la riga 00:30 del 26 (23:30Z del 25) conta come del 26', () => {
    const r = calcola([ent('2027-03-25T23:30:00Z')])
    expect(r.entrata).toBe('2027-03-25T23:30:00Z')
    expect(r.stato).toBe('puntuale')
  })

  it('più entrate concordate: vale la più tarda', () => {
    const r = calcola([], { variazioni: [conc('09:00'), conc('10:00')], adesso: '2027-03-26T08:00:00Z' })
    expect(r.oraAttesa).toBe('10:00')
  })
})

describe('correzioni 2 · una decisione vale solo per l’entrata su cui è stata presa', () => {
  const reg = (iso: string) => ({ registrataIl: iso })
  const uscita = (iso: string, extra: Partial<Timbratura> = {}) => ent(iso, { verso: 'uscita', ...reg(iso), ...extra })
  // 08:20 (ritardo di 20), uscita 12:00, rientro 13:00; alle 14:00 si decide «comunicato».
  const scenario = () => {
    const e1 = ent('2027-03-26T07:20:00Z', reg('2027-03-26T07:20:00Z'))
    const u = uscita('2027-03-26T11:00:00Z')
    const e3 = ent('2027-03-26T12:00:00Z', reg('2027-03-26T12:00:00Z'))
    return { e1, u, e3, d: dec('comunicato', '2027-03-26T13:00:00Z') }
  }

  it('la decisione presa su 20 minuti vale finché l’entrata è quella', () => {
    const { e1, u, e3, d } = scenario()
    const r = calcola([e1, u, e3], { decisioni: [d] })
    expect(r).toMatchObject({ stato: 'ritardo_comunicato', minutiRitardo: 20 })
  })

  it('annullata l’entrata delle 8:20 la decisione NON copre i 300 minuti dell’entrata delle 13:00: torna da decidere', () => {
    const { e1, u, e3, d } = scenario()
    const annullo = ent('2027-03-26T07:20:00Z', { annullaId: e1.id, soloAnnulla: true, ...reg('2027-03-26T14:00:00Z') })
    const r = calcola([e1, u, e3, annullo], { decisioni: [d] })
    expect(r).toMatchObject({ stato: 'ritardo_da_decidere', minutiRitardo: 300 })
    expect(decisioneInVigore([d], [e1, u, e3, annullo], G)).toBeNull()
  })

  it('un’uscita o un rientro registrati DOPO la decisione la lasciano valida', () => {
    const { e1, u, e3, d } = scenario()
    const uscitaSera = uscita('2027-03-26T15:00:00Z') // 16:00 Roma, dopo la decisione
    const rientro = ent('2027-03-26T15:30:00Z', reg('2027-03-26T15:30:00Z'))
    expect(calcola([e1, u, e3, uscitaSera, rientro], { decisioni: [d] }).stato).toBe('ritardo_comunicato')
  })

  it('la correzione di un’uscita (registrata dopo la decisione) la lascia valida', () => {
    const { e1, u, e3, d } = scenario()
    const corretta = uscita('2027-03-26T11:05:00Z', { annullaId: u.id, registrataIl: '2027-03-26T14:00:00Z', metodo: 'manuale' })
    expect(calcola([e1, u, e3, corretta], { decisioni: [d] }).stato).toBe('ritardo_comunicato')
  })

  it('corretta l’entrata (nuova riga registrata dopo) la decisione non vale più; con più decisioni vale l’ultima ancora valida', () => {
    const { e1, d } = scenario()
    const nuova = ent('2027-03-26T07:25:00Z', { annullaId: e1.id, metodo: 'manuale', ...reg('2027-03-26T14:00:00Z') })
    const dopo = dec('non_comunicato', '2027-03-26T15:00:00Z')
    expect(calcola([e1, nuova], { decisioni: [d] }).stato).toBe('ritardo_da_decidere')
    expect(calcola([e1, nuova], { decisioni: [d, dopo] }).stato).toBe('ritardo_non_comunicato')
  })

  it('primaEntrataValida: com’era a un certo momento; le righe senza «registrata il» ci sono sempre', () => {
    const { e1, u, e3 } = scenario()
    const annullo = ent('2027-03-26T07:20:00Z', { annullaId: e1.id, soloAnnulla: true, ...reg('2027-03-26T14:00:00Z') })
    const tutte = [e1, u, e3, annullo]
    expect(primaEntrataValida(tutte, G, '2027-03-26T13:00:00Z')?.id).toBe(e1.id)
    expect(primaEntrataValida(tutte, G)?.id).toBe(e3.id)
    const vecchia = ent('2027-03-26T07:20:00Z')
    expect(primaEntrataValida([vecchia], G, '2027-03-26T08:00:00Z')?.id).toBe(vecchia.id)
  })
})
