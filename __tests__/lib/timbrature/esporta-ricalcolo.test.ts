// @vitest-environment node
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { creaFintoSupabase, type DBFinto } from '../../fixtures/finto-supabase'
import { SEDE_A } from '../../fixtures/sedi'
import { ANNA, BRUNO, RESPONSABILE, dbTimbrature, timbratura } from '../../fixtures/timbrature-admin'
import { leggiRegole } from '@/lib/timbrature/dati'
import { costruisciExcel, leggiDatiExcel, leggiQuadroMese } from '@/lib/timbrature/esporta'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Il foglio deve bastare a rifare i conti SENZA il programma. Qui il file si costruisce con la pipeline vera
 * (database finto → quadro → Excel), poi si leggono SOLO i fogli «Timbrature», «Turni e decisioni» e «Come si calcola»,
 * si rifà il calcolo con codice scritto in questo file (senza importare `giornata.ts`) e si confronta con «Risultato».
 * Roma a novembre è UTC+1: le 08:25 di Roma sono le 07:25 UTC.
 */

const ADESSO = new Date('2026-11-20T10:30:00.000Z') // venerdì 20/11, 11:30 a Roma
const ANNA2 = '20000000-0000-4000-8000-0000000000a1'
const creato = '2026-01-01T00:00:00.000Z'

function scenario(assenzaOmonima: 'nessuna' | 'intera' | 'accorciata' = 'nessuna'): DBFinto {
  const db = dbTimbrature()
  Object.assign(db.timbrature_regole[0], { attiva_dal: '2026-10-01', prova_fino_al: '2026-11-03', spenta_dal: null })
  db.utenti.push({ id: ANNA2, nome: 'Anna', cognome: 'Rossi', scuola_id: SEDE_A, ruolo: 'educator', creato_il: creato, archiviato_il: null })
  // Bruno viene archiviato il 18/11: conta fino a quel giorno.
  ;(db.utenti.find((u) => u.id === BRUNO) as Record<string, unknown>).archiviato_il = '2026-11-18T10:00:00.000Z'
  // L'orario cambia a metà mese.
  db.timbrature_orari_sede.push({
    id: '30000000-0000-4000-8000-000000000002', scuola_id: SEDE_A, dal: '2026-11-16', inizio: '09:00:00', fine: '17:00:00',
    giorni: [1, 2, 3, 4, 5], tolleranza_min: 5, creato_da: RESPONSABILE, creato_il: '2026-11-12T09:00:00.000Z',
  })
  const t = (utente: string, verso: 'entrata' | 'uscita', iso: string, extra: Record<string, unknown> = {}) =>
    db.timbrature_personale.push(timbratura(utente, verso, iso, extra))

  // ── Anna ──
  t(ANNA, 'entrata', '2026-11-02T07:25:00Z'); t(ANNA, 'uscita', '2026-11-02T15:05:00Z') // ritardo 25, giorno di prova
  t(ANNA, 'entrata', '2026-11-03T07:09:59Z') // puntuale (prova)
  t(ANNA, 'entrata', '2026-11-04T07:10:00Z'); t(ANNA, 'uscita', '2026-11-04T11:00:00Z') // 10 minuti: da decidere
  t(ANNA, 'entrata', '2026-11-04T12:00:00Z'); t(ANNA, 'uscita', '2026-11-04T15:00:00Z') // rientro
  t(ANNA, 'entrata', '2026-11-05T07:30:00Z') // decisione presa dopo: conta
  t(ANNA, 'entrata', '2026-11-06T07:30:00Z', { registrata_il: '2026-11-06T10:00:00Z' }) // registrata dopo la decisione
  const originale = timbratura(ANNA, 'entrata', '2026-11-09T07:50:00Z')
  db.timbrature_personale.push(originale)
  t(ANNA, 'entrata', '2026-11-09T07:15:00Z', {
    metodo: 'manuale', registrata_da: RESPONSABILE, motivo: 'errore_di_timbratura', annulla_id: originale.id, registrata_il: '2026-11-09T12:00:00Z',
  })
  const annullata = timbratura(ANNA, 'entrata', '2026-11-10T07:00:00Z')
  db.timbrature_personale.push(annullata)
  t(ANNA, 'entrata', '2026-11-10T07:00:00Z', {
    metodo: 'manuale', registrata_da: RESPONSABILE, motivo: 'errore_di_timbratura', annulla_id: annullata.id, solo_annulla: true, registrata_il: '2026-11-10T09:00:00Z',
  })
  t(ANNA, 'entrata', '2026-11-11T08:05:00Z') // concordata 09:00 + tolleranza 10
  t(ANNA, 'entrata', '2026-11-16T08:12:00Z') // orario nuovo: inizio 09:00, tolleranza 5
  t(ANNA, 'entrata', '2026-11-17T08:00:00Z') // la chiusura è annullata: il giorno conta
  t(ANNA, 'entrata', '2026-11-18T09:20:00Z') // eccezione personale più recente: inizio 10:15
  // ── Bruno ──
  t(BRUNO, 'entrata', '2026-11-04T07:00:00Z')
  t(BRUNO, 'uscita', '2026-11-06T15:00:00Z') // una sola uscita: l'assenza non regge
  t(BRUNO, 'entrata', '2026-11-17T08:03:00Z')
  // ── la omonima ──
  t(ANNA2, 'entrata', '2026-11-04T07:00:00Z')
  // 5/11 · 08:20, uscita 12:00, rientro 13:00; alle 14:00 «comunicato»; poi l'entrata delle 08:20 è annullata: la decisione
  // non copre più i 300 minuti del rientro.
  const prima = timbratura(ANNA2, 'entrata', '2026-11-05T07:20:00Z')
  db.timbrature_personale.push(prima)
  t(ANNA2, 'uscita', '2026-11-05T11:00:00Z')
  t(ANNA2, 'entrata', '2026-11-05T12:00:00Z')
  t(ANNA2, 'entrata', '2026-11-05T07:20:00Z', {
    metodo: 'manuale', registrata_da: RESPONSABILE, motivo: 'errore_di_timbratura', annulla_id: prima.id, solo_annulla: true, registrata_il: '2026-11-05T14:00:00Z',
  })
  // 13/11 · giorno di chiusura della sede, ma c'è un'entrata: il giorno è lavorato (nessun ritardo, nessuna assenza).
  t(ANNA2, 'entrata', '2026-11-13T07:00:00Z')
  // Bruno: 08:20, decisione «comunicato», poi un'uscita registrata DOPO la decisione: la decisione resta valida.
  t(BRUNO, 'entrata', '2026-11-05T07:20:00Z')
  t(BRUNO, 'uscita', '2026-11-05T15:00:00Z')

  db.ritardi_decisioni.push(
    { id: 'd1', utente_id: ANNA, scuola_id: SEDE_A, giorno: '2026-11-05', esito: 'non_comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-05T09:00:00Z' },
    { id: 'd2', utente_id: ANNA, scuola_id: SEDE_A, giorno: '2026-11-06', esito: 'comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-06T09:00:00Z' },
    { id: 'd3', utente_id: ANNA, scuola_id: SEDE_A, giorno: '2026-11-09', esito: 'non_comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-09T09:00:00Z' },
    { id: 'd4', utente_id: ANNA, scuola_id: SEDE_A, giorno: '2026-11-09', esito: 'comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-09T13:00:00Z' },
    { id: 'd5', utente_id: ANNA2, scuola_id: SEDE_A, giorno: '2026-11-05', esito: 'comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-05T13:00:00Z' },
    { id: 'd6', utente_id: BRUNO, scuola_id: SEDE_A, giorno: '2026-11-05', esito: 'comunicato', decisa_da: RESPONSABILE, decisa_il: '2026-11-05T09:00:00Z' },
  )
  db.variazioni_personale.push(
    { id: 'v1', utente_id: ANNA, scuola_id: SEDE_A, tipo: 'entrata_concordata', dal: '2026-11-11', al: '2026-11-11', ora: '09:00:00', registrata_da: RESPONSABILE, registrata_il: '2026-11-10T09:00:00Z', annullata_da: null, annullata_il: null },
    { id: 'v2', utente_id: ANNA, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-12', al: '2026-11-12', ora: null, registrata_da: RESPONSABILE, registrata_il: '2026-11-10T09:00:00Z', annullata_da: null, annullata_il: null },
    { id: 'v3', utente_id: BRUNO, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-06', al: '2026-11-06', ora: null, registrata_da: RESPONSABILE, registrata_il: '2026-11-05T09:00:00Z', annullata_da: null, annullata_il: null },
    // Un'assenza annullata non conta.
    { id: 'v4', utente_id: BRUNO, scuola_id: SEDE_A, tipo: 'assenza', dal: '2026-11-04', al: '2026-11-04', ora: null, registrata_da: RESPONSABILE, registrata_il: '2026-11-03T09:00:00Z', annullata_da: RESPONSABILE, annullata_il: '2026-11-03T10:00:00Z' },
  )
  db.timbrature_chiusure.push(
    { id: 'c1', scuola_id: SEDE_A, dal: '2026-11-13', al: '2026-11-13', creata_da: RESPONSABILE, creata_il: '2026-11-02T09:00:00Z', annullata_da: null, annullata_il: null },
    { id: 'c2', scuola_id: SEDE_A, dal: '2026-11-17', al: '2026-11-17', creata_da: RESPONSABILE, creata_il: '2026-11-02T09:00:00Z', annullata_da: RESPONSABILE, annullata_il: '2026-11-12T09:00:00Z' },
  )
  db.turni_personale.push(
    { id: 'u1', utente_id: ANNA, scuola_id: SEDE_A, giorno_settimana: 3, inizio: '10:00:00', fine: '18:00:00', dal: '2026-11-18', al: null, creato_da: RESPONSABILE, creato_il: '2026-11-02T09:00:00Z' },
    { id: 'u2', utente_id: ANNA, scuola_id: SEDE_A, giorno_settimana: 3, inizio: '10:15:00', fine: '18:00:00', dal: '2026-11-18', al: null, creato_da: RESPONSABILE, creato_il: '2026-11-03T09:00:00Z' },
  )
  // La omonima assente da lunedì 9 a giovedì 12; nella variante «accorciata» rientra mercoledì: la riga vecchia resta (annullata),
  // la nuova ha lo stesso `dal` e finisce martedì 10.
  const base = { utente_id: ANNA2, scuola_id: SEDE_A, tipo: 'assenza', ora: null, registrata_da: RESPONSABILE, registrata_il: '2026-11-02T09:00:00.000Z' }
  if (assenzaOmonima === 'intera') {
    db.variazioni_personale.push({ id: 'a1', ...base, dal: '2026-11-09', al: '2026-11-12', annullata_da: null, annullata_il: null })
  }
  if (assenzaOmonima === 'accorciata') {
    db.variazioni_personale.push(
      { id: 'a1', ...base, dal: '2026-11-09', al: '2026-11-12', annullata_da: RESPONSABILE, annullata_il: '2026-11-10T09:00:00.000Z' },
      { id: 'a2', ...base, dal: '2026-11-09', al: '2026-11-10', registrata_il: '2026-11-10T09:00:00.000Z', annullata_da: null, annullata_il: null },
    )
  }
  return db
}

// ─── il ricalcolo, scritto da zero e senza `giornata.ts`, che legge solo i tre fogli ───

type Riga = Array<string | number | null>
function righe(libro: ExcelJS.Workbook, nome: string): Riga[] {
  const f = libro.getWorksheet(nome) as ExcelJS.Worksheet
  const r: Riga[] = []
  f.eachRow((riga) => {
    const celle: Riga = []
    for (let c = 1; c <= riga.cellCount; c++) {
      const v = riga.getCell(c).value
      celle.push(v === null || v === undefined ? '' : (v as string | number))
    }
    r.push(celle)
  })
  return r
}
const sec = (ora: string): number => {
  const [h, m, s] = ora.split(':').map(Number)
  return h * 3600 + m * 60 + (s || 0)
}
const giornoSett = (g: string): number => {
  const [a, m, d] = g.split('-').map(Number)
  const n = new Date(Date.UTC(a, m - 1, d)).getUTCDay()
  return n === 0 ? 7 : n
}
const giornoDopo = (g: string): string => {
  const [a, m, d] = g.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10)
}

interface Atteso {
  stato: string
  minuti: number
  oraAttesa: string
  entrata: string
  uscita: string
  turno: string
  tolleranza: number | ''
  chiusura: string
  prova: string
  decisione: string
}

function ricalcola(libro: ExcelJS.Workbook) {
  const grezze = righe(libro, 'Timbrature').slice(1) // Codice, Persona, Data, Ora, Verso, Metodo, Sede, A mano da, Registrata il, Motivo, Sostituisce, Solo annullo, Id
  const regole = righe(libro, 'Turni e decisioni').slice(1)
  const guida = righe(libro, 'Come si calcola')
  const dellaGuida = (etichetta: string): string => String(guida.find((r) => r[0] === etichetta)?.[1] ?? '')
  const attivaDal = dellaGuida('Prima accensione')
  const provaFinoAl = dellaGuida('Fine della prova')
  const calcolatoAlle = dellaGuida('Calcolato alle (Roma)') // 'YYYY-MM-DD HH:MM:SS'
  const iPersone = guida.findIndex((r) => r[0] === 'Codice' && r[1] === 'Persona' && r[2] === 'Contata dal')
  const persone = guida.slice(iPersone + 1).filter((r) => r[0] !== '').map((r) => ({ codice: String(r[0]), dal: String(r[2]), al: String(r[3]) }))

  const orari = regole.filter((r) => r[0] === 'Orario sede')
  const uscita = new Map<string, Map<string, Atteso>>()
  for (const p of persone) {
    const mio = (r: Riga) => r[1] === p.codice
    // Le righe valide della persona come risultavano al momento `quando` (senza: adesso): contano le righe con «Registrata il»
    // non dopo quel momento; le righe sostituite e quelle «Solo annullo» non contano.
    const validiAl = (quando?: string): Riga[] => {
      const righeAl = grezze.filter((r) => r[0] === p.codice && (quando === undefined || r[8] === '' || String(r[8]) <= quando))
      const sostituite = new Set(righeAl.filter((r) => r[10] !== '').map((r) => String(r[10])))
      return righeAl
        .filter((r) => !sostituite.has(String(r[12])) && r[11] !== 'sì')
        .sort((a, b) => `${a[2]} ${a[3]}`.localeCompare(`${b[2]} ${b[3]}`))
    }
    const valide = validiAl()
    const perGiorno = new Map<string, Atteso>()
    for (let g = p.dal; g <= p.al; g = giornoDopo(g)) {
      // turno: l'orario di sede più recente fino a quel giorno; l'eccezione personale più recente la scavalca
      const orario = orari.filter((r) => String(r[3]) <= g).sort((a, b) => String(b[3]).localeCompare(String(a[3])))[0]
      const chiusura = regole.some((r) => r[0] === 'Chiusura sede' && r[13] === '' && r[14] === '' && String(r[3]) <= g && String(r[4]) >= g)
      let turno: { inizio: string; fine: string; tol: number } | null = null
      if (orario && !chiusura) {
        const eccezione = regole
          .filter((r) => r[0] === 'Eccezione turno' && mio(r) && Number(r[7]) === giornoSett(g) && String(r[3]) <= g && (r[4] === '' || String(r[4]) >= g))
          .sort((a, b) => String(b[3]).localeCompare(String(a[3])) || String(b[12]).localeCompare(String(a[12])))[0]
        if (eccezione) {
          if (eccezione[5] !== '') turno = { inizio: String(eccezione[5]), fine: String(eccezione[6] || orario[6]), tol: Number(orario[8]) }
        } else if (String(orario[7]).split(',').map(Number).includes(giornoSett(g))) {
          turno = { inizio: String(orario[5]), fine: String(orario[6]), tol: Number(orario[8]) }
        }
      }
      const mie = valide.filter((r) => r[2] === g)
      const entrate = mie.filter((r) => r[4] === 'entrata')
      const uscite = mie.filter((r) => r[4] === 'uscita')
      const variazioni = regole.filter((r) => (r[0] === 'Assenza' || r[0] === 'Entrata concordata') && mio(r) && r[14] === '' && String(r[3]) <= g && String(r[4]) >= g)
      const assenza = variazioni.some((r) => r[0] === 'Assenza')
      const concordate = variazioni.filter((r) => r[0] === 'Entrata concordata').map((r) => String(r[9]).slice(0, 5)).sort()
      let stato = 'Riposo'
      let minuti = 0
      let oraAttesa = ''
      let decisione = ''
      if (turno) {
        const soglia = Math.max(turno.tol, 1)
        const conc = concordate.length ? (concordate[concordate.length - 1] < turno.inizio ? turno.inizio : concordate[concordate.length - 1]) : null
        oraAttesa = conc ?? turno.inizio
        if (entrate.length === 0) {
          if (assenza && mie.length === 0) stato = 'Assente'
          else {
            const scadenza = `${g} ${new Date((sec(`${oraAttesa}:00`) + soglia * 60) * 1000).toISOString().slice(11, 19)}`
            stato = calcolatoAlle < scadenza ? 'In attesa' : 'Non timbrato'
          }
        } else {
          minuti = Math.floor((sec(String(entrate[0][3])) - sec(`${turno.inizio}:00`)) / 60)
          if (minuti < soglia) {
            stato = 'Puntuale'
            minuti = 0
          } else {
            // vale l'ultima decisione presa quando la prima entrata valida del giorno era la stessa di adesso
            const idEntrata = entrate[0][12]
            const decisioni = regole
              .filter((r) => r[0] === 'Decisione ritardo' && mio(r) && r[3] === g)
              .filter((r) => validiAl(String(r[12])).find((x) => x[2] === g && x[4] === 'entrata')?.[12] === idEntrata)
              .sort((a, b) => String(b[12]).localeCompare(String(a[12])))
            if (decisioni.length) {
              decisione = String(decisioni[0][10])
              stato = decisione === 'comunicato' ? 'Ritardo comunicato' : 'Ritardo non comunicato'
            } else if (conc && sec(String(entrate[0][3])) < sec(`${conc}:00`) + soglia * 60) stato = 'Ritardo comunicato'
            else stato = 'Ritardo da decidere'
          }
        }
      }
      perGiorno.set(g, {
        stato,
        minuti,
        oraAttesa,
        entrata: entrate.length ? String(entrate[0][3]) : '',
        uscita: uscite.length ? String(uscite[uscite.length - 1][3]) : '',
        turno: turno ? `${turno.inizio}-${turno.fine}` : '',
        tolleranza: turno ? turno.tol : '',
        chiusura: chiusura ? 'sì' : 'no',
        prova: attivaDal === '' || provaFinoAl === '' || g <= provaFinoAl ? 'sì' : 'no',
        decisione,
      })
    }
    uscita.set(p.codice, perGiorno)
  }
  return { persone, uscita }
}

async function costruisci(db: DBFinto) {
  const cliente = creaFintoSupabase(db, [], { maxRighe: 1000 }) as unknown as SupabaseClient
  const r = await leggiRegole(cliente, [SEDE_A])
  if (!r.ok) throw new Error('regole')
  const regole = r.data[0]
  const quadro = await leggiQuadroMese(cliente, { regole, mese: '2026-11', adesso: ADESSO })
  if (!quadro.ok) throw new Error('quadro')
  const dati = await leggiDatiExcel(cliente, { regole, quadro: quadro.data, nomeSede: 'Kidville Alfa', adesso: ADESSO })
  if (!dati.ok) throw new Error('dati')
  const libro = new ExcelJS.Workbook()
  await libro.xlsx.load(Buffer.from(await costruisciExcel(dati.data)) as unknown as ArrayBuffer)
  return libro
}

describe('l’Excel basta a rifare i conti senza il programma', () => {
  it('il ricalcolo dai tre fogli coincide con «Risultato», riga per riga e nei totali', async () => {
    const libro = await costruisci(scenario())
    expect(libro.worksheets.map((f) => f.name)).toEqual(['Timbrature', 'Turni e decisioni', 'Risultato', 'Come si calcola'])
    const { persone, uscita } = ricalcola(libro)
    expect(persone.map((p) => p.codice)).toHaveLength(3)
    expect(new Set(persone.map((p) => p.codice)).size).toBe(3) // due omonime, due codici

    const risultato = righe(libro, 'Risultato')
    const intestazione = risultato[0]
    expect(intestazione.slice(0, 2)).toEqual(['Codice', 'Persona'])
    expect(intestazione).toContain('Chiusura')
    const iTotali = risultato.findIndex((r) => r[1] === 'Persona' && r[2] === 'Giorni lavorati')
    // Le righe dei giorni: hanno una data nella terza colonna e stanno sopra i totali.
    const giornate = risultato.slice(1, iTotali).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r[2])))
    const col = (nome: string) => intestazione.indexOf(nome)

    let confrontate = 0
    for (const riga of giornate) {
      const atteso = uscita.get(String(riga[0]))?.get(String(riga[2]))
      expect(atteso, `giorno ${String(riga[2])} di ${String(riga[0])} non previsto dal ricalcolo`).toBeDefined()
      const a = atteso as Atteso
      expect(
        {
          stato: riga[col('Stato')], minuti: riga[col('Minuti di ritardo')], oraAttesa: riga[col('Ora attesa')], entrata: riga[col('Entrata (Roma)')],
          uscita: riga[col('Uscita (Roma)')], turno: riga[col('Turno')], tolleranza: riga[col('Tolleranza (min)')], chiusura: riga[col('Chiusura')],
          prova: riga[col('Giorno di prova')], decisione: riga[col('Decisione')],
        },
        `${String(riga[0])} ${String(riga[2])}`,
      ).toEqual({ ...a, stato: a.stato })
      confrontate++
    }
    // Ogni giorno con un turno compare nel foglio: nessun giorno «sparisce».
    const presenti = new Set(giornate.map((r) => `${r[0]}|${r[2]}`))
    for (const [codice, perGiorno] of uscita) {
      for (const [giorno, a] of perGiorno) {
        if (a.turno !== '' || a.entrata !== '') expect(presenti.has(`${codice}|${giorno}`), `${codice} ${giorno}`).toBe(true)
      }
    }
    expect(confrontate).toBeGreaterThan(20)

    // I totali: giorni di prova esclusi.
    const totali = risultato.slice(iTotali + 1).filter((r) => r[0] !== '')
    expect(totali).toHaveLength(3)
    for (const t of totali) {
      let lavorati = 0, nonCom = 0, minNonCom = 0, com = 0, minCom = 0, daDecidere = 0, assenze = 0, nonTimbrate = 0
      for (const a of (uscita.get(String(t[0])) as Map<string, Atteso>).values()) {
        if (a.prova === 'sì') continue
        if (a.entrata !== '') lavorati++
        if (a.stato === 'Ritardo non comunicato') { nonCom++; minNonCom += a.minuti }
        if (a.stato === 'Ritardo comunicato') { com++; minCom += a.minuti }
        if (a.stato === 'Ritardo da decidere') daDecidere++
        if (a.stato === 'Assente') assenze++
        if (a.stato === 'Non timbrato') nonTimbrate++
      }
      expect(t.slice(2), String(t[0])).toEqual([lavorati, nonCom, minNonCom, com, minCom, daDecidere, assenze, nonTimbrate])
    }
  })

  it('i casi chiave del mese tornano come devono (il ricalcolo non è un eco)', async () => {
    const libro = await costruisci(scenario())
    const { uscita } = ricalcola(libro)
    // Il codice è una «P» e le ultime sei cifre dell'identificativo: due omonime hanno due codici diversi.
    const giorni = uscita.get('P000001') as Map<string, Atteso>
    expect(uscita.has('P0000a1')).toBe(true)
    expect(giorni.get('2026-11-05')?.stato).toBe('Ritardo non comunicato')
    expect(giorni.get('2026-11-06')?.stato).toBe('Ritardo da decidere') // decisione presa prima della registrazione
    expect(giorni.get('2026-11-09')).toMatchObject({ stato: 'Ritardo comunicato', minuti: 15, decisione: 'comunicato' }) // la correzione e la decisione dopo
    expect(giorni.get('2026-11-10')?.stato).toBe('Non timbrato') // l'entrata è stata annullata
    expect(giorni.get('2026-11-11')).toMatchObject({ stato: 'Ritardo comunicato', minuti: 65 })
    expect(giorni.get('2026-11-12')?.stato).toBe('Assente')
    expect(giorni.get('2026-11-13')).toMatchObject({ stato: 'Riposo', chiusura: 'sì' })
    expect(giorni.get('2026-11-16')).toMatchObject({ stato: 'Ritardo da decidere', minuti: 12, tolleranza: 5 })
    expect(giorni.get('2026-11-17')).toMatchObject({ stato: 'Puntuale', chiusura: 'no' }) // chiusura annullata
    expect(giorni.get('2026-11-18')).toMatchObject({ stato: 'Ritardo da decidere', turno: '10:15-18:00', minuti: 5 })
    expect(giorni.get('2026-11-19')?.stato).toBe('Non timbrato')
    expect(giorni.get('2026-11-20')?.stato).toBe('Non timbrato')
    expect(giorni.get('2026-11-02')).toMatchObject({ prova: 'sì', stato: 'Ritardo da decidere' })
    // Annullata l'entrata delle 8:20 la decisione delle 14:00 non copre i 300 minuti del rientro delle 13:00.
    const omonima = uscita.get('P0000a1') as Map<string, Atteso>
    expect(omonima.get('2026-11-05')).toMatchObject({ stato: 'Ritardo da decidere', minuti: 300, decisione: '' })
    // Un'uscita registrata dopo la decisione non la tocca.
    expect((uscita.get('P000002') as Map<string, Atteso>).get('2026-11-05')).toMatchObject({ stato: 'Ritardo comunicato', minuti: 20, decisione: 'comunicato' })
    // Giorno di chiusura con un'entrata: nessun ritardo, ma il giorno è lavorato.
    expect(omonima.get('2026-11-13')).toMatchObject({ stato: 'Riposo', chiusura: 'sì', entrata: '08:00:00' })
  })

  it('«Come si calcola» dice le regole in parole semplici e i confini del conteggio', async () => {
    const libro = await costruisci(scenario())
    const guida = righe(libro, 'Come si calcola')
    const testo = guida.map((r) => r.join(' ')).join('\n')
    for (const frase of ['prima entrata valida', 'ultima uscita', 'sostituite', 'annullate', 'arrotondati per difetto', 'tolleranza', 'concordata', 'ultima decisione', 'assenza', 'prova', 'chiusur', 'lavorato', 'ancora valida']) {
      expect(testo.toLowerCase(), frase).toContain(frase)
    }
    const etichette = guida.map((r) => r[0])
    for (const e of ['Prima accensione', 'Fine della prova', 'Sede spenta dal', 'Calcolato alle (Roma)']) expect(etichette).toContain(e)
    // Bruno è stato archiviato il 18/11: è contato fino a quel giorno.
    const persona = guida.find((r) => r[1] === 'Bianchi Bruno')
    expect(persona?.[3]).toBe('2026-11-18')
  })

  it('tutti i fogli portano il codice persona; «Annullata da» e la decisione superata ci sono', async () => {
    const libro = await costruisci(scenario())
    expect(righe(libro, 'Timbrature')[0][0]).toBe('Codice')
    const regole = righe(libro, 'Turni e decisioni')
    expect(regole[0]).toContain('Annullata da')
    expect(regole[0]).toContain('Superata')
    const iSuperata = regole[0].indexOf('Superata')
    const decisioni = regole.filter((r) => r[0] === 'Decisione ritardo')
    // d2 (6/11) e d3 (9/11) sono precedenti alla registrazione dell'entrata valida: superate.
    // + la decisione della omonima il 5/11: l'entrata su cui era stata presa è stata annullata.
    expect(decisioni.filter((r) => r[iSuperata] === 'sì').map((r) => `${r[1]}|${r[3]}`).sort()).toEqual(['P000001|2026-11-06', 'P000001|2026-11-09', 'P0000a1|2026-11-05'])
    const chiusure = regole.filter((r) => r[0] === 'Chiusura sede')
    expect(chiusure).toHaveLength(2)
    const annullata = chiusure.find((r) => r[3] === '2026-11-17') as Riga
    expect(annullata[regole[0].indexOf('Annullata da')]).toContain('Verdi')
    expect(String(annullata[regole[0].indexOf('Annullata il (Roma)')])).toContain('2026-11-12')
    expect(ANNA).toBe('20000000-0000-4000-8000-000000000001')
  })

  it('un’assenza accorciata: i giorni passati restano uguali, i giorni dopo il rientro tornano «Non timbrato», e il foglio basta a rifare i conti', async () => {
    const prima = await costruisci(scenario('intera'))
    const dopo = await costruisci(scenario('accorciata'))
    const giorniDi = (libro: ExcelJS.Workbook) => {
      const r = righe(libro, 'Risultato')
      const intest = r[0]
      const iStato = intest.indexOf('Stato')
      return new Map(r.filter((x) => x[0] === 'P0000a1' && /^\d{4}-\d{2}-\d{2}$/.test(String(x[2]))).map((x) => [String(x[2]), { riga: x, stato: String(x[iStato]) }]))
    }
    const a = giorniDi(prima)
    const b = giorniDi(dopo)
    for (const g of ['2026-11-09', '2026-11-10']) {
      expect(b.get(g)?.stato, g).toBe('Assente')
      expect(b.get(g)?.riga, g).toEqual(a.get(g)?.riga) // il passato è identico prima e dopo
    }
    for (const g of ['2026-11-11', '2026-11-12']) {
      expect(a.get(g)?.stato, g).toBe('Assente')
      expect(b.get(g)?.stato, g).toBe('Non timbrato')
    }
    // Il ricalcolo dai soli fogli dà gli stessi stati del «Risultato», e la riga annullata non conta.
    const { uscita } = ricalcola(dopo)
    const giorni = uscita.get('P0000a1') as Map<string, Atteso>
    for (const g of ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']) expect(giorni.get(g)?.stato, g).toBe(b.get(g)?.stato)
    const assenze = righe(dopo, 'Turni e decisioni').filter((r) => r[0] === 'Assenza' && r[1] === 'P0000a1')
    expect(assenze).toHaveLength(2) // la vecchia (annullata) resta leggibile
  })
})
