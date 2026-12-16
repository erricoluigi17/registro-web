// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creaFintoSupabase, type DBFinto } from '../../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../../fixtures/sedi'

const h = vi.hoisted(() => ({ errori: [] as Array<{ operazione: string }> }))
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return { ...vero, logErrore: (campi: { operazione: string }) => { h.errori.push(campi) } }
})
import { inProva, leggiGiornate, leggiRegole, personaleSede, type RegoleSede } from '@/lib/timbrature/dati'
import { eResponsabile } from '@/lib/timbrature/accesso'

/**
 * Lettura dei dati delle timbrature su un finto client che filtra e pagina davvero (come PostgREST).
 * Novembre 2026: Roma è a UTC+1, quindi le 7:55 di Roma sono le 06:55 UTC.
 */

const ADESSO = new Date('2026-11-30T12:00:00Z')
const REGOLE: RegoleSede = {
  scuolaId: SEDE_A,
  attiva: true,
  attivaDal: '2026-11-01',
  provaFinoAl: null,
  qrSecondi: 10,
  cifreSecondi: 20,
  responsabileId: 'resp-1',
}
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function docente(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: uid(n),
    nome: `Nome${n}`,
    cognome: `Cognome${String(n).padStart(2, '0')}`,
    scuola_id: SEDE_A,
    ruolo: 'educator',
    creato_il: '2026-01-01T00:00:00Z',
    archiviato_il: null,
    ...extra,
  }
}
function base(): DBFinto {
  return {
    utenti: [docente(1)],
    anagrafica_personale: [],
    timbrature_regole: [],
    timbrature_orari_sede: [
      { scuola_id: SEDE_A, dal: '2026-01-01', inizio: '08:00:00', fine: '16:00:00', giorni: [1, 2, 3, 4, 5], tolleranza_min: 10 },
    ],
    turni_personale: [],
    timbrature_personale: [],
    variazioni_personale: [],
    ritardi_decisioni: [],
    timbrature_chiusure: [],
  }
}
// `maxRighe: 1000` è il `max_rows` di PostgREST: una lettura semplice perde in silenzio ciò che sta oltre.
const cliente = (db: DBFinto, errori = {}) =>
  creaFintoSupabase(db, [], { errori, maxRighe: 1000 }) as unknown as SupabaseClient
beforeEach(() => {
  h.errori = []
})
let seq = 0
const timbra = (utente: string, iso: string, extra: Record<string, unknown> = {}) => ({
  id: `t-${++seq}`,
  utente_id: utente,
  scuola_id: SEDE_A,
  verso: 'entrata',
  avvenuta_il: iso,
  metodo: 'qr',
  annulla_id: null,
  solo_annulla: false,
  ...extra,
})

describe('leggiGiornate', () => {
  it('non perde righe oltre le 1.000 (38 persone, 30 timbrature ciascuna)', async () => {
    const db = base()
    db.utenti = Array.from({ length: 38 }, (_, i) => docente(i + 1))
    for (let i = 1; i <= 38; i++) {
      for (let g = 1; g <= 30; g++) {
        db.timbrature_personale.push(timbra(uid(i), `2026-11-${String(g).padStart(2, '0')}T06:55:00Z`))
      }
    }
    expect(db.timbrature_personale.length).toBe(1140)
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-01', al: '2026-11-30', adesso: ADESSO })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.reduce((n, g) => n + g.timbrature.length, 0)).toBe(1140)
    expect(r.data.filter((g) => g.entrata)).toHaveLength(1140)
  })

  it("una timbratura fatta in un'altra sede conta, e il turno vale nella sede madre", async () => {
    const db = base()
    db.timbrature_personale.push(timbra(uid(1), '2026-11-10T06:55:00Z', { scuola_id: SEDE_B }))
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO })
    expect(r.ok && r.data[0]).toMatchObject({ stato: 'puntuale', minutiRitardo: 0, utenteId: uid(1), giorno: '2026-11-10' })
    expect(r.ok && r.data[0].timbrature[0].scuolaId).toBe(SEDE_B)
  })

  it("i giorni prima di attivaDal e prima della creazione dell'utente non ci sono", async () => {
    const db = base()
    db.utenti = [docente(1, { creato_il: '2026-11-06T09:00:00Z' })]
    const r = await leggiGiornate(cliente(db), {
      regole: { ...REGOLE, attivaDal: '2026-11-03' },
      dal: '2026-11-01',
      al: '2026-11-09',
      adesso: ADESSO,
    })
    expect(r.ok && r.data.map((g) => g.giorno)).toEqual(['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09'])
  })

  it("chi è archiviato a metà mese mostra i giorni fino all'archiviazione, e non oltre", async () => {
    const db = base()
    db.utenti = [docente(1, { archiviato_il: '2026-11-05T10:00:00Z' })]
    db.timbrature_personale.push(timbra(uid(1), '2026-11-03T06:55:00Z'))
    const senza = await personaleSede(cliente(db), SEDE_A)
    expect(senza.ok && senza.data).toEqual([])
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-01', al: '2026-11-30', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => g.giorno)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'])
    expect(r.ok && r.data.find((g) => g.giorno === '2026-11-03')?.stato).toBe('puntuale')
  })

  it('archiviata prima del periodo = fuori; cessata a metà = i giorni dopo non contano', async () => {
    const db = base()
    db.utenti = [docente(1, { archiviato_il: '2026-10-20T10:00:00Z' }), docente(2)]
    db.anagrafica_personale = [{ utente_id: uid(2), cessato_il: '2026-11-04' }]
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-01', al: '2026-11-30', adesso: ADESSO })
    expect(r.ok && new Set(r.data.map((g) => g.utenteId))).toEqual(new Set([uid(2)]))
    expect(r.ok && r.data.at(-1)?.giorno).toBe('2026-11-04')
  })

  it('una chiusura ANNULLATA non toglie il turno: la giornata conta', async () => {
    const db = base()
    db.timbrature_chiusure = [
      { scuola_id: SEDE_A, dal: '2026-11-10', al: '2026-11-10', annullata_da: uid(9), annullata_il: '2026-11-10T09:00:00Z' },
      { scuola_id: SEDE_A, dal: '2026-11-11', al: '2026-11-11', annullata_da: null, annullata_il: null },
    ]
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-11', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => [g.giorno, g.chiusura, g.stato])).toEqual([
      ['2026-11-10', false, 'non_timbrato'],
      ['2026-11-11', true, 'riposo'],
    ])
  })

  it('a sede spenta i giorni si leggono fino a spenta_dal incluso, e non oltre', async () => {
    const regole = { ...REGOLE, attiva: false, spentaDal: '2026-11-12' }
    const r = await leggiGiornate(cliente(base()), { regole, dal: '2026-11-10', al: '2026-11-16', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => g.giorno)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12'])
  })

  it('una decisione presa prima della registrazione dell\u2019entrata valida non conta', async () => {
    const db = base()
    db.timbrature_personale.push(timbra(uid(1), '2026-11-10T07:20:00Z', { registrata_il: '2026-11-10T09:00:00Z' }))
    db.ritardi_decisioni = [
      { id: 'd1', utente_id: uid(1), giorno: '2026-11-10', esito: 'non_comunicato', decisa_da: uid(9), decisa_il: '2026-11-10T08:00:00Z' },
    ]
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO })
    expect(r.ok && r.data[0]).toMatchObject({ stato: 'ritardo_da_decidere', decisione: null })
  })

  it('una chiusura toglie il turno: giorno di riposo, mai «non timbrato»', async () => {
    const db = base()
    db.timbrature_chiusure = [{ scuola_id: SEDE_A, dal: '2026-11-10', al: '2026-11-11' }]
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-12', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => [g.giorno, g.chiusura, g.turno === null, g.stato])).toEqual([
      ['2026-11-10', true, true, 'riposo'],
      ['2026-11-11', true, true, 'riposo'],
      ['2026-11-12', false, false, 'non_timbrato'],
    ])
  })

  it("giorni di prova: inProva vero finché c'è la data di fine, dal giorno dopo no", async () => {
    const db = base()
    const prova = { ...REGOLE, provaFinoAl: '2026-11-10' }
    const r = await leggiGiornate(cliente(db), { regole: prova, dal: '2026-11-10', al: '2026-11-11', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => g.inProva)).toEqual([true, false])
    expect(inProva({ ...REGOLE, provaFinoAl: null }, '2030-01-01')).toBe(true)
  })

  it('applica correzioni e decisioni; il campo timbrature porta solo le valide', async () => {
    const db = base()
    db.timbrature_personale.push(
      timbra(uid(1), '2026-11-10T07:30:00Z', { id: 'errata' }),
      timbra(uid(1), '2026-11-10T07:20:00Z', { id: 'giusta', annulla_id: 'errata', metodo: 'manuale' }),
    )
    db.ritardi_decisioni = [
      { id: 'd1', utente_id: uid(1), giorno: '2026-11-10', esito: 'comunicato', decisa_da: uid(9), decisa_il: '2026-11-10T08:00:00Z' },
    ]
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO })
    expect(r.ok && r.data[0].timbrature.map((t) => t.id)).toEqual(['giusta'])
    expect(r.ok && r.data[0]).toMatchObject({ stato: 'ritardo_comunicato', minutiRitardo: 20 })
    expect(r.ok && r.data[0].decisione?.esito).toBe('comunicato')
  })

  it('con utenteIds legge solo quelle persone', async () => {
    const db = base()
    db.utenti = [docente(1), docente(2)]
    const r = await leggiGiornate(cliente(db), {
      regole: REGOLE,
      dal: '2026-11-10',
      al: '2026-11-10',
      utenteIds: [uid(2)],
      adesso: ADESSO,
    })
    expect(r.ok && r.data.map((g) => g.utenteId)).toEqual([uid(2)])
  })

  it("tabelle assenti = funzione-assente, mai un'eccezione", async () => {
    const db = base()
    const intervallo = { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO }
    const r = await leggiGiornate(cliente(db, { timbrature_orari_sede: { code: '42P01', message: 'x' } }), intervallo)
    expect(r).toMatchObject({ ok: false, motivo: 'funzione-assente' })
    const r2 = await leggiGiornate(cliente(db, { timbrature_personale: { code: 'PGRST205', message: 'x' } }), intervallo)
    expect(r2).toMatchObject({ ok: false, motivo: 'funzione-assente' })
  })

  it("un'ora malformata nel database è un Esito di errore, non un'eccezione", async () => {
    const db = base()
    db.timbrature_orari_sede[0].inizio = 'otto'
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO })
    expect(r).toMatchObject({ ok: false, motivo: 'errore' })
  })

  it('un errore qualunque è «errore», non «funzione assente»', async () => {
    const r = await leggiGiornate(cliente(base(), { timbrature_personale: { code: '57014', message: 'timeout' } }), {
      regole: REGOLE,
      dal: '2026-11-10',
      al: '2026-11-10',
      adesso: ADESSO,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'errore' })
  })
})

describe('leggiRegole e accesso', () => {
  it('legge le regole e le traduce; tabella assente = funzione-assente', async () => {
    const db = base()
    db.timbrature_regole = [
      { scuola_id: SEDE_A, attiva: true, attiva_dal: '2026-11-01', prova_fino_al: null, qr_secondi: 10, cifre_secondi: 20, responsabile_id: 'resp-1' },
      { scuola_id: SEDE_B, attiva: false, attiva_dal: null, prova_fino_al: null, qr_secondi: 15, cifre_secondi: 30, responsabile_id: null },
    ]
    const tutte = await leggiRegole(cliente(db))
    expect(tutte.ok && tutte.data).toHaveLength(2)
    const una = await leggiRegole(cliente(db), [SEDE_B])
    expect(una.ok && una.data[0]).toMatchObject({ scuolaId: SEDE_B, attiva: false, qrSecondi: 15, cifreSecondi: 30, responsabileId: null })
    const assente = await leggiRegole(cliente(db, { timbrature_regole: { code: 'PGRST205', message: 'x' } }))
    expect(assente).toMatchObject({ ok: false, motivo: 'funzione-assente' })
  })

  it('solo il responsabile indicato lo è', () => {
    expect(eResponsabile(REGOLE, 'resp-1')).toBe(true)
    expect(eResponsabile(REGOLE, 'altro')).toBe(false)
    expect(eResponsabile({ ...REGOLE, responsabileId: null }, 'resp-1')).toBe(false)
  })
})

describe('correzioni del controllo (1)', () => {
  it('turni_personale si legge a blocchi: un turno oltre la millesima riga conta ancora', async () => {
    const db = base()
    db.utenti = Array.from({ length: 38 }, (_, i) => docente(i + 1))
    // 1.140 righe di riempimento (sabato, che non entra nel giorno provato) e UNA riga decisiva, ultima per id.
    for (let i = 0; i < 1140; i++) {
      db.turni_personale.push({
        id: `a-${String(i).padStart(5, '0')}`, utente_id: uid((i % 37) + 1), scuola_id: SEDE_A, giorno_settimana: 6,
        inizio: '09:00:00', fine: '12:00:00', dal: '2026-01-01', al: null, creato_il: '2026-01-01T00:00:00Z',
      })
    }
    db.turni_personale.push({
      id: 'z-ultima', utente_id: uid(38), scuola_id: SEDE_A, giorno_settimana: 2,
      inizio: null, fine: null, dal: '2026-01-01', al: null, creato_il: '2026-01-02T00:00:00Z',
    })
    const r = await leggiGiornate(cliente(db), {
      regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO,
    })
    // Martedì a riposo per eccezione personale: non «non timbrato».
    expect(r.ok && r.data.find((g) => g.utenteId === uid(38))).toMatchObject({ stato: 'riposo', turno: null })
  })

  it('un turno già finito prima dell\'intervallo non si applica', async () => {
    const db = base()
    db.turni_personale.push({
      id: 'v1', utente_id: uid(1), scuola_id: SEDE_A, giorno_settimana: 2, inizio: null, fine: null,
      dal: '2026-01-01', al: '2026-10-31', creato_il: '2026-01-01T00:00:00Z',
    })
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-10', adesso: ADESSO })
    expect(r.ok && r.data[0].stato).toBe('non_timbrato')
  })

  it('una colonna o tabella mancante su tabelle già esistenti è un guasto: errore e log, mai «funzione assente»', async () => {
    for (const tabella of ['utenti', 'anagrafica_personale']) {
      h.errori = []
      const r = await personaleSede(cliente(base(), { [tabella]: { code: tabella === 'utenti' ? '42703' : 'PGRST205', message: 'x' } }), SEDE_A, {
        dal: '2026-11-01', al: '2026-11-30',
      })
      expect(r).toMatchObject({ ok: false, motivo: 'errore' })
      expect(h.errori.map((e) => e.operazione)).toContain(`timbrature/personaleSede:${tabella}`)
    }
  })

  it('attivaDal nullo: nessun giorno conta nei totali', async () => {
    const r = await leggiGiornate(cliente(base()), {
      regole: { ...REGOLE, attivaDal: null, provaFinoAl: '2026-01-01' }, dal: '2026-11-10', al: '2026-11-11', adesso: ADESSO,
    })
    expect(r.ok && r.data.map((g) => g.inProva)).toEqual([true, true])
    expect(inProva({ ...REGOLE, attivaDal: null, provaFinoAl: '2026-01-01' }, '2030-01-01')).toBe(true)
  })

  it('un intervallo troppo lungo è un errore, non una lista troncata in silenzio', async () => {
    const db = base()
    db.utenti = [docente(1, { creato_il: '2023-01-01T00:00:00Z' })]
    const r = await leggiGiornate(cliente(db), {
      regole: { ...REGOLE, attivaDal: '2024-01-01' }, dal: '2024-01-01', al: '2026-11-30', adesso: ADESSO,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'errore' })
  })

  it('senza periodo, personaleSede esclude chi ha già cessato', async () => {
    const db = base()
    db.utenti = [docente(1), docente(2)]
    db.anagrafica_personale = [{ utente_id: uid(1), cessato_il: '2026-10-01' }]
    const r = await personaleSede(cliente(db), SEDE_A)
    expect(r.ok && r.data.map((x) => x.utenteId)).toEqual([uid(2)])
  })

  it('senza periodo, una cessazione FUTURA (o di oggi) non esclude: la persona è ancora in servizio', async () => {
    const db = base()
    db.utenti = [docente(1), docente(2), docente(3)]
    db.anagrafica_personale = [
      { utente_id: uid(1), cessato_il: '2026-12-31' }, // futura
      { utente_id: uid(2), cessato_il: '2026-11-30' }, // oggi: ancora in servizio fino a fine giornata
      { utente_id: uid(3), cessato_il: '2026-11-29' }, // ieri: cessata
    ]
    const r = await personaleSede(cliente(db), SEDE_A, undefined, ADESSO)
    expect(r.ok && r.data.map((x) => x.utenteId).sort()).toEqual([uid(1), uid(2)].sort())
  })

  it('a mezzanotte di Roma ogni timbratura va nel suo giorno', async () => {
    const db = base()
    db.timbrature_personale.push(
      timbra(uid(1), '2026-11-10T22:59:59.000Z', { verso: 'uscita' }), // 23:59:59 del 10 a Roma
      timbra(uid(1), '2026-11-10T23:00:00.000Z'), // 00:00:00 dell'11 a Roma
    )
    const r = await leggiGiornate(cliente(db), { regole: REGOLE, dal: '2026-11-10', al: '2026-11-11', adesso: ADESSO })
    expect(r.ok && r.data.map((g) => [g.giorno, g.timbrature.map((t) => t.verso)])).toEqual([
      ['2026-11-10', ['uscita']],
      ['2026-11-11', ['entrata']],
    ])
  })

  it('il 28/03/2027 (cambio all\'ora legale) 00:30 e 23:30 stanno nel giorno 28, non nei vicini', async () => {
    const db = base()
    db.timbrature_orari_sede[0].dal = '2027-01-01'
    db.timbrature_personale.push(
      timbra(uid(1), '2027-03-27T23:30:00.000Z'), // 00:30 del 28 (CET, UTC+1)
      timbra(uid(1), '2027-03-28T21:30:00.000Z', { verso: 'uscita' }), // 23:30 del 28 (CEST, UTC+2)
      timbra(uid(1), '2027-03-27T22:30:00.000Z', { verso: 'uscita' }), // 23:30 del 27
      timbra(uid(1), '2027-03-28T22:30:00.000Z'), // 00:30 del 29
    )
    const r = await leggiGiornate(cliente(db), {
      regole: { ...REGOLE, attivaDal: '2027-01-01' }, dal: '2027-03-27', al: '2027-03-29', adesso: new Date('2027-04-05T12:00:00Z'),
    })
    expect(r.ok && r.data.map((g) => [g.giorno, g.timbrature.length])).toEqual([
      ['2027-03-27', 1],
      ['2027-03-28', 2],
      ['2027-03-29', 1],
    ])
    expect(r.ok && r.data[1].timbrature.map((t) => t.verso)).toEqual(['entrata', 'uscita'])
  })
})
