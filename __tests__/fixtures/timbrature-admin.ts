import type { DBFinto } from './finto-supabase'
import { SEDE_A, SEDE_B } from './sedi'

/**
 * Dati finti comuni ai test delle route della segreteria e del responsabile. Nessun nome vero: le persone sono
 * «Anna Rossi», «Bruno Bianchi»… inventate. Oggi, per i test, è martedì 10/11/2026 alle 11:30 di Roma.
 */
export const ADESSO = new Date('2026-11-10T10:30:00.000Z')
export const OGGI = '2026-11-10'
export const IERI = '2026-11-09'
export const DOMANI = '2026-11-11'

export const RESPONSABILE = '10000000-0000-4000-8000-000000000001'
export const ALTRA_DIREZIONE = '10000000-0000-4000-8000-000000000002'
export const SEGRETERIA = '10000000-0000-4000-8000-000000000003'
export const ANNA = '20000000-0000-4000-8000-000000000001'
export const BRUNO = '20000000-0000-4000-8000-000000000002'
export const CARLA_ALTRA_SEDE = '20000000-0000-4000-8000-000000000003'
export const SEGRETERIA_ALTRA_SEDE = '10000000-0000-4000-8000-000000000004'

const creato = '2026-01-01T00:00:00.000Z'

export function dbTimbrature(): DBFinto {
  return {
    schools: [
      { id: SEDE_A, nome: 'Kidville Alfa' },
      { id: SEDE_B, nome: 'Kidville Beta' },
    ],
    utenti: [
      { id: RESPONSABILE, nome: 'Dario', cognome: 'Verdi', scuola_id: SEDE_A, ruolo: 'admin', creato_il: creato, archiviato_il: null },
      { id: ALTRA_DIREZIONE, nome: 'Elena', cognome: 'Neri', scuola_id: SEDE_A, ruolo: 'coordinator', creato_il: creato, archiviato_il: null },
      { id: SEGRETERIA, nome: 'Fabia', cognome: 'Gialli', scuola_id: SEDE_A, ruolo: 'segreteria', creato_il: creato, archiviato_il: null },
      { id: SEGRETERIA_ALTRA_SEDE, nome: 'Gino', cognome: 'Blu', scuola_id: SEDE_B, ruolo: 'segreteria', creato_il: creato, archiviato_il: null },
      { id: ANNA, nome: 'Anna', cognome: 'Rossi', scuola_id: SEDE_A, ruolo: 'educator', creato_il: creato, archiviato_il: null },
      { id: BRUNO, nome: 'Bruno', cognome: 'Bianchi', scuola_id: SEDE_A, ruolo: 'educator', creato_il: creato, archiviato_il: null },
      { id: CARLA_ALTRA_SEDE, nome: 'Carla', cognome: 'Viola', scuola_id: SEDE_B, ruolo: 'educator', creato_il: creato, archiviato_il: null },
    ],
    utenti_scuole: [],
    anagrafica_personale: [],
    timbrature_regole: [
      {
        scuola_id: SEDE_A,
        attiva: true,
        attiva_dal: '2026-10-01',
        prova_fino_al: '2026-10-31',
        qr_secondi: 10,
        cifre_secondi: 20,
        responsabile_id: RESPONSABILE,
        spenta_dal: null,
      },
    ],
    timbrature_orari_sede: [
      {
        id: '30000000-0000-4000-8000-000000000001',
        scuola_id: SEDE_A,
        dal: '2026-10-01',
        inizio: '08:00:00',
        fine: '16:00:00',
        giorni: [1, 2, 3, 4, 5],
        tolleranza_min: 10,
        creato_da: RESPONSABILE,
        creato_il: creato,
      },
    ],
    timbrature_schermi: [{ scuola_id: SEDE_A, impronta: 'impronta', segreto: 'SEGRETO-DELLO-SCHERMO', visto_il: '2026-11-10T10:29:00.000Z' }],
    timbrature_chiusure: [],
    turni_personale: [],
    timbrature_personale: [],
    variazioni_personale: [],
    ritardi_decisioni: [],
  } as DBFinto
}

let n = 0
/** Una timbratura già nel registro. `iso` è un istante UTC; a novembre Roma è UTC+1, a ottobre UTC+2. */
export function timbratura(utente: string, verso: 'entrata' | 'uscita', iso: string, extra: Record<string, unknown> = {}) {
  n += 1
  return {
    id: `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    utente_id: utente,
    scuola_id: SEDE_A,
    verso,
    avvenuta_il: iso,
    metodo: 'qr',
    registrata_da: null,
    registrata_il: iso,
    motivo: null,
    annulla_id: null,
    solo_annulla: false,
    ...extra,
  }
}
