import { dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'

/**
 * Il calcolo di una giornata di un'insegnante: funzioni pure, senza database.
 * L'ora di Roma viene solo da `istanteCivile` e `dataCivile` (mai `getHours`).
 */

/** Orario base della sede, valido dal giorno `dal`. `giorni` = giorni ISO 1 (lunedì) … 6 (sabato). */
export interface OrarioSede {
  dal: string
  inizio: string
  fine: string
  giorni: number[]
  tolleranzaMin: number
}
/** Eccezione personale: `inizio` nullo = quel giorno della settimana non lavora. */
export interface TurnoPersonale {
  giornoSettimana: number
  inizio: string | null
  fine: string | null
  dal: string
  al: string | null
  /** ISO: a parità di `dal` vince l'eccezione creata per ultima. */
  creatoIl: string
}
export interface Turno {
  inizio: string
  fine: string
  tolleranzaMin: number
}
export interface Timbratura {
  id: string
  verso: 'entrata' | 'uscita'
  avvenutaIl: string
  metodo: 'qr' | 'cifre' | 'manuale'
  scuolaId: string
  annullaId: string | null
  soloAnnulla: boolean
  /** ISO: quando la riga è stata scritta nel registro (può essere dopo l'ora in cui è avvenuta). Assente nelle righe vecchie. */
  registrataIl?: string
}
export interface Variazione {
  id: string
  tipo: 'entrata_concordata' | 'assenza'
  dal: string
  al: string
  ora: string | null
}
export type EsitoDecisione = 'comunicato' | 'non_comunicato'
export interface Decisione {
  esito: EsitoDecisione
  decisaDa: string
  decisaIl: string
}
export type StatoGiornata =
  | 'riposo'
  | 'in_attesa'
  | 'puntuale'
  | 'ritardo_da_decidere'
  | 'ritardo_comunicato'
  | 'ritardo_non_comunicato'
  | 'assente'
  | 'non_timbrato'
export interface EsitoGiornata {
  stato: StatoGiornata
  minutiRitardo: number
  /** 'HH:MM' di Roma: l'ora concordata se c'è, altrimenti l'inizio del turno. */
  oraAttesa: string | null
  /** Istante ISO della prima entrata valida. */
  entrata: string | null
  /** Istante ISO dell'ultima uscita valida. */
  uscita: string | null
}

/** Nel database le ore arrivano come 'HH:MM:SS': qui si tengono 'HH:MM'. */
const FORMA_ORA = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
function hhmm(ora: string): string {
  if (!FORMA_ORA.test(ora)) throw new RangeError('Ora malformata: attesa HH:MM o HH:MM:SS')
  return ora.slice(0, 5)
}

function ms(iso: string): number {
  return Date.parse(iso)
}

/**
 * Toglie le righe sostituite (anche a catena: A sostituita da B, B da C = resta C) e le righe
 * che servono solo ad annullare. Restituisce l'ordine cronologico.
 */
export function timbratureValide(righe: Timbratura[]): Timbratura[] {
  const sostituite = new Set<string>()
  for (const r of righe) if (r.annullaId) sostituite.add(r.annullaId)
  return righe
    .filter((r) => !sostituite.has(r.id) && !r.soloAnnulla)
    .sort((a, b) => ms(a.avvenutaIl) - ms(b.avvenutaIl) || a.id.localeCompare(b.id))
}

/** Giorno ISO della settimana (1 lunedì … 7 domenica) di una data civile `YYYY-MM-DD`. */
function giornoIso(giorno: string): number {
  const [a, m, g] = giorno.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 1, g)).getUTCDay()
  return d === 0 ? 7 : d
}

/**
 * Il turno atteso in un giorno, o `null` se non lavora. Orario di sede: quello con `dal` più
 * recente non successivo al giorno (così cambiarlo non ricalcola il passato). L'eccezione
 * personale più recente vince; la tolleranza è sempre quella di sede.
 */
export function turnoDelGiorno(
  orari: OrarioSede[],
  turni: TurnoPersonale[],
  giorno: string,
): Turno | null {
  const orario = orari
    .filter((o) => o.dal <= giorno)
    .sort((a, b) => (a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : 0))[0]
  if (!orario) return null
  const iso = giornoIso(giorno)
  const eccezione = turni
    .filter((t) => t.giornoSettimana === iso && t.dal <= giorno && (t.al === null || t.al >= giorno))
    // Più recente `dal`; a parità, l'ultima creata: l'esito non dipende dall'ordine delle righe.
    .sort((a, b) =>
      a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : ms(b.creatoIl) - ms(a.creatoIl),
    )[0]
  if (eccezione) {
    if (eccezione.inizio === null) return null
    return {
      inizio: hhmm(eccezione.inizio),
      fine: hhmm(eccezione.fine ?? orario.fine),
      tolleranzaMin: orario.tolleranzaMin,
    }
  }
  if (!orario.giorni.includes(iso)) return null
  return { inizio: hhmm(orario.inizio), fine: hhmm(orario.fine), tolleranzaMin: orario.tolleranzaMin }
}

/**
 * La prima entrata valida di `giorno` (data di Roma) così come risultava nel registro al momento `quando`: contano solo
 * le righe già registrate allora (`registrataIl` non successiva), annulli compresi. Senza `quando` conta tutto il registro.
 * Le righe senza `registrataIl` (righe vecchie) si considerano sempre presenti.
 */
export function primaEntrataValida(righe: Timbratura[], giorno: string, quando?: string): Timbratura | null {
  const limite = quando ? ms(quando) : Number.POSITIVE_INFINITY
  const presenti = righe.filter((r) => !r.registrataIl || ms(r.registrataIl) <= limite)
  return (
    timbratureValide(presenti).find((t) => t.verso === 'entrata' && dataCivile(new Date(t.avvenutaIl)) === giorno) ?? null
  )
}

/**
 * Una decisione vale solo se la prima entrata valida al momento della decisione è la stessa di adesso: se l'entrata è
 * stata annullata o corretta dopo, la decisione riguardava un altro ritardo e non conta. Un'uscita, un rientro o la
 * correzione di un'uscita fatti dopo non la toccano. `righe` = tutte le righe della persona, annullate comprese.
 */
export function decisioneValida(d: Decisione, righe: Timbratura[], giorno: string): boolean {
  const adesso = primaEntrataValida(righe, giorno)
  if (!adesso) return false
  return primaEntrataValida(righe, giorno, d.decisaIl)?.id === adesso.id
}

/** La decisione che vale per una giornata: l'ultima fra quelle ancora valide (vedi `decisioneValida`). */
export function decisioneInVigore(decisioni: Decisione[], righe: Timbratura[], giorno: string): Decisione | null {
  return (
    decisioni
      .filter((d) => decisioneValida(d, righe, giorno))
      .sort((a, b) => ms(b.decisaIl) - ms(a.decisaIl))[0] ?? null
  )
}

function copre(v: Variazione, giorno: string): boolean {
  return v.dal <= giorno && v.al >= giorno
}

/**
 * Lo stato di una giornata. `timbrature` può contenere anche righe di altri giorni: quelle che a
 * Roma non cadono in `giorno` si scartano. Il programma non decide mai «non comunicato»: lo fa
 * una persona (`decisioni`), e vale l'ultima.
 */
export function statoGiornata(p: {
  giorno: string
  turno: Turno | null
  timbrature: Timbratura[]
  variazioni: Variazione[]
  decisioni: Decisione[]
  adesso: Date
  /** Tutte le righe della persona, annullate comprese: serve a dire se una decisione vale ancora. Assente = `timbrature`. */
  storico?: Timbratura[]
}): EsitoGiornata {
  // Prima gli annullamenti su TUTTE le righe (uno può essere datato il giorno dopo), poi il filtro sul giorno.
  const validi = timbratureValide(p.timbrature).filter(
    (t) => dataCivile(new Date(t.avvenutaIl)) === p.giorno,
  )
  const entrate = validi.filter((t) => t.verso === 'entrata')
  const uscite = validi.filter((t) => t.verso === 'uscita')
  const entrata = entrate[0]?.avvenutaIl ?? null
  const uscita = uscite[uscite.length - 1]?.avvenutaIl ?? null
  const base = { entrata, uscita }

  if (!p.turno) return { ...base, stato: 'riposo', minutiRitardo: 0, oraAttesa: null }

  const { turno } = p
  // Con tolleranza 0 l'ingresso alle 08:00:00 è comunque puntuale: la soglia è almeno un minuto.
  const sogliaMin = Math.max(turno.tolleranzaMin, 1)
  const tolleranzaMs = sogliaMin * 60_000
  const istanteDi = (ora: string): number => {
    const iso = istanteCivile(p.giorno, `${hhmm(ora)}:00`)
    return iso ? ms(iso) : Number.NaN
  }

  const concordate = p.variazioni.filter((v) => v.tipo === 'entrata_concordata' && v.ora !== null && copre(v, p.giorno))
  // Più entrate concordate lo stesso giorno non dovrebbero esistere: se capita vale la più tarda.
  const piuTarda = concordate.map((v) => hhmm(v.ora as string)).sort().pop() ?? null
  // Una concordata prima dell'inizio del turno vale come l'inizio.
  const oraConcordata = piuTarda === null ? null : piuTarda < turno.inizio ? turno.inizio : piuTarda
  const oraAttesa = oraConcordata ?? turno.inizio
  const assenza = p.variazioni.some((v) => v.tipo === 'assenza' && copre(v, p.giorno))

  if (!entrata) {
    // L'assenza non regge davanti a una qualunque timbratura valida (anche la sola uscita).
    if (assenza && validi.length === 0) return { ...base, stato: 'assente', minutiRitardo: 0, oraAttesa }
    const scadenza = istanteDi(oraAttesa) + tolleranzaMs
    const stato = p.adesso.getTime() < scadenza ? 'in_attesa' : 'non_timbrato'
    return { ...base, stato, minutiRitardo: 0, oraAttesa }
  }

  // «Puntuale» si decide sul valore con segno (chi arriva in anticipo ha minuti negativi).
  const minuti = Math.floor((ms(entrata) - istanteDi(turno.inizio)) / 60_000)
  if (minuti < sogliaMin) return { ...base, stato: 'puntuale', minutiRitardo: 0, oraAttesa }

  const ultima = decisioneInVigore(p.decisioni, p.storico ?? p.timbrature, p.giorno)
  if (ultima) {
    const stato = ultima.esito === 'comunicato' ? 'ritardo_comunicato' : 'ritardo_non_comunicato'
    return { ...base, stato, minutiRitardo: minuti, oraAttesa }
  }
  if (oraConcordata && ms(entrata) < istanteDi(oraConcordata) + tolleranzaMs) {
    return { ...base, stato: 'ritardo_comunicato', minutiRitardo: minuti, oraAttesa }
  }
  return { ...base, stato: 'ritardo_da_decidere', minutiRitardo: minuti, oraAttesa }
}
