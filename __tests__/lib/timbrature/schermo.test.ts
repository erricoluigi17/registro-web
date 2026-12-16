// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creaFintoSupabase, type DBFinto } from '../../fixtures/finto-supabase'
import { SEDE_A, SEDE_B, SEDE_C, SEDE_E2E } from '../../fixtures/sedi'
import { codiceSchermo, finestraDi } from '@/lib/timbrature/codice'
import { verificaCodice, valoriSchermo } from '@/lib/timbrature/schermo'

/** Di quale sede è un codice: prima la sede madre, poi le altre accese. */
const ADESSO = new Date('2026-11-10T07:30:07Z')
const regola = (scuola: string, attiva: boolean) => ({
  scuola_id: scuola, attiva, attiva_dal: null, prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: null,
})
const schermo = (scuola: string, segreto: string) => ({ scuola_id: scuola, impronta: `i-${scuola}`, segreto })
const db = (): DBFinto => ({
  timbrature_regole: [regola(SEDE_A, true), regola(SEDE_B, true), regola(SEDE_C, false)],
  timbrature_schermi: [schermo(SEDE_A, 'seg-A'), schermo(SEDE_B, 'seg-B'), schermo(SEDE_C, 'seg-C')],
})
const cli = (d: DBFinto, errori = {}) => creaFintoSupabase(d, [], { errori }) as unknown as SupabaseClient
const qr = (segreto: string, quando = ADESSO) => codiceSchermo(segreto, 'qr', finestraDi(10, quando))
const cifre = (segreto: string) => codiceSchermo(segreto, 'cifre', finestraDi(20, ADESSO))

describe('verificaCodice', () => {
  it('il codice della sede madre è riconosciuto con la sede madre', async () => {
    const r = await verificaCodice(cli(db()), { canale: 'qr', codice: qr('seg-A'), sedeMadre: SEDE_A, adesso: ADESSO })
    expect(r).toEqual({ ok: true, data: { scuolaId: SEDE_A } })
  })

  it('il codice della seconda sede è riconosciuto con la sede giusta', async () => {
    const r = await verificaCodice(cli(db()), { canale: 'qr', codice: qr('seg-B'), sedeMadre: SEDE_A, adesso: ADESSO })
    expect(r).toEqual({ ok: true, data: { scuolaId: SEDE_B } })
    const c = await verificaCodice(cli(db()), { canale: 'cifre', codice: cifre('seg-B'), sedeMadre: SEDE_A, adesso: ADESSO })
    expect(c).toEqual({ ok: true, data: { scuolaId: SEDE_B } })
  })

  it('vale anche il codice appena passato, non quello di due finestre fa', async () => {
    const appenaPassato = qr('seg-A', new Date(ADESSO.getTime() - 10_000))
    const vecchio = qr('seg-A', new Date(ADESSO.getTime() - 20_000))
    expect((await verificaCodice(cli(db()), { canale: 'qr', codice: appenaPassato, sedeMadre: SEDE_A, adesso: ADESSO })).ok).toBe(true)
    const r = await verificaCodice(cli(db()), { canale: 'qr', codice: vecchio, sedeMadre: SEDE_A, adesso: ADESSO })
    expect(r).toEqual({ ok: true, data: null })
  })

  it('una sede spenta non vale, nemmeno se è la sede madre', async () => {
    const spenta = await verificaCodice(cli(db()), { canale: 'qr', codice: qr('seg-C'), sedeMadre: SEDE_A, adesso: ADESSO })
    expect(spenta).toEqual({ ok: true, data: null })
    const madre = await verificaCodice(cli(db()), { canale: 'qr', codice: qr('seg-C'), sedeMadre: SEDE_C, adesso: ADESSO })
    expect(madre).toEqual({ ok: true, data: null })
  })

  it('la sede di prova della CI non vale per un insegnante vero, e viceversa', async () => {
    const d = db()
    d.timbrature_regole.push(regola(SEDE_E2E, true))
    d.timbrature_schermi.push(schermo(SEDE_E2E, 'seg-E'))
    const alVero = await verificaCodice(cli(d), { canale: 'qr', codice: qr('seg-E'), sedeMadre: SEDE_A, adesso: ADESSO })
    expect(alVero).toEqual({ ok: true, data: null })
    const alFinto = await verificaCodice(cli(d), { canale: 'qr', codice: qr('seg-A'), sedeMadre: SEDE_E2E, adesso: ADESSO })
    expect(alFinto).toEqual({ ok: true, data: null })
    const trale = await verificaCodice(cli(d), { canale: 'qr', codice: qr('seg-E'), sedeMadre: SEDE_E2E, adesso: ADESSO })
    expect(trale).toEqual({ ok: true, data: { scuolaId: SEDE_E2E } })
  })

  it('le cifre non valgono sul canale QR e un codice qualunque non vale', async () => {
    expect(await verificaCodice(cli(db()), { canale: 'qr', codice: cifre('seg-A'), sedeMadre: SEDE_A, adesso: ADESSO })).toEqual({ ok: true, data: null })
    expect(await verificaCodice(cli(db()), { canale: 'cifre', codice: '000000', sedeMadre: SEDE_A, adesso: ADESSO })).toEqual({ ok: true, data: null })
  })

  it('tabelle assenti = funzione-assente', async () => {
    const r = await verificaCodice(cli(db(), { timbrature_regole: { code: '42P01', message: 'x' } }), {
      canale: 'qr', codice: 'x', sedeMadre: SEDE_A, adesso: ADESSO,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'funzione-assente' })
  })
})

describe('valoriSchermo', () => {
  it('porta il prefisso del QR e scadenze calcolate sulla finestra attuale', () => {
    const v = valoriSchermo('seg-A', { qrSecondi: 10, cifreSecondi: 20 }, ADESSO)
    expect(v.qr).toBe(`KVT1:${qr('seg-A')}`)
    expect(v.cifre).toBe(cifre('seg-A'))
    expect(v.qrScadeTraMs).toBe(3000)
    expect(v.cifreScadeTraMs).toBe(13000)
    expect(Object.keys(v).sort()).toEqual(['cifre', 'cifreScadeTraMs', 'qr', 'qrScadeTraMs'])
  })
})
