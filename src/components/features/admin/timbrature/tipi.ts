/** I corpi che le route `/api/admin/timbrature/*` restituiscono (contratti del Compito 5), come li usa la pagina. */

export type StatoGiornata =
  | 'riposo'
  | 'in_attesa'
  | 'puntuale'
  | 'ritardo_da_decidere'
  | 'ritardo_comunicato'
  | 'ritardo_non_comunicato'
  | 'assente'
  | 'non_timbrato'

export interface TimbraturaRiga {
  id: string
  verso: 'entrata' | 'uscita'
  avvenutaIl: string
  metodo: string
  sedeNome: string | null
}

export interface PersonaGiorno {
  utenteId: string
  nome: string
  cognome: string
  stato: StatoGiornata
  minutiRitardo: number
  oraAttesa: string | null
  turno: { inizio: string; fine: string; tolleranzaMin: number } | null
  timbrature: TimbraturaRiga[]
  decisione: { esito: 'comunicato' | 'non_comunicato'; decisaDaNome: string | null; decisaIl: string } | null
  variazione: { id: string; tipo: 'entrata_concordata' | 'assenza'; dal: string; al: string; ora: string | null } | null
}

export interface RispostaGiorno {
  attiva: boolean
  inProva: boolean
  chiusura: { id: string; dal: string; al: string } | null
  schermo: { abbinato: boolean; vistoIl: string | null }
  daDecidere: number
  persone: PersonaGiorno[]
}

export interface RegoleSede {
  scuolaId: string
  attiva: boolean
  attivaDal: string | null
  provaFinoAl: string | null
  qrSecondi: number
  cifreSecondi: number
  responsabileId: string | null
  /** L'ultimo giorno in cui la sede era accesa, se oggi è spenta. */
  spentaDal?: string | null
}

export interface OrarioSede {
  id: string
  dal: string
  inizio: string
  fine: string
  giorni: number[]
  tolleranzaMin: number
}

export interface PersonaDirezione {
  id: string
  nome: string
  cognome: string
}

export interface RispostaRegole {
  regole: RegoleSede
  orari: OrarioSede[]
  responsabile: PersonaDirezione | null
  direzione: PersonaDirezione[]
  sonoResponsabile: boolean
  /** Falso = la segreteria vede orari e regole in sola lettura (assente nelle risposte vecchie: si tratta come vero). */
  puoModificare?: boolean
}

export interface TurnoEccezione {
  id: string
  utenteId: string
  nome: string
  cognome: string
  giornoSettimana: number
  inizio: string | null
  fine: string | null
  dal: string
  al: string | null
}

export interface Chiusura {
  id: string
  dal: string
  al: string
}

export interface GiornataMese {
  giorno: string
  stato: StatoGiornata
  minutiRitardo: number
  oraAttesa: string | null
  entrata: string | null
  uscita: string | null
  inProva: boolean
  chiusura: boolean | { id: string } | null
  decisione: { esito: 'comunicato' | 'non_comunicato'; decisaIl: string } | null
}

export interface RiepilogoMese {
  giorniLavorati: number
  ritardiNonComunicati: number
  minutiNonComunicati: number
  ritardiComunicati: number
  minutiComunicati: number
  daDecidere: number
  assenze: number
  nonTimbrate: number
}

export interface PersonaMese {
  utenteId: string
  nome: string
  cognome: string
  riepilogo: RiepilogoMese
  giornate: GiornataMese[]
}

export interface RispostaMese {
  mese: string
  attiva: boolean
  persone: PersonaMese[]
}
