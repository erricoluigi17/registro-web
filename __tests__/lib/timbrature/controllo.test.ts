import { beforeEach, describe, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => ({ ...log, EVENTI_PERSISTITI: new Set(['cron']) }))

const notifiche = vi.hoisted(() => ({ notificaEvento: vi.fn<(...a: unknown[]) => Promise<void>>() }))
vi.mock('@/lib/notifiche/triggers', () => notifiche)

const config = vi.hoisted(() => ({ isNotificaAbilitata: vi.fn<(...a: unknown[]) => Promise<boolean>>() }))
vi.mock('@/lib/notifiche/config', () => config)

const staff = vi.hoisted(() => ({ staffScuola: vi.fn<(...a: unknown[]) => Promise<string[]>>() }))
vi.mock('@/lib/notifiche/destinatari', () => staff)

const dati = vi.hoisted(() => ({ leggiRegole: vi.fn(), leggiGiornate: vi.fn() }))
vi.mock('@/lib/timbrature/dati', async (importOriginale) => ({
  ...(await importOriginale<typeof import('@/lib/timbrature/dati')>()),
  leggiRegole: (...a: unknown[]) => dati.leggiRegole(...a),
  leggiGiornate: (...a: unknown[]) => dati.leggiGiornate(...a),
}))

const lettura = vi.hoisted(() => ({ responsabileInCarica: vi.fn<(...a: unknown[]) => Promise<unknown>>() }))
vi.mock('@/lib/timbrature/lettura-admin', async (importOriginale) => ({
  ...(await importOriginale<typeof import('@/lib/timbrature/lettura-admin')>()),
  responsabileInCarica: (...a: unknown[]) => lettura.responsabileInCarica(...a),
}))

import { decidiMessaggi, eseguiControlloTimbrature, type StatoSchermo } from '@/lib/timbrature/controllo'
import type { GiornataPersona, RegoleSede } from '@/lib/timbrature/dati'

// Lunedì 14 dicembre 2026, ora solare: Roma = UTC+1.
const GIORNO = '2026-12-14'
const SEDE = '11111111-1111-4111-8111-111111111111'
const RESP = '22222222-2222-4222-8222-222222222222'
const SEGR = '33333333-3333-4333-8333-333333333333'
const ora = (hhmm: string) => new Date(`${GIORNO}T${String((Number(hhmm.slice(0, 2)) + 23) % 24).padStart(2, '0')}:${hhmm.slice(3)}:00Z`)
const istante = (hhmm: string) => ora(hhmm).toISOString()

const regole: RegoleSede = {
  scuolaId: SEDE, attiva: true, attivaDal: '2026-12-01', provaFinoAl: null, qrSecondi: 10, cifreSecondi: 20, responsabileId: RESP,
}

function persona(n: number, o: Partial<GiornataPersona> = {}): GiornataPersona {
  return {
    utenteId: `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`,
    giorno: GIORNO,
    inProva: false,
    chiusura: false,
    turno: { inizio: '08:00', fine: '16:00', tolleranzaMin: 10 },
    timbrature: [],
    variazione: null,
    decisione: null,
    stato: 'non_timbrato',
    minutiRitardo: 0,
    oraAttesa: '08:00',
    entrata: null,
    uscita: null,
    ...o,
  }
}
const gruppo = (k: number, o: Partial<GiornataPersona> = {}) => Array.from({ length: k }, (_, i) => persona(i + 1, o))
const decidi = (giornate: GiornataPersona[], alle: string, schermo: StatoSchermo | null = { vistoIl: istante(alle) }) =>
  decidiMessaggi({ regole, sedeNome: 'Kidville Aversa', giornate, schermo, adesso: ora(alle) })
const tipi = (m: { tipo: string }[]) => m.map((x) => x.tipo)

// Due su cinque hanno già timbrato: restano tre senza entrata, ma non «nessuna ha timbrato».
const cinque = () => [
  ...gruppo(2, { stato: 'puntuale', entrata: istante('07:58') }).map((g, i) => ({ ...g, utenteId: `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, '0')}` })),
  persona(3), persona(4), persona(5),
]

describe('decidiMessaggi · le entrate', () => {

  it('alle 08:04 niente', () => {
    expect(decidi(cinque(), '08:04')).toEqual([])
  })

  it('alle 08:05 il promemoria va solo a chi non ha timbrato, uno a testa', () => {
    const m = decidi(cinque(), '08:05')
    expect(tipi(m)).toEqual(['timbrature_promemoria', 'timbrature_promemoria', 'timbrature_promemoria'])
    expect(m.every((x) => x.destinatari === 'insegnante' && x.utenteId)).toBe(true)
    expect(new Set(m.map((x) => x.utenteId)).size).toBe(3)
    expect(m[0].titolo).toBe('Ricordati di timbrare l’entrata')
  })

  it('alle 08:10 un solo avviso allo staff col NUMERO e la sede, e il link con sede e giorno', () => {
    const m = decidi(cinque(), '08:10').filter((x) => x.tipo === 'timbrature_non_timbrate')
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({
      destinatari: 'staff',
      titolo: '3 insegnanti non hanno ancora timbrato · Aversa',
      link: `/admin/timbrature?sede=${SEDE}&giorno=${GIORNO}`,
      momento: '08:00',
    })
  })

  it('con una sola persona il testo è al singolare', () => {
    const m = decidi([persona(1), ...gruppo(2, { stato: 'puntuale', entrata: istante('07:55') }).map((g, i) => ({ ...g, utenteId: `cccccccc-0000-4000-8000-${String(i).padStart(12, '0')}` }))], '08:10')
    expect(m.find((x) => x.tipo === 'timbrature_non_timbrate')?.titolo).toBe('1 insegnante non ha ancora timbrato · Aversa')
  })

  it('giro saltato e ripreso alle 08:15: l’avviso parte lo stesso (è dentro i 60 minuti)', () => {
    expect(tipi(decidi(cinque(), '08:15'))).toContain('timbrature_non_timbrate')
  })

  it('un’ora dopo il suo momento il messaggio non parte più: sede accesa alle 14, niente avvisi delle 8', () => {
    expect(decidi(cinque(), '09:10')).toEqual([])
    expect(decidi(cinque(), '14:00')).toEqual([])
  })

  it('se le persone senza timbratura diventano zero prima del giro, niente avviso', () => {
    const tutte = gruppo(5, { stato: 'puntuale', entrata: istante('07:58') })
    expect(decidi(tutte, '08:10')).toEqual([])
  })

  it('nessuna timbratura con 3 attese: niente promemoria alle 08:05 e UN avviso solo alle 08:10', () => {
    expect(decidi(gruppo(3), '08:05')).toEqual([])
    const m = decidi(gruppo(38), '08:10')
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ tipo: 'timbrature_nessuna', destinatari: 'staff', titolo: 'Nessuna timbratura ad Aversa: sede chiusa o problema?' })
    expect(m[0].corpo).toContain('38')
  })

  it('«ad» solo davanti a una vocale: a Cesa', () => {
    const m = decidiMessaggi({ regole, sedeNome: 'Kidville Cesa', giornate: gruppo(3), schermo: { vistoIl: istante('08:09') }, adesso: ora('08:10') })
    expect(m[0].titolo).toBe('Nessuna timbratura a Cesa: sede chiusa o problema?')
  })

  it('con 2 sole attese e nessuna timbrata non è «nessuna»: promemoria e avviso normali', () => {
    expect(tipi(decidi(gruppo(2), '08:05'))).toEqual(['timbrature_promemoria', 'timbrature_promemoria'])
    expect(tipi(decidi(gruppo(2), '08:10'))).toContain('timbrature_non_timbrate')
  })

  it('«nessuna» non cambia se qualcuna arriva dopo il momento dell’avviso (giro ripreso più tardi)', () => {
    const tardi = [persona(1, { stato: 'ritardo_da_decidere', entrata: istante('08:12') }), ...gruppo(3).slice(1).map((g) => g), persona(9)]
    // 3 attese a quell'ora: due senza entrata + una arrivata alle 08:12 + una senza → nessuna timbrata fino alle 08:10
    const m = decidi(tardi, '08:15')
    expect(tipi(m)).toEqual(['timbrature_nessuna'])
  })

  it('giorno di chiusura: niente, nemmeno con 38 persone', () => {
    expect(decidi(gruppo(38, { chiusura: true, turno: null, stato: 'riposo', oraAttesa: null }), '08:10')).toEqual([])
  })

  it('assente: nessun promemoria e nessun avviso', () => {
    const assenti = gruppo(2, { stato: 'assente' })
    expect(decidi(assenti, '08:05')).toEqual([])
    expect(decidi(assenti, '08:10')).toEqual([])
  })

  it('riposo (giorno in cui non lavora): niente', () => {
    expect(decidi(gruppo(2, { stato: 'riposo', turno: null, oraAttesa: null }), '08:10')).toEqual([])
  })

  it('sede non accesa: niente', () => {
    const spenta = decidiMessaggi({ regole: { ...regole, attiva: false }, sedeNome: 'Kidville Aversa', giornate: gruppo(2), schermo: { vistoIl: istante('08:09') }, adesso: ora('08:10') })
    expect(spenta).toEqual([])
  })

  it('entrata concordata alle 9: niente alle 08:10, promemoria alle 09:05, avviso alle 09:10', () => {
    const concordata = [persona(1, { oraAttesa: '09:00' }), ...gruppo(3, { stato: 'puntuale', entrata: istante('07:58') }).map((g, i) => ({ ...g, utenteId: `dddddddd-0000-4000-8000-${String(i).padStart(12, '0')}` }))]
    expect(decidi(concordata, '08:10')).toEqual([])
    expect(tipi(decidi(concordata, '09:05'))).toEqual(['timbrature_promemoria'])
    const m = decidi(concordata, '09:10')
    expect(m.find((x) => x.tipo === 'timbrature_non_timbrate')).toMatchObject({ momento: '09:00', titolo: '1 insegnante non ha ancora timbrato · Aversa' })
  })

  it('nessun nome né identificativo di persona nel titolo e nel corpo', () => {
    const tutti = [...decidi(cinque(), '08:10'), ...decidi(cinque(), '08:05'), ...decidi(gruppo(38), '08:10'), ...decidi(gruppo(3), '07:50', null)]
    for (const m of tutti) {
      expect(`${m.titolo} ${m.corpo}`).not.toMatch(/aaaaaaaa|bbbbbbbb|[0-9a-f]{8}-[0-9a-f]{4}/)
    }
  })
})

describe('decidiMessaggi · correzioni 1', () => {
  it('il corpo dice «Attesa» con una persona e «Attese» con più persone', () => {
    const una = decidi([persona(1), ...gruppo(2, { stato: 'puntuale', entrata: istante('07:55') }).map((g, i) => ({ ...g, utenteId: `eeeeeeee-0000-4000-8000-${String(i).padStart(12, '0')}` }))], '08:10')
    expect(una.find((x) => x.tipo === 'timbrature_non_timbrate')?.corpo).toMatch(/^Attesa alle 08:00\./)
    const piu = decidi(cinque(), '08:10')
    expect(piu.find((x) => x.tipo === 'timbrature_non_timbrate')?.corpo).toMatch(/^Attese alle 08:00\./)
  })

  it('«nessuna timbratura» solo se in TUTTA la sede nessuno ha timbrato: chi attacca alle 7:30 e ha timbrato esclude l’avviso', () => {
    const presto = persona(9, { oraAttesa: '07:30', turno: { inizio: '07:30', fine: '15:30', tolleranzaMin: 10 }, stato: 'puntuale', entrata: istante('07:28') })
    const tutte = [presto, ...gruppo(3)]
    expect(tipi(decidi(tutte, '08:05'))).toEqual(['timbrature_promemoria', 'timbrature_promemoria', 'timbrature_promemoria'])
    const m = decidi(tutte, '08:10')
    expect(tipi(m)).toContain('timbrature_non_timbrate')
    expect(tipi(m)).not.toContain('timbrature_nessuna')
    expect(m.find((x) => x.tipo === 'timbrature_non_timbrate')?.titolo).toBe('3 insegnanti non hanno ancora timbrato · Aversa')
  })

  it('schermo spento dalla sera prima: UN avviso per tutta la giornata (stessa chiave a ogni giro)', () => {
    const sera = { vistoIl: '2026-12-13T16:00:00.000Z' }
    const momenti = ['07:45', '08:10', '09:10', '10:30', '15:00'].map((h) => decidi(gruppo(3), h, sera)[0].momento)
    expect(new Set(momenti).size).toBe(1)
    expect(momenti[0]).toBe('s2026-12-13T16:00:00.000Z')
  })

  it('si riaccende alle 9 e si rispegne alle 11: un SECONDO avviso, con un’altra chiave', () => {
    const primo = decidi(gruppo(3), '08:10', { vistoIl: '2026-12-13T16:00:00.000Z' })[0]
    const secondo = decidi(gruppo(3), '11:10', { vistoIl: istante('10:58') })[0]
    expect(secondo.tipo).toBe('timbrature_schermo_spento')
    expect(secondo.momento).not.toBe(primo.momento)
  })

  it('due cadute nella stessa ora hanno chiavi DIVERSE (la chiave è l’istante esatto: un avviso per spegnimento)', () => {
    const a = decidi(gruppo(3), '08:10', { vistoIl: istante('08:05') })[0]
    const b = decidi(gruppo(3), '08:30', { vistoIl: istante('08:24') })[0]
    expect(a.momento).toBe(`s${istante('08:05')}`)
    expect(b.momento).not.toBe(a.momento)
  })

  it('schermo mai abbinato: chiave fissa per il giorno', () => {
    expect(decidi(gruppo(3), '08:10', null)[0].momento).toBe(decidi(gruppo(3), '12:00', null)[0].momento)
  })

  it('uscita: chi esce alle 12 e rientra alle 13 riceve il promemoria alle 16:15 (conta l’ULTIMA timbratura)', () => {
    const t = (id: string, verso: 'entrata' | 'uscita', hhmm: string) => ({ id, verso, avvenutaIl: istante(hhmm), metodo: 'qr' as const, scuolaId: SEDE, annullaId: null, soloAnnulla: false })
    const rientrata = persona(1, {
      stato: 'puntuale',
      entrata: istante('07:58'),
      uscita: istante('12:00'),
      timbrature: [t('a', 'entrata', '07:58'), t('b', 'uscita', '12:00'), t('c', 'entrata', '13:00')],
    })
    const m = decidi([rientrata], '16:15')
    expect(m).toHaveLength(1)
    expect(m[0].titolo).toBe('Ricordati di timbrare l’uscita')
    const uscita = persona(2, { stato: 'puntuale', entrata: istante('07:58'), uscita: istante('16:02'), timbrature: [t('d', 'entrata', '07:58'), t('e', 'uscita', '16:02')] })
    expect(decidi([uscita], '16:15')).toEqual([])
  })

  it('sede accesa a metà mattina (stesso giorno): niente avvisi per le ore attese prima dell’accensione', () => {
    const accesa = (aggiornataIl: string | null, giorno = GIORNO) =>
      decidiMessaggi({ regole: { ...regole, attivaDal: giorno }, aggiornataIl, sedeNome: 'Kidville Aversa', giornate: cinque(), schermo: { vistoIl: istante('08:24') }, adesso: ora('08:25') })
    expect(accesa(istante('08:20'))).toEqual([])
    // acceso prima del momento del messaggio: parte
    expect(tipi(accesa(istante('08:07')))).toContain('timbrature_non_timbrate')
    // accesa un altro giorno, o informazione assente: vale la finestra dei 60 minuti
    expect(tipi(accesa(istante('08:20'), '2026-12-01'))).toContain('timbrature_non_timbrate')
    expect(tipi(accesa(null))).toContain('timbrature_non_timbrate')
  })

  it('il lunedì dopo il cambio d’ora (29/03/2027, Roma UTC+2): il turno resta alle 8 di Roma', () => {
    const giorno = '2027-03-29'
    const alle = (utc: string) => new Date(`${giorno}T${utc}:00Z`)
    // Due su cinque hanno timbrato alle 07:58 di Roma (05:58 UTC): restano tre senza entrata, ma non «nessuna ha timbrato».
    const g = [
      ...gruppo(2, { stato: 'puntuale', entrata: alle('05:58').toISOString() }).map((x, i) => ({ ...x, utenteId: `ffffffff-0000-4000-8000-${String(i).padStart(12, '0')}` })),
      persona(3), persona(4), persona(5),
    ].map((x) => ({ ...x, giorno }))
    const r = { ...regole, attivaDal: '2027-03-01' }
    const chiama = (utc: string) => decidiMessaggi({ regole: r, sedeNome: 'Kidville Aversa', giornate: g, schermo: { vistoIl: alle(utc).toISOString() }, adesso: alle(utc) })
    expect(chiama('06:04')).toEqual([]) // 08:04 a Roma
    expect(tipi(chiama('06:05'))).toEqual(Array(3).fill('timbrature_promemoria'))
    expect(tipi(chiama('06:10'))).toContain('timbrature_non_timbrate')
    // l'ora solare di prima non conta più: alle 07:05 UTC sono le 09:05 a Roma, e l'avviso delle 08:10 è oltre la finestra
    expect(chiama('07:10')).toEqual([])
  })
})

describe('decidiMessaggi · lo schermo', () => {
  it('schermo mai abbinato dentro la finestra: un avviso e ZERO messaggi sulle persone', () => {
    const m = decidi(gruppo(5), '08:10', null)
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ tipo: 'timbrature_schermo_spento', destinatari: 'staff', titolo: 'Schermo delle timbrature spento · Aversa' })
  })

  it('schermo non visto da più di 3 minuti: avviso; visto da 3 minuti esatti no', () => {
    expect(tipi(decidi(gruppo(5), '08:10', { vistoIl: istante('08:06') }))).toEqual(['timbrature_schermo_spento'])
    expect(tipi(decidi(gruppo(5), '08:10', { vistoIl: istante('08:07') }))).not.toContain('timbrature_schermo_spento')
  })

  it('la finestra comincia 15 minuti prima del primo turno', () => {
    expect(tipi(decidi(gruppo(2), '07:44', null))).toEqual([])
    expect(tipi(decidi(gruppo(2), '07:45', null))).toEqual(['timbrature_schermo_spento'])
  })

  it('la finestra finisce con l’ultimo turno', () => {
    expect(tipi(decidi(gruppo(2, { stato: 'puntuale', entrata: istante('07:55'), uscita: istante('16:00') }), '16:01', null))).toEqual([])
  })

  it('due giri di fila hanno la stessa chiave', () => {
    const a = decidi(gruppo(2), '08:10', null)[0]
    const b = decidi(gruppo(2), '08:15', null)[0]
    expect(a.momento).toBe(b.momento)
  })
})

describe('decidiMessaggi · le uscite', () => {
  const entrata = istante('07:58')
  it('fine turno + 15: promemoria per l’uscita a chi è entrata e non è uscita', () => {
    const uscita = decidi([persona(1, { stato: 'puntuale', entrata })], '16:15')
    expect(uscita).toHaveLength(1)
    expect(uscita[0]).toMatchObject({ tipo: 'timbrature_promemoria', titolo: 'Ricordati di timbrare l’uscita', momento: 'u16:00' })
    expect(decidi([persona(1, { stato: 'puntuale', entrata })], '16:14')).toEqual([])
  })
  it('chi è già uscita non riceve niente; chi non è mai entrata nemmeno il promemoria d’uscita', () => {
    expect(decidi([persona(1, { stato: 'puntuale', entrata, uscita: istante('16:02') })], '16:15')).toEqual([])
    expect(decidi([persona(1)], '16:15')).toEqual([])
  })
})

// ─── la parte che manda ────────────────────────────────────────────────────────

interface Fondale {
  sedi?: unknown
  schermi?: { data?: unknown; error?: unknown }
  /** Le chiavi di deduplica che esistono già in `notifiche`. */
  esistenti?: string[]
  notificheErrore?: unknown
  /** La lunghezza di ogni blocco di chiavi cercato. */
  blocchi?: number[]
  aggiornata?: { data?: unknown; error?: unknown }
  /** Notifiche già accodate (chiave + istante di creazione): le legge sia la ricerca per chiave sia quella dell'avviso recente. */
  inviati?: Array<{ chiave: string; creatoIl: string }>
  /** Errore della lettura «c'è già un avviso di schermo spento recente?». */
  recenteErrore?: unknown
  /** Le ricerche «avviso recente» fatte: filtri applicati, limite inferiore dell'istante e limite di righe. */
  ricerche?: Array<{ utenti: string[]; tipo: string | null; entita: string | null; da: string; limite: number | null }>
}


function dbFinto(o: Fondale = {}) {
  const catena = (esito: { data?: unknown; error?: unknown }) => ({
    select: () => ({ in: () => Promise.resolve({ data: esito.data ?? null, error: esito.error ?? null }) }),
  })
  return {
    from: (t: string) => {
      const ricercaChiavi = (chiavi: string[]) => {
        o.blocchi?.push(chiavi.length)
        return Promise.resolve({
          data: o.notificheErrore ? null : [...(o.esistenti ?? []), ...(o.inviati ?? []).map((x) => x.chiave)].filter((k) => chiavi.includes(k)).map((k) => ({ chiave_dedup: k })),
          error: o.notificheErrore ?? null,
        })
      }
      if (t === 'schools') return catena({ data: o.sedi ?? [{ id: SEDE, nome: 'Kidville Aversa' }] })
      if (t === 'timbrature_schermi') return catena(o.schermi ?? { data: [{ scuola_id: SEDE, visto_il: istante('08:09') }] })
      if (t === 'timbrature_regole') return catena(o.aggiornata ?? { data: [{ scuola_id: SEDE, aggiornata_il: '2026-12-01T10:00:00Z' }] })
      if (t === 'notifiche') {
        return {
          select: () => ({
            // `.in('utente_id', …).eq('tipo', …).eq('entita_id', …).gte('creato_il', …).limit(1)`: i filtri si applicano davvero
            in: (colonna: string, valori: string[]) => {
              if (colonna !== 'utente_id') return ricercaChiavi(valori)
              const f = { utenti: valori, tipo: null as string | null, entita: null as string | null }
              const dopo = {
                eq: (c: string, v: string) => {
                  if (c === 'tipo') f.tipo = v
                  if (c === 'entita_id') f.entita = v
                  return dopo
                },
                gte: (_d: string, da: string) => ({
                  limit: (n: number) => {
                    o.ricerche?.push({ ...f, da, limite: n })
                    // chiave = timbrature:<tipo>:<sede>:<giorno>:<momento, con i due punti>:<utente>
                    const righe = (o.inviati ?? [])
                      .filter((x) => {
                        const pezzi = x.chiave.split(':')
                        return f.utenti.includes(pezzi[pezzi.length - 1]) && pezzi[1] === f.tipo && pezzi[2] === f.entita && x.creatoIl >= da
                      })
                      .slice(0, n)
                    return Promise.resolve({ data: o.recenteErrore ? null : righe.map((x) => ({ chiave_dedup: x.chiave })), error: o.recenteErrore ?? null })
                  },
                }),
              }
              return dopo
            },
          }),
        }
      }
      throw new Error(`tabella inattesa: ${t}`)
    },
  } as never
}

const chiaviDi = () =>
  notifiche.notificaEvento.mock.calls.flatMap((c) => {
    const p = c[1] as { utenteIds: string[]; chiaveDedup: (u: string) => string }
    return p.utenteIds.map((u) => p.chiaveDedup(u))
  })

beforeEach(() => {
  for (const m of [log.logEvento, log.logErrore, config.isNotificaAbilitata, notifiche.notificaEvento, staff.staffScuola, dati.leggiRegole, dati.leggiGiornate, lettura.responsabileInCarica]) m.mockReset()
  lettura.responsabileInCarica.mockResolvedValue({ ok: true, data: RESP })
  notifiche.notificaEvento.mockResolvedValue(undefined)
  config.isNotificaAbilitata.mockResolvedValue(true)
  staff.staffScuola.mockResolvedValue([SEGR, RESP])
  dati.leggiRegole.mockResolvedValue({ ok: true, data: [regole] })
  dati.leggiGiornate.mockResolvedValue({ ok: true, data: [persona(1), persona(2), persona(3, { stato: 'puntuale', entrata: istante('07:58') }), persona(4)] })
})

describe('eseguiControlloTimbrature · schermo spento che cade e torna', () => {
  /** Un giro alle `hhmm`, con lo schermo visto l'ultima volta a `visto`; le notifiche accodate restano in `inviati`, come in `notifiche`. */
  async function giro(inviati: Array<{ chiave: string; creatoIl: string }>, hhmm: string, visto: string | null, extra: Fondale = {}) {
    notifiche.notificaEvento.mockClear()
    const esito = await eseguiControlloTimbrature(
      dbFinto({ ...extra, inviati, schermi: { data: visto ? [{ scuola_id: SEDE, visto_il: istante(visto) }] : [] } }),
      ora(hhmm),
    )
    const spenti = notifiche.notificaEvento.mock.calls.filter((c) => (c[1] as { tipo: string }).tipo === 'timbrature_schermo_spento')
    for (const c of notifiche.notificaEvento.mock.calls) {
      const p = c[1] as { utenteIds: string[]; chiaveDedup: (u: string) => string }
      for (const u of p.utenteIds) inviati.push({ chiave: p.chiaveDedup(u), creatoIl: ora(hhmm).toISOString() })
    }
    return { esito, spenti: spenti.length }
  }
  const ogni5 = (da: string, a: string) => {
    const out: string[] = []
    for (let m = Number(da.slice(0, 2)) * 60 + Number(da.slice(3)); m <= Number(a.slice(0, 2)) * 60 + Number(a.slice(3)); m += 5) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
    return out
  }

  it('cade alle 8:05, torna alle 8:20, ricade alle 8:25 e resta spento: secondo avviso al primo giro dopo le 8:40, poi nessuno fino a mezzogiorno', async () => {
    const inviati: Array<{ chiave: string; creatoIl: string }> = []
    const avvisiPer: Record<string, number> = {}
    for (const h of ogni5('08:10', '12:00')) {
      // visto: fino alle 8:05 e poi dalle 8:20 alle 8:24 (ricaduta alle 8:25): fuori da questi intervalli resta l'ultimo visto
      const visto = h < '08:20' ? '08:05' : '08:24'
      const { spenti } = await giro(inviati, h, visto)
      if (spenti) avvisiPer[h] = spenti
    }
    expect(Object.keys(avvisiPer)).toEqual(['08:10', '08:45'])
  })

  it('4 cadute in 30 minuti: un avviso solo', async () => {
    const inviati: Array<{ chiave: string; creatoIl: string }> = []
    let totale = 0
    for (const [h, visto] of [['08:10', '08:05'], ['08:15', '08:05'], ['08:20', '08:05'], ['08:25', '08:05'], ['08:30', '08:19'], ['08:35', '08:19'], ['08:36', '08:30'], ['08:39', '08:30']] as const) {
      totale += (await giro(inviati, h, visto)).spenti
    }
    expect(totale).toBe(1)
  })

  it('spento dalla sera prima: un avviso in tutta la giornata', async () => {
    const inviati: Array<{ chiave: string; creatoIl: string }> = []
    let totale = 0
    for (const h of ogni5('07:45', '16:00')) {
      notifiche.notificaEvento.mockClear()
      const e = await eseguiControlloTimbrature(dbFinto({ inviati, schermi: { data: [{ scuola_id: SEDE, visto_il: '2026-12-13T16:00:00.000Z' }] } }), ora(h))
      expect(e.ok).toBe(true)
      for (const c of notifiche.notificaEvento.mock.calls) {
        const p = c[1] as { tipo: string; utenteIds: string[]; chiaveDedup: (u: string) => string }
        if (p.tipo === 'timbrature_schermo_spento') totale++
        for (const u of p.utenteIds) inviati.push({ chiave: p.chiaveDedup(u), creatoIl: ora(h).toISOString() })
      }
    }
    expect(totale).toBe(1)
  })

  it('l’avviso recente di un’ALTRA sede non zittisce questa', async () => {
    const altra = '99999999-9999-4999-8999-999999999999'
    const inviati = [{ chiave: `timbrature:timbrature_schermo_spento:${altra}:${GIORNO}:s${istante('08:05')}:${RESP}`, creatoIl: ora('08:08').toISOString() }]
    const { spenti } = await giro(inviati, '08:10', '08:05')
    expect(spenti).toBe(1)
  })

  it('la lettura passa dall’indice sull’utente: staff della sede, tipo, sede (entita_id), istante e limit 1; niente filtro sul giorno', async () => {
    const ricerche: NonNullable<Fondale['ricerche']> = []
    await giro([], '08:10', '08:05', { ricerche })
    expect(ricerche).toHaveLength(1)
    expect(ricerche[0]).toMatchObject({ tipo: 'timbrature_schermo_spento', entita: SEDE, limite: 1 })
    expect([...ricerche[0].utenti].sort()).toEqual([RESP, SEGR].sort())
  })

  it('il tempo si confronta con l’orologio passato, non con quello del database: l’ultimo avviso è di 30 minuti prima di `adesso`', async () => {
    const ricerche: NonNullable<Fondale['ricerche']> = []
    await giro([], '08:10', '08:05', { ricerche })
    expect(ricerche[0].da).toBe(ora('07:40').toISOString())
  })

  it('lettura fallita: l’avviso parte comunque, e resta una riga di log', async () => {
    const { spenti } = await giro([{ chiave: `timbrature:timbrature_schermo_spento:${SEDE}:${GIORNO}:s${istante('08:05')}:${RESP}`, creatoIl: ora('08:08').toISOString() }], '08:10', '08:04', { recenteErrore: { code: 'XX000' } })
    expect(spenti).toBe(1)
    expect(log.logEvento).toHaveBeenCalledWith('cron', 'warn', expect.objectContaining({ esito: 'avviso-schermo-non-letto' }), { code: 'XX000' })
  })
})

describe('eseguiControlloTimbrature', () => {
  it('manda l’avviso allo staff (responsabile e segreteria, una volta sola) con buffer 0 e dice quanti messaggi sono nuovi', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    expect(esito).toEqual({ ok: true, sedi: 1, avvisi: 1, promemoria: 3, nuovi: 4 })
    const chiamate = notifiche.notificaEvento.mock.calls.map((c) => c[1] as Record<string, unknown>)
    const avviso = chiamate.find((c) => c.tipo === 'timbrature_non_timbrate') as Record<string, unknown>
    expect(avviso.utenteIds).toEqual([RESP, SEGR])
    expect(avviso.bufferMin).toBe(0)
    expect(avviso.scuolaId).toBe(SEDE)
    expect(staff.staffScuola).toHaveBeenCalledWith(expect.anything(), SEDE, ['segreteria'])
  })

  it('un responsabile che non è più in direzione NON riceve l’avviso: arriva solo alla segreteria', async () => {
    lettura.responsabileInCarica.mockResolvedValue({ ok: true, data: null })
    staff.staffScuola.mockResolvedValue([SEGR])
    await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    const avviso = notifiche.notificaEvento.mock.calls.map((c) => c[1] as Record<string, unknown>).find((c) => c.tipo === 'timbrature_non_timbrate') as Record<string, unknown>
    expect(avviso.utenteIds).toEqual([SEGR])
  })

  it('la verifica del responsabile fallisce: l’avviso gli arriva comunque e l’errore si registra', async () => {
    lettura.responsabileInCarica.mockResolvedValue({ ok: false, motivo: 'errore', error: { x: 1 } })
    staff.staffScuola.mockResolvedValue([SEGR])
    await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    const avviso = notifiche.notificaEvento.mock.calls.map((c) => c[1] as Record<string, unknown>).find((c) => c.tipo === 'timbrature_non_timbrate') as Record<string, unknown>
    expect(avviso.utenteIds).toEqual([RESP, SEGR])
    expect(log.logErrore).toHaveBeenCalled()
  })

  it('il responsabile che è anche segreteria riceve UNA notifica sola', async () => {
    staff.staffScuola.mockResolvedValue([RESP])
    await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    const avviso = notifiche.notificaEvento.mock.calls.map((c) => c[1] as Record<string, unknown>).find((c) => c.tipo === 'timbrature_non_timbrate') as Record<string, unknown>
    expect(avviso.utenteIds).toEqual([RESP])
  })

  it('secondo giro: le chiavi esistono già, quindi niente di nuovo (nessuna notifica, contatori a zero)', async () => {
    await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    const primo = chiaviDi()
    expect(primo.length).toBeGreaterThan(0)
    expect(new Set(primo).size).toBe(primo.length)
    expect(primo).toContain(`timbrature:timbrature_non_timbrate:${SEDE}:${GIORNO}:08:00:${RESP}`)
    expect(primo).toContain(`timbrature:timbrature_promemoria:${SEDE}:${GIORNO}:08:00:aaaaaaaa-0000-4000-8000-000000000001`)

    notifiche.notificaEvento.mockClear()
    const secondo = await eseguiControlloTimbrature(dbFinto({ esistenti: primo, schermi: { data: [{ scuola_id: SEDE, visto_il: istante('08:14') }] } }), ora('08:15'))
    expect(secondo).toEqual({ ok: true, sedi: 1, avvisi: 0, promemoria: 0, nuovi: 0 })
    expect(notifiche.notificaEvento).not.toHaveBeenCalled()
  })

  it('solo i messaggi davvero nuovi contano: l’avviso c’era già, mancano i promemoria', async () => {
    const esistenti = [`timbrature:timbrature_non_timbrate:${SEDE}:${GIORNO}:08:00:${RESP}`, `timbrature:timbrature_non_timbrate:${SEDE}:${GIORNO}:08:00:${SEGR}`]
    const esito = await eseguiControlloTimbrature(dbFinto({ esistenti }), ora('08:10'))
    expect(esito).toMatchObject({ avvisi: 0, promemoria: 3, nuovi: 3 })
    expect(notifiche.notificaEvento.mock.calls.map((c) => (c[1] as { tipo: string }).tipo)).not.toContain('timbrature_non_timbrate')
  })

  it('un messaggio con un destinatario nuovo (un nuovo segretario) è ancora nuovo', async () => {
    const esistenti = [`timbrature:timbrature_non_timbrate:${SEDE}:${GIORNO}:08:00:${RESP}`]
    const esito = await eseguiControlloTimbrature(dbFinto({ esistenti }), ora('08:10'))
    expect(esito.avvisi).toBe(1)
  })

  it('la lettura delle chiavi fallisce: si registra e si manda lo stesso (il database tiene una riga per chiave)', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto({ notificheErrore: { code: 'XX000' } }), ora('08:10'))
    expect(esito).toMatchObject({ ok: true, nuovi: 4 })
    expect(log.logEvento).toHaveBeenCalledWith('cron', 'warn', expect.objectContaining({ esito: 'chiavi-non-lette' }), expect.anything())
  })

  it('la colonna della chiave manca (database non migrato): tutto è nuovo, senza rumore', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto({ notificheErrore: { code: '42703' } }), ora('08:10'))
    expect(esito.nuovi).toBe(4)
    expect(log.logEvento.mock.calls.filter((c) => c[1] === 'warn' && (c[2] as { esito?: string }).esito === 'chiavi-non-lette')).toHaveLength(0)
  })

  it('un tipo spento dalla sede non conta e non fa partire la push: la sua chiave non nascerebbe mai', async () => {
    config.isNotificaAbilitata.mockImplementation(async (_db, tipo) => tipo !== 'timbrature_promemoria')
    const esito = await eseguiControlloTimbrature(dbFinto(), ora('08:10'))
    expect(esito).toEqual({ ok: true, sedi: 1, avvisi: 1, promemoria: 0, nuovi: 1 })
    expect(notifiche.notificaEvento.mock.calls.map((c) => (c[1] as { tipo: string }).tipo)).toEqual(['timbrature_non_timbrate'])
    expect(config.isNotificaAbilitata).toHaveBeenCalledWith(expect.anything(), 'timbrature_promemoria', SEDE)
  })

  it('tutti i tipi spenti: nessuna notifica, nuovi 0 (la route non spedisce a vuoto a ogni giro)', async () => {
    config.isNotificaAbilitata.mockResolvedValue(false)
    expect(await eseguiControlloTimbrature(dbFinto(), ora('08:10'))).toEqual({ ok: true, sedi: 1, avvisi: 0, promemoria: 0, nuovi: 0 })
    expect(notifiche.notificaEvento).not.toHaveBeenCalled()
  })

  it('le chiavi si cercano a blocchi di al massimo 20', async () => {
    const blocchi: number[] = []
    const molte = [persona(100, { stato: 'puntuale', entrata: istante('07:58') }), ...Array.from({ length: 30 }, (_, i) => persona(i + 1))]
    dati.leggiGiornate.mockResolvedValue({ ok: true, data: molte })
    await eseguiControlloTimbrature(dbFinto({ blocchi }), ora('08:05'))
    expect(blocchi.length).toBeGreaterThan(1)
    expect(Math.max(...blocchi)).toBeLessThanOrEqual(20)
    expect(blocchi.reduce((a, b) => a + b, 0)).toBe(30)
  })

  it('un giro senza niente da dire non chiama la notifica e resta ok', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto(), ora('08:04'))
    expect(esito).toEqual({ ok: true, sedi: 1, avvisi: 0, promemoria: 0, nuovi: 0 })
    expect(notifiche.notificaEvento).not.toHaveBeenCalled()
  })

  it('tabelle assenti (database non migrato): giro vuoto con esito ok, nessun errore', async () => {
    dati.leggiRegole.mockResolvedValue({ ok: false, motivo: 'funzione-assente', error: { code: '42P01' } })
    expect(await eseguiControlloTimbrature(dbFinto(), ora('08:10'))).toEqual({ ok: true, sedi: 0, avvisi: 0, promemoria: 0, nuovi: 0 })
    expect(log.logErrore).not.toHaveBeenCalled()
    expect(notifiche.notificaEvento).not.toHaveBeenCalled()
  })

  it('tabella degli schermi assente: giro vuoto con esito ok', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto({ schermi: { error: { code: '42P01' } } }), ora('08:10'))
    expect(esito.ok).toBe(true)
    expect(notifiche.notificaEvento).not.toHaveBeenCalled()
  })

  it('un errore di lettura vero: ok false e il guasto si registra', async () => {
    dati.leggiRegole.mockResolvedValue({ ok: false, motivo: 'errore', error: { code: 'XX000' } })
    expect((await eseguiControlloTimbrature(dbFinto(), ora('08:10'))).ok).toBe(false)
    expect(log.logErrore).toHaveBeenCalled()
  })

  it('schermo spento: un solo avviso, nessun promemoria alle persone', async () => {
    const esito = await eseguiControlloTimbrature(dbFinto({ schermi: { data: [] } }), ora('08:10'))
    expect(esito).toEqual({ ok: true, sedi: 1, avvisi: 1, promemoria: 0, nuovi: 1 })
    expect(notifiche.notificaEvento.mock.calls.map((c) => (c[1] as { tipo: string }).tipo)).toEqual(['timbrature_schermo_spento'])
  })

  it('sede accesa oggi alle 08:20: l’avviso delle 08:10 non parte (l’ora si legge da `aggiornata_il`)', async () => {
    dati.leggiRegole.mockResolvedValue({ ok: true, data: [{ ...regole, attivaDal: GIORNO }] })
    const esito = await eseguiControlloTimbrature(dbFinto({ schermi: { data: [{ scuola_id: SEDE, visto_il: istante('08:24') }] }, aggiornata: { data: [{ scuola_id: SEDE, aggiornata_il: istante('08:20') }] } }), ora('08:25'))
    expect(esito.nuovi).toBe(0)
  })
})
