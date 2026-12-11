import { describe, expect, it } from 'vitest'
import {
  GIORNI_MASSIMI_PROGRAMMAZIONE,
  cifreRomaDaIstante,
  istanteProgrammato,
  orarioProposto,
} from '@/lib/gallery/orario-programmato'
import { istanteDaLocale } from '@/lib/format/confini-giorno'

const ADESSO = new Date('2026-12-10T10:00:00Z')

describe('istanteProgrammato', () => {
  it('il limite è di 60 giorni', () => {
    expect(GIORNI_MASSIMI_PROGRAMMAZIONE).toBe(60)
  })

  it('un orario valido diventa l\'istante UTC di Roma', () => {
    expect(istanteProgrammato('2026-12-18T16:00', { ammettiPassato: false, adesso: ADESSO }))
      .toEqual({ ok: true, istante: '2026-12-18T15:00:00.000Z' })
  })

  it('la forma sbagliata è FORMATO', () => {
    expect(istanteProgrammato('2026-12-18 16:00', { ammettiPassato: false, adesso: ADESSO }))
      .toEqual({ ok: false, motivo: 'FORMATO' })
    expect(istanteProgrammato('', { ammettiPassato: true, adesso: ADESSO }))
      .toEqual({ ok: false, motivo: 'FORMATO' })
  })

  it('61 giorni avanti è TROPPO_LONTANO, 60 giorni esatti passa', () => {
    // 2026-12-10T10:00Z + 60 giorni = 2027-02-08T10:00Z = 11:00 a Roma (inverno)
    expect(istanteProgrammato('2027-02-08T11:00', { ammettiPassato: false, adesso: ADESSO }))
      .toEqual({ ok: true, istante: '2027-02-08T10:00:00.000Z' })
    expect(istanteProgrammato('2027-02-08T11:01', { ammettiPassato: false, adesso: ADESSO }))
      .toEqual({ ok: false, motivo: 'TROPPO_LONTANO' })
    expect(istanteProgrammato('2027-02-09T11:00', { ammettiPassato: true, adesso: ADESSO }))
      .toEqual({ ok: false, motivo: 'TROPPO_LONTANO' })
  })

  it('un minuto fa: NEL_PASSATO se non ammesso, ok se ammesso', () => {
    // 10:00Z = 11:00 a Roma; un minuto fa = 10:59 a Roma
    expect(istanteProgrammato('2026-12-10T10:59', { ammettiPassato: false, adesso: ADESSO }))
      .toEqual({ ok: false, motivo: 'NEL_PASSATO' })
    expect(istanteProgrammato('2026-12-10T10:59', { ammettiPassato: true, adesso: ADESSO }))
      .toEqual({ ok: true, istante: '2026-12-10T09:59:00.000Z' })
  })

  it('l\'ora che a Roma non esiste usa l\'istante di istanteDaLocale', () => {
    const atteso = istanteDaLocale('2026-03-29T02:30')
    expect(atteso).not.toBeNull()
    expect(istanteProgrammato('2026-03-29T02:30', { ammettiPassato: true, adesso: new Date('2026-03-01T10:00:00Z') }))
      .toEqual({ ok: true, istante: atteso })
  })

  it('senza `adesso` usa l\'orologio vero', () => {
    expect(istanteProgrammato('2000-01-01T10:00', { ammettiPassato: false }))
      .toEqual({ ok: false, motivo: 'NEL_PASSATO' })
  })
})

describe('cifreRomaDaIstante', () => {
  it('rende le cifre di partenza per un orario normale', () => {
    const r = istanteProgrammato('2026-12-18T16:00', { ammettiPassato: false, adesso: ADESSO })
    expect(r.ok && cifreRomaDaIstante(r.istante)).toBe('2026-12-18T16:00')
    const estate = istanteDaLocale('2026-07-15T09:45')!
    expect(cifreRomaDaIstante(estate)).toBe('2026-07-15T09:45')
  })

  it('per l\'ora che non esiste rende quella che esiste davvero', () => {
    expect(cifreRomaDaIstante(istanteDaLocale('2026-03-29T02:30')!)).toBe('2026-03-29T03:30')
  })

  it('un istante non valido rende la stringa vuota', () => {
    expect(cifreRomaDaIstante('non-una-data')).toBe('')
    expect(cifreRomaDaIstante('')).toBe('')
  })
})

describe('orarioProposto', () => {
  it('prima delle 15:00 di Roma: oggi alle 16:00', () => {
    expect(orarioProposto(new Date('2026-12-10T09:00:00Z'))).toBe('2026-12-10T15:00:00.000Z')
  })

  it('dalle 15:00 di Roma in poi: domani alle 16:00', () => {
    expect(orarioProposto(new Date('2026-12-10T15:30:00Z'))).toBe('2026-12-11T15:00:00.000Z')
    // 14:00Z = 15:00 a Roma: il confine è «prima delle 15:00»
    expect(orarioProposto(new Date('2026-12-10T14:00:00Z'))).toBe('2026-12-11T15:00:00.000Z')
    expect(orarioProposto(new Date('2026-12-10T13:59:00Z'))).toBe('2026-12-10T15:00:00.000Z')
  })

  it('a fine mese il giorno dopo cambia mese', () => {
    expect(orarioProposto(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01T15:00:00.000Z')
  })
})
