// @vitest-environment node
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { costruisciExcel, oraRomaSecondi, type DatiExcel } from '@/lib/timbrature/esporta'
import { statoGiornata } from '@/lib/timbrature/giornata'
import type { GiornataPersona } from '@/lib/timbrature/dati'
import { riepilogoMese } from '@/lib/timbrature/riepilogo'

/**
 * Il foglio deve bastare a rifare i conti senza il programma: qui si costruisce, si rilegge con un lettore Excel e
 * si ricalcolano a mano minuti e stato dalle sole celle. E un nome che comincia con `=` resta una stringa.
 */
const TURNO = { inizio: '08:00', fine: '16:00', tolleranzaMin: 10 }
const ADESSO = new Date('2026-12-01T00:00:00.000Z')

function giornata(giorno: string, entrata: string | null, uscita: string | null, inProva = false): GiornataPersona {
  const timbrature = [
    ...(entrata ? [{ id: `e-${giorno}`, verso: 'entrata' as const, avvenutaIl: entrata, metodo: 'qr' as const, scuolaId: 's', annullaId: null, soloAnnulla: false }] : []),
    ...(uscita ? [{ id: `u-${giorno}`, verso: 'uscita' as const, avvenutaIl: uscita, metodo: 'qr' as const, scuolaId: 's', annullaId: null, soloAnnulla: false }] : []),
  ]
  const esito = statoGiornata({ giorno, turno: TURNO, timbrature, variazioni: [], decisioni: [], adesso: ADESSO })
  return { ...esito, utenteId: 'u', giorno, inProva, chiusura: false, turno: TURNO, timbrature, variazione: null, decisione: null }
}

function dati(nome: string, cognome: string): DatiExcel {
  const giornate = [
    giornata('2026-11-02', '2026-11-02T07:09:59.000Z', '2026-11-02T15:00:00.000Z'), // 08:09:59 = 9 minuti: puntuale
    giornata('2026-11-03', '2026-11-03T07:10:00.000Z', null), // 08:10:00 = 10 minuti: in ritardo
    giornata('2026-11-04', '2026-11-04T07:47:30.000Z', '2026-11-04T15:05:00.000Z'), // 47 minuti
    giornata('2026-11-05', null, null), // non timbrato
    giornata('2026-11-06', '2026-11-06T07:30:00.000Z', null, true), // in prova: si vede, non conta
  ]
  return {
    sede: 'Kidville Alfa',
    mese: '2026-11',
    dal: '2026-11-01',
    al: '2026-11-30',
    generatoIl: ADESSO.toISOString(),
    limiti: { attivaDal: '2026-10-01', provaFinoAl: '2026-11-05', spentaDal: null },
    persone: [{ codice: 'P000001', nome, cognome, dal: '2026-11-01', al: '2026-11-30', giornate, riepilogo: riepilogoMese(giornate) }],
    timbrature: [
      {
        id: 'r1',
        codice: 'P000001',
        persona: `${cognome} ${nome}`,
        avvenutaIl: '2026-11-03T07:10:00.000Z',
        verso: 'entrata',
        metodo: 'manuale',
        sede: 'Kidville Alfa',
        registrataDa: '=cmd|calc',
        registrataIl: '2026-11-03T09:00:00.000Z',
        motivo: 'dimenticata',
        sostituisce: 'r0',
        soloAnnulla: false,
      },
    ],
    regole: [
      { tipo: 'Decisione ritardo', codice: 'P000001', persona: `${cognome} ${nome}`, dal: '2026-11-03', al: '2026-11-03', inizio: '', fine: '', giorni: '', tolleranzaMin: null, oraConcordata: '', esito: 'non comunicato', firmataDa: 'Dario Verdi', firmataIl: '2026-11-03 10:00:00', annullataDa: '', annullataIl: '', superata: false },
    ],
  }
}

async function rileggi(d: DatiExcel): Promise<ExcelJS.Workbook> {
  const bytes = await costruisciExcel(d)
  const libro = new ExcelJS.Workbook()
  await libro.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer)
  return libro
}

describe('Excel del mese', () => {
  it('tre fogli, nell ordine', async () => {
    const libro = await rileggi(dati('Anna', 'Rossi'))
    expect(libro.worksheets.map((f) => f.name)).toEqual(['Timbrature', 'Turni e decisioni', 'Risultato', 'Come si calcola'])
  })

  it('un nome che comincia con = (o +, -, @) resta una stringa, mai una formula', async () => {
    const cattivi = [
      ['=HYPERLINK("http://x")', '+SUM(1)'],
      ['-2+3', '@SUM(A1)'],
    ]
    for (const [nome, cognome] of cattivi) {
      const libro = await rileggi(dati(nome, cognome))
      for (const foglio of libro.worksheets) {
        foglio.eachRow((riga) =>
          riga.eachCell((cella) => {
            expect(cella.formula).toBeUndefined()
            expect(cella.type).not.toBe(ExcelJS.ValueType.Formula)
          }),
        )
      }
      const persona = libro.getWorksheet('Risultato')!.getRow(2).getCell(2)
      expect(persona.type).toBe(ExcelJS.ValueType.String)
      expect(persona.value).toBe(`${cognome} ${nome}`)
    }
    // E anche chi ha registrato a mano: `=cmd|calc` è testo.
    const libro = await rileggi(dati('Anna', 'Rossi'))
    const cella = libro.getWorksheet('Timbrature')!.getRow(2).getCell(8)
    expect(cella.type).toBe(ExcelJS.ValueType.String)
    expect(cella.value).toBe('=cmd|calc')
  })

  it('«Timbrature» porta tutto: metodo, chi l ha registrata, motivo, quale riga sostituisce, ora di Roma al secondo', async () => {
    const libro = await rileggi(dati('Anna', 'Rossi'))
    const riga = libro.getWorksheet('Timbrature')!.getRow(2)
    expect([3, 4, 5, 6, 7, 10, 11, 12].map((c) => riga.getCell(c).value)).toEqual([
      '2026-11-03', '08:10:00', 'entrata', 'manuale', 'Kidville Alfa', 'dimenticata', 'r0', 'no',
    ])
  })

  it('«Turni e decisioni» porta le decisioni con data e firma', async () => {
    const libro = await rileggi(dati('Anna', 'Rossi'))
    const riga = libro.getWorksheet('Turni e decisioni')!.getRow(2)
    expect([1, 4, 11, 12, 13].map((c) => riga.getCell(c).value)).toEqual([
      'Decisione ritardo', '2026-11-03', 'non comunicato', 'Dario Verdi', '2026-11-03 10:00:00',
    ])
  })

  it('i conti si rifanno dalle sole celle: minuti, soglia e stato coincidono con quelli del programma', async () => {
    const libro = await rileggi(dati('Anna', 'Rossi'))
    const foglio = libro.getWorksheet('Risultato')!
    let verificate = 0
    let lavorate = 0
    foglio.eachRow((riga, n) => {
      const data = String(riga.getCell(3).value)
      if (n === 1 || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return
      const turno = String(riga.getCell(4).value)
      const tolleranza = Number(riga.getCell(5).value)
      const entrata = String(riga.getCell(7).value)
      const minutiFoglio = Number(riga.getCell(9).value)
      const stato = String(riga.getCell(10).value)
      if (!entrata) {
        expect(stato).toBe('Non timbrato')
        return
      }
      const inizio = istanteCivile(data, `${turno.split('-')[0]}:00`) as string
      const ingresso = istanteCivile(data, entrata) as string
      const minuti = Math.floor((Date.parse(ingresso) - Date.parse(inizio)) / 60_000)
      if (minuti < tolleranza) {
        expect(stato).toBe('Puntuale')
        expect(minutiFoglio).toBe(0)
      } else {
        expect(stato).toMatch(/^Ritardo/)
        expect(minutiFoglio).toBe(minuti)
      }
      if (riga.getCell(12).value === 'no') lavorate += 1
      verificate += 1
    })
    expect(verificate).toBe(4)
    // I totali in fondo coincidono: la giornata di prova non conta, le tre vere con entrata sì.
    let totaliTrovati = false
    foglio.eachRow((riga) => {
      if (riga.getCell(2).value === 'Rossi Anna') {
        if (typeof riga.getCell(3).value !== 'number') return
        totaliTrovati = true
        expect(riga.getCell(3).value).toBe(lavorate)
        expect(riga.getCell(8).value).toBe(2) // due ritardi da decidere (3 e 4 novembre)
        expect(riga.getCell(10).value).toBe(1) // una non timbrata
      }
    })
    expect(totaliTrovati).toBe(true)
  })

  it('i secondi contano: 08:09:59 e 08:10:00 sono due giornate diverse', async () => {
    const libro = await rileggi(dati('Anna', 'Rossi'))
    const foglio = libro.getWorksheet('Risultato')!
    const perData = (d: string) => {
      let r: ExcelJS.Row | undefined
      foglio.eachRow((riga) => { if (riga.getCell(3).value === d) r = riga })
      return r!
    }
    expect(perData('2026-11-02').getCell(7).value).toBe('08:09:59')
    expect(perData('2026-11-02').getCell(10).value).toBe('Puntuale')
    expect(perData('2026-11-03').getCell(7).value).toBe('08:10:00')
    expect(perData('2026-11-03').getCell(10).value).toBe('Ritardo da decidere')
    expect(perData('2026-11-06').getCell(12).value).toBe('sì')
  })

  it('oraRomaSecondi: ora legale e ora solare', () => {
    expect(oraRomaSecondi('2026-07-01T06:00:05.000Z')).toBe('08:00:05')
    expect(oraRomaSecondi('2026-12-01T07:00:05.000Z')).toBe('08:00:05')
    expect(oraRomaSecondi(null)).toBe('')
  })
})
