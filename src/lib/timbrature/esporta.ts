import ExcelJS from 'exceljs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { APP_TIMEZONE, dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'
import {
  fallimento,
  intervalloConteggio,
  leggiGiornate,
  personaleSede,
  type Esito,
  type GiornataPersona,
  type PersonaSede,
  type RegoleSede,
} from './dati'
import { decisioneValida, type Decisione, type StatoGiornata, type Timbratura } from './giornata'
import { leggiTutte, nomiSedi, nomiUtenti } from './lettura-admin'
import { riepilogoMese, type RiepilogoMese } from './riepilogo'
import { sommaGiorni } from './schemi'

/**
 * Il quadro del mese e la sua esportazione in Excel. Il foglio deve bastare a rifare i conti SENZA il programma:
 * ore di Roma al secondo, turno e tolleranza del giorno, tutte le timbrature (anche le sostituite), le variazioni,
 * tutte le decisioni con data e firma. Solo il responsabile della sede lo vede (la route lo verifica).
 * Nei fogli ogni cella con un nome o un testo è una STRINGA: una stringa che comincia con `=` resta testo, mai formula.
 */

const ok = <T>(data: T): Esito<T> => ({ ok: true, data })
const GRUPPO = 100

function aGruppi<T>(v: T[], n = GRUPPO): T[][] {
  const r: T[][] = []
  for (let i = 0; i < v.length; i += n) r.push(v.slice(i, i + n))
  return r
}

// ─── il quadro ─────────────────────────────────────────────────────────────

export interface PersonaQuadro {
  persona: PersonaSede
  /** Solo i giorni con un turno, una timbratura, una variazione o una decisione: i riposi vuoti non servono. */
  giornate: GiornataPersona[]
  riepilogo: RiepilogoMese
}

export interface QuadroMese {
  mese: string
  dal: string
  /** Il mese si legge fino a oggi: i giorni futuri non esistono ancora. */
  al: string
  persone: PersonaQuadro[]
}

function ultimoDelMese(mese: string): string {
  const [a, m] = mese.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
}

const rilevante = (g: GiornataPersona): boolean =>
  g.turno !== null || g.timbrature.length > 0 || g.variazione !== null || g.decisione !== null

export async function leggiQuadroMese(
  db: SupabaseClient,
  p: { regole: RegoleSede; mese: string; adesso: Date },
): Promise<Esito<QuadroMese>> {
  const dal = `${p.mese}-01`
  // A sede spenta il quadro resta consultabile fino al giorno dello spegnimento incluso; una sede mai accesa non ha quadro.
  const limiti = [ultimoDelMese(p.mese), dataCivile(p.adesso)]
  if (!p.regole.attiva && p.regole.spentaDal) limiti.push(p.regole.spentaDal)
  const al = limiti.sort()[0]
  const vuoto: QuadroMese = { mese: p.mese, dal, al, persone: [] }
  if (al < dal || (!p.regole.attiva && !p.regole.spentaDal)) return ok(vuoto)

  const giornate = await leggiGiornate(db, { regole: p.regole, dal, al, adesso: p.adesso })
  if (!giornate.ok) return giornate
  const pers = await personaleSede(db, p.regole.scuolaId, { dal, al })
  if (!pers.ok) return pers

  const persone: PersonaQuadro[] = []
  for (const persona of pers.data) {
    const sue = giornate.data.filter((g) => g.utenteId === persona.utenteId)
    if (sue.length === 0) continue
    persone.push({ persona, giornate: sue.filter(rilevante), riepilogo: riepilogoMese(sue) })
  }
  return ok({ ...vuoto, persone })
}

// ─── i dati grezzi per il foglio ───────────────────────────────────────────

export interface RigaGrezza {
  id: string
  codice: string
  persona: string
  avvenutaIl: string
  verso: string
  metodo: string
  sede: string
  registrataDa: string
  registrataIl: string | null
  motivo: string
  sostituisce: string
  soloAnnulla: boolean
}

/** Un codice breve e stabile per persona (una «P» e le ultime sei cifre dell'identificativo): due omonime non si confondono. */
export function codicePersona(utenteId: string): string {
  return `P${utenteId.replace(/-/g, '').slice(-6)}`
}

/** Una riga del foglio «Turni e decisioni»: tutto ciò che sposta il turno atteso o decide un ritardo. */
export interface RigaRegola {
  tipo: string
  codice: string
  persona: string
  dal: string
  al: string
  inizio: string
  fine: string
  giorni: string
  tolleranzaMin: number | null
  oraConcordata: string
  esito: string
  firmataDa: string
  firmataIl: string
  annullataDa: string
  annullataIl: string
  /** Una decisione presa prima che l'entrata valida fosse registrata: nel foglio resta, ma non vale. */
  superata: boolean
}

export interface DatiExcel {
  sede: string
  mese: string
  dal: string
  al: string
  /** Quando è stato calcolato il quadro (ISO): serve a rifare «in attesa» e «non timbrato» di oggi. */
  generatoIl: string
  limiti: { attivaDal: string | null; provaFinoAl: string | null; spentaDal: string | null }
  persone: Array<{
    codice: string
    nome: string
    cognome: string
    /** Il primo e l'ultimo giorno in cui la persona è contata in questo mese. */
    dal: string
    al: string
    giornate: GiornataPersona[]
    riepilogo: RiepilogoMese
  }>
  timbrature: RigaGrezza[]
  regole: RigaRegola[]
}

const nomeCompleto = (n: { nome: string; cognome: string } | undefined): string =>
  n ? `${n.cognome} ${n.nome}`.trim() : ''
const hhmm = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 5) : '')
type RigaDb = Record<string, unknown>

/** Le righe grezze che servono al foglio: nessuna si scarta, nemmeno quelle sostituite o annullate. */
export async function leggiDatiExcel(
  db: SupabaseClient,
  p: { regole: RegoleSede; quadro: QuadroMese; nomeSede: string; adesso: Date },
): Promise<Esito<DatiExcel>> {
  const { quadro, regole } = p
  const { dal, al } = quadro
  const da = istanteCivile(dal, '00:00:00')
  const a = istanteCivile(sommaGiorni(al, 1), '00:00:00')
  if (!da || !a) return { ok: false, motivo: 'errore', error: { intervallo: 'non valido' } }
  const ids = quadro.persone.map((x) => x.persona.utenteId)
  const nomePersona = new Map(quadro.persone.map((x) => [x.persona.utenteId, nomeCompleto(x.persona)]))
  const codice = (id: unknown): string => (typeof id === 'string' ? codicePersona(id) : '')

  const timb: RigaDb[] = []
  const vars: RigaDb[] = []
  const decs: RigaDb[] = []
  const turni: RigaDb[] = []
  for (const gruppo of aGruppi(ids)) {
    const t = await leggiTutte(() =>
      db
        .from('timbrature_personale')
        .select('id, utente_id, scuola_id, verso, avvenuta_il, metodo, registrata_da, registrata_il, motivo, annulla_id, solo_annulla')
        .in('utente_id', gruppo)
        .gte('avvenuta_il', da)
        .lt('avvenuta_il', a),
    )
    if (!t.ok) return t
    timb.push(...t.data)
    const v = await leggiTutte(() =>
      db
        .from('variazioni_personale')
        .select('id, utente_id, tipo, dal, al, ora, registrata_da, registrata_il, annullata_da, annullata_il')
        .in('utente_id', gruppo)
        .lte('dal', al)
        .gte('al', dal),
    )
    if (!v.ok) return v
    vars.push(...v.data)
    const d = await leggiTutte(() =>
      db
        .from('ritardi_decisioni')
        .select('id, utente_id, giorno, esito, decisa_da, decisa_il')
        .in('utente_id', gruppo)
        .gte('giorno', dal)
        .lte('giorno', al),
    )
    if (!d.ok) return d
    decs.push(...d.data)
    const tu = await leggiTutte(() =>
      db
        .from('turni_personale')
        .select('id, utente_id, giorno_settimana, inizio, fine, dal, al, creato_da, creato_il')
        .eq('scuola_id', regole.scuolaId)
        .in('utente_id', gruppo)
        .lte('dal', al),
    )
    if (!tu.ok) return tu
    turni.push(...tu.data.filter((r) => r.al === null || String(r.al) >= dal))
  }

  const orariQ = await db
    .from('timbrature_orari_sede')
    .select('dal, inizio, fine, giorni, tolleranza_min, creato_da, creato_il')
    .eq('scuola_id', regole.scuolaId)
    .lte('dal', al)
  if (orariQ.error) return fallimento(orariQ.error)
  const chiusureQ = await db
    .from('timbrature_chiusure')
    .select('id, dal, al, creata_da, creata_il, annullata_da, annullata_il')
    .eq('scuola_id', regole.scuolaId)
    .lte('dal', al)
    .gte('al', dal)
  if (chiusureQ.error) return fallimento(chiusureQ.error)
  const orari = (orariQ.data ?? []) as RigaDb[]
  const chiusure = (chiusureQ.data ?? []) as RigaDb[]

  const firmatari = await nomiUtenti(
    db,
    [
      ...timb.map((r) => r.registrata_da),
      ...vars.map((r) => r.registrata_da),
      ...decs.map((r) => r.decisa_da),
      ...turni.map((r) => r.creato_da),
      ...orari.map((r) => r.creato_da),
      ...chiusure.map((r) => r.creata_da),
      ...chiusure.map((r) => r.annullata_da),
      ...vars.map((r) => r.annullata_da),
    ].filter((x): x is string => typeof x === 'string'),
  )
  if (!firmatari.ok) return firmatari
  const sedi = await nomiSedi(db, [...new Set(timb.map((r) => String(r.scuola_id)))])
  if (!sedi.ok) return sedi
  const firma = (id: unknown): string => (typeof id === 'string' ? nomeCompleto(firmatari.data.get(id)) : '')
  const quando = (iso: unknown): string => (typeof iso === 'string' ? dataOraRoma(iso) : '')

  const timbrature: RigaGrezza[] = timb
    .map((r) => ({
      id: String(r.id),
      codice: codice(r.utente_id),
      persona: nomePersona.get(String(r.utente_id)) ?? '',
      avvenutaIl: new Date(String(r.avvenuta_il)).toISOString(),
      verso: String(r.verso),
      metodo: String(r.metodo),
      sede: sedi.data.get(String(r.scuola_id)) ?? '',
      registrataDa: firma(r.registrata_da),
      registrataIl: typeof r.registrata_il === 'string' ? new Date(r.registrata_il).toISOString() : null,
      motivo: typeof r.motivo === 'string' ? r.motivo : '',
      sostituisce: typeof r.annulla_id === 'string' ? r.annulla_id : '',
      soloAnnulla: r.solo_annulla === true,
    }))
    .sort((x, y) => x.persona.localeCompare(y.persona, 'it') || x.avvenutaIl.localeCompare(y.avvenutaIl) || x.id.localeCompare(y.id))

  const vuota = {
    codice: '', persona: '', dal: '', al: '', inizio: '', fine: '', giorni: '', tolleranzaMin: null, oraConcordata: '', esito: '',
    firmataDa: '', firmataIl: '', annullataDa: '', annullataIl: '', superata: false,
  }
  // Tutte le righe di ogni persona, annullate comprese: una decisione vale solo se l'entrata valida di quel giorno,
  // com'era al momento della decisione, è la stessa di adesso (stessa regola del calcolo: `decisioneValida`).
  const storico = new Map<string, Timbratura[]>()
  for (const r of timb) {
    const chi = String(r.utente_id)
    storico.set(chi, [
      ...(storico.get(chi) ?? []),
      {
        id: String(r.id),
        verso: r.verso as Timbratura['verso'],
        avvenutaIl: new Date(String(r.avvenuta_il)).toISOString(),
        metodo: r.metodo as Timbratura['metodo'],
        scuolaId: String(r.scuola_id),
        annullaId: typeof r.annulla_id === 'string' ? r.annulla_id : null,
        soloAnnulla: r.solo_annulla === true,
        ...(typeof r.registrata_il === 'string' ? { registrataIl: new Date(r.registrata_il).toISOString() } : {}),
      },
    ])
  }
  const regoleRighe: RigaRegola[] = [
    ...orari.map((r) => ({
      ...vuota,
      tipo: 'Orario sede',
      dal: String(r.dal),
      inizio: hhmm(r.inizio),
      fine: hhmm(r.fine),
      giorni: ((r.giorni as unknown[]) ?? []).map(Number).join(','),
      tolleranzaMin: Number(r.tolleranza_min),
      firmataDa: firma(r.creato_da),
      firmataIl: quando(r.creato_il),
    })),
    ...chiusure.map((r) => ({
      ...vuota,
      tipo: 'Chiusura sede',
      dal: String(r.dal),
      al: String(r.al),
      firmataDa: firma(r.creata_da),
      firmataIl: quando(r.creata_il),
      annullataDa: firma(r.annullata_da),
      annullataIl: quando(r.annullata_il),
    })),
    ...turni.map((r) => ({
      ...vuota,
      tipo: 'Eccezione turno',
      codice: codice(r.utente_id),
      persona: nomePersona.get(String(r.utente_id)) ?? '',
      dal: String(r.dal),
      al: typeof r.al === 'string' ? r.al : '',
      inizio: hhmm(r.inizio),
      fine: hhmm(r.fine),
      giorni: String(r.giorno_settimana),
      esito: r.inizio === null ? 'non lavora' : '',
      firmataDa: firma(r.creato_da),
      firmataIl: quando(r.creato_il),
    })),
    ...vars.map((r) => ({
      ...vuota,
      tipo: r.tipo === 'assenza' ? 'Assenza' : 'Entrata concordata',
      codice: codice(r.utente_id),
      persona: nomePersona.get(String(r.utente_id)) ?? '',
      dal: String(r.dal),
      al: String(r.al),
      oraConcordata: hhmm(r.ora),
      firmataDa: firma(r.registrata_da),
      firmataIl: quando(r.registrata_il),
      annullataDa: firma(r.annullata_da),
      annullataIl: quando(r.annullata_il),
    })),
    ...decs.map((r) => {
      const decisione: Decisione = {
        esito: r.esito === 'comunicato' ? 'comunicato' : 'non_comunicato',
        decisaDa: String(r.decisa_da),
        decisaIl: new Date(String(r.decisa_il)).toISOString(),
      }
      return {
        ...vuota,
        tipo: 'Decisione ritardo',
        codice: codice(r.utente_id),
        persona: nomePersona.get(String(r.utente_id)) ?? '',
        dal: String(r.giorno),
        al: String(r.giorno),
        esito: r.esito === 'comunicato' ? 'comunicato' : 'non comunicato',
        firmataDa: firma(r.decisa_da),
        firmataIl: quando(r.decisa_il),
        superata: !decisioneValida(decisione, storico.get(String(r.utente_id)) ?? [], String(r.giorno)),
      }
    }),
  ]

  return ok({
    sede: p.nomeSede,
    mese: quadro.mese,
    dal,
    al,
    generatoIl: p.adesso.toISOString(),
    limiti: { attivaDal: regole.attivaDal, provaFinoAl: regole.provaFinoAl, spentaDal: regole.spentaDal ?? null },
    persone: quadro.persone.map((x) => {
      const { primo, ultimo } = intervalloConteggio(regole, x.persona, dal, al)
      return {
        codice: codicePersona(x.persona.utenteId),
        nome: x.persona.nome,
        cognome: x.persona.cognome,
        dal: primo,
        al: ultimo,
        giornate: x.giornate,
        riepilogo: x.riepilogo,
      }
    }),
    timbrature,
    regole: regoleRighe,
  })
}

// ─── il foglio ─────────────────────────────────────────────────────────────

const FORMATO_ORA = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** 'HH:MM:SS' di Roma (i secondi contano: 08:09:59 e 08:10:00 sono due giornate diverse). */
export function oraRomaSecondi(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : FORMATO_ORA.format(d)
}

function dataOraRoma(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${dataCivile(d)} ${FORMATO_ORA.format(d)}`
}

export const ETICHETTE_STATO: Record<StatoGiornata, string> = {
  riposo: 'Riposo',
  in_attesa: 'In attesa',
  puntuale: 'Puntuale',
  ritardo_da_decidere: 'Ritardo da decidere',
  ritardo_comunicato: 'Ritardo comunicato',
  ritardo_non_comunicato: 'Ritardo non comunicato',
  assente: 'Assente',
  non_timbrato: 'Non timbrato',
}

const sino = (v: boolean) => (v ? 'sì' : 'no')

function aggiungiFoglio(
  libro: ExcelJS.Workbook,
  nome: string,
  colonne: Array<{ titolo: string; larghezza: number }>,
  righe: Array<Array<string | number | null>>,
): ExcelJS.Worksheet {
  const foglio = libro.addWorksheet(nome)
  foglio.columns = colonne.map((c) => ({ width: c.larghezza }))
  foglio.addRow(colonne.map((c) => c.titolo)).font = { bold: true }
  // Le stringhe restano stringhe: nessuna formula dai nomi (anche quello che comincia per =, +, -, @).
  for (const r of righe) foglio.addRow(r)
  foglio.views = [{ state: 'frozen', ySplit: 1 }]
  return foglio
}

const REGOLE_IN_PAROLE: string[] = [
  'Come si calcola ogni giornata di un’insegnante (le regole sono quelle del programma, scritte qui perché il foglio basti da solo).',
  '1. Le timbrature della persona del giorno (data di Roma) sono quelle del foglio «Timbrature». Le righe sostituite da una correzione (colonna «Sostituisce la riga» di un’altra riga) e le righe «Solo annullo» NON contano: né la sostituita né la riga che annulla soltanto (le timbrature annullate).',
  '2. Fra quelle che restano, l’entrata del giorno è la prima entrata valida (la più presto) e l’uscita è l’ultima uscita valida (la più tardi). Gli orari si confrontano al secondo.',
  '3. Il turno del giorno è l’orario di sede con «Dal» più recente non dopo quel giorno, per i giorni della settimana indicati (1 = lunedì). Se per quella persona e quel giorno della settimana c’è un’eccezione («Eccezione turno», con «Dal» e «Al» che comprendono il giorno), vale quella con «Dal» più recente, e a parità la firmata per ultima; senza inizio vuol dire che non lavora. Una chiusura della sede non annullata («Chiusura sede») toglie il turno: è riposo, mai «non timbrato». La tolleranza è sempre quella dell’orario di sede.',
  '4. I minuti di ritardo sono la differenza fra la prima entrata valida e l’inizio del turno, arrotondati per difetto al minuto. Se i minuti sono meno della tolleranza (almeno 1) il giorno è «Puntuale» e il ritardo vale 0.',
  '5. Con un ritardo, conta l’ultima decisione («Decisione ritardo») ancora valida. Una decisione vale solo se la prima entrata valida del giorno, come risultava nel foglio «Timbrature» al momento della decisione («Firmata il»: contano le righe con «Registrata il» non dopo quel momento, tenendo conto di annulli e correzioni già registrati), è la stessa di adesso. Se l’entrata è stata poi annullata o corretta la decisione resta nel foglio ma è «Superata» e non vale; un’uscita o un rientro registrati dopo, o la correzione di un’uscita, non la toccano. Senza decisione, se c’è un’entrata concordata (non annullata) per quel giorno e la prima entrata cade prima dell’ora concordata più la tolleranza, il ritardo è «comunicato»; altrimenti è «Ritardo da decidere». L’ora concordata prima dell’inizio del turno vale come l’inizio.',
  '6. Senza entrata: se c’è un’assenza non annullata che copre il giorno e la persona non ha nessuna timbratura valida, il giorno è «Assente» (davanti a una timbratura qualunque l’assenza non regge). Altrimenti è «In attesa» finché non è passata l’ora attesa (inizio del turno, o l’ora concordata) più la tolleranza, poi «Non timbrato». «Calcolato alle» dice quando il foglio è stato preparato.',
  '7. I giorni di prova (fino alla «Fine della prova», o tutti se la prova non è finita) si vedono ma restano fuori dai totali. In un giorno di chiusura della sede non si contano ritardi, assenze né mancate timbrature; ma se c’è un’entrata valida, il giorno conta come lavorato. I totali contano i giorni lavorati (con un’entrata), i ritardi non comunicati e comunicati con i loro minuti, i ritardi da decidere, le assenze e i non timbrati.',
  'Le persone si distinguono per il «Codice» (uguale in tutti i fogli): due omonime hanno due codici.',
]

export async function costruisciExcel(dati: DatiExcel): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook()
  libro.creator = 'Kidville'

  aggiungiFoglio(
    libro,
    'Timbrature',
    [
      { titolo: 'Codice', larghezza: 10 },
      { titolo: 'Persona', larghezza: 28 },
      { titolo: 'Data (Roma)', larghezza: 12 },
      { titolo: 'Ora (Roma)', larghezza: 11 },
      { titolo: 'Verso', larghezza: 9 },
      { titolo: 'Metodo', larghezza: 9 },
      { titolo: 'Sede', larghezza: 22 },
      { titolo: 'Registrata a mano da', larghezza: 28 },
      { titolo: 'Registrata il (Roma)', larghezza: 20 },
      { titolo: 'Motivo', larghezza: 24 },
      { titolo: 'Sostituisce la riga', larghezza: 38 },
      { titolo: 'Solo annullo', larghezza: 12 },
      { titolo: 'Id', larghezza: 38 },
    ],
    dati.timbrature.map((t) => [
      t.codice,
      t.persona,
      dataCivile(new Date(t.avvenutaIl)),
      oraRomaSecondi(t.avvenutaIl),
      t.verso,
      t.metodo,
      t.sede,
      t.registrataDa,
      t.registrataIl ? dataOraRoma(t.registrataIl) : '',
      t.motivo,
      t.sostituisce,
      sino(t.soloAnnulla),
      t.id,
    ]),
  )

  aggiungiFoglio(
    libro,
    'Turni e decisioni',
    [
      { titolo: 'Tipo', larghezza: 20 },
      { titolo: 'Codice', larghezza: 10 },
      { titolo: 'Persona', larghezza: 28 },
      { titolo: 'Dal', larghezza: 12 },
      { titolo: 'Al', larghezza: 12 },
      { titolo: 'Inizio', larghezza: 8 },
      { titolo: 'Fine', larghezza: 8 },
      { titolo: 'Giorni (1 = lunedì)', larghezza: 16 },
      { titolo: 'Tolleranza (min)', larghezza: 15 },
      { titolo: 'Ora concordata', larghezza: 14 },
      { titolo: 'Esito', larghezza: 16 },
      { titolo: 'Firmata da', larghezza: 28 },
      { titolo: 'Firmata il (Roma)', larghezza: 20 },
      { titolo: 'Annullata da', larghezza: 28 },
      { titolo: 'Annullata il (Roma)', larghezza: 20 },
      { titolo: 'Superata', larghezza: 10 },
    ],
    dati.regole.map((r) => [
      r.tipo,
      r.codice,
      r.persona,
      r.dal,
      r.al,
      r.inizio,
      r.fine,
      r.giorni,
      r.tolleranzaMin,
      r.oraConcordata,
      r.esito,
      r.firmataDa,
      r.firmataIl,
      r.annullataDa,
      r.annullataIl,
      r.tipo === 'Decisione ritardo' ? (r.superata ? 'sì' : 'no') : '',
    ]),
  )

  const risultato = aggiungiFoglio(
    libro,
    'Risultato',
    [
      { titolo: 'Codice', larghezza: 10 },
      { titolo: 'Persona', larghezza: 28 },
      { titolo: 'Data', larghezza: 12 },
      { titolo: 'Turno', larghezza: 13 },
      { titolo: 'Tolleranza (min)', larghezza: 15 },
      { titolo: 'Ora attesa', larghezza: 11 },
      { titolo: 'Entrata (Roma)', larghezza: 14 },
      { titolo: 'Uscita (Roma)', larghezza: 14 },
      { titolo: 'Minuti di ritardo', larghezza: 16 },
      { titolo: 'Stato', larghezza: 24 },
      { titolo: 'Decisione', larghezza: 16 },
      { titolo: 'Giorno di prova', larghezza: 14 },
      { titolo: 'Chiusura', larghezza: 10 },
    ],
    dati.persone.flatMap((p) =>
      p.giornate.map((g) => [
        p.codice,
        `${p.cognome} ${p.nome}`.trim(),
        g.giorno,
        g.turno ? `${g.turno.inizio}-${g.turno.fine}` : '',
        g.turno ? g.turno.tolleranzaMin : null,
        g.oraAttesa ?? '',
        oraRomaSecondi(g.entrata),
        oraRomaSecondi(g.uscita),
        g.minutiRitardo,
        ETICHETTE_STATO[g.stato],
        g.decisione ? (g.decisione.esito === 'comunicato' ? 'comunicato' : 'non comunicato') : '',
        sino(g.inProva),
        sino(g.chiusura),
      ]),
    ),
  )

  // I totali per persona, in fondo allo stesso foglio. I giorni di prova si vedono sopra ma restano fuori da qui.
  risultato.addRow([])
  risultato.addRow(['Totali per persona (giorni di prova esclusi)']).font = { bold: true }
  risultato
    .addRow([
      'Codice',
      'Persona',
      'Giorni lavorati',
      'Ritardi non comunicati',
      'Minuti non comunicati',
      'Ritardi comunicati',
      'Minuti comunicati',
      'Da decidere',
      'Assenze',
      'Non timbrate',
    ])
    .font = { bold: true }
  for (const p of dati.persone) {
    const r = p.riepilogo
    risultato.addRow([
      p.codice,
      `${p.cognome} ${p.nome}`.trim(),
      r.giorniLavorati,
      r.ritardiNonComunicati,
      r.minutiNonComunicati,
      r.ritardiComunicati,
      r.minutiComunicati,
      r.daDecidere,
      r.assenze,
      r.nonTimbrate,
    ])
  }

  // «Come si calcola»: le regole in parole semplici, i confini del conteggio e, per ogni persona, da quando a quando conta.
  const guida = libro.addWorksheet('Come si calcola')
  guida.columns = [{ width: 34 }, { width: 28 }, { width: 18 }, { width: 18 }]
  for (const riga of REGOLE_IN_PAROLE) {
    const r = guida.addRow([riga])
    r.alignment = { wrapText: true, vertical: 'top' }
  }
  guida.addRow([])
  guida.addRow(['Confini del conteggio']).font = { bold: true }
  guida.addRow(['Sede', dati.sede])
  guida.addRow(['Mese', dati.mese])
  guida.addRow(['Dal', dati.dal])
  guida.addRow(['Fino al', dati.al])
  guida.addRow(['Calcolato alle (Roma)', dataOraRoma(dati.generatoIl)])
  guida.addRow(['Prima accensione', dati.limiti.attivaDal ?? ''])
  guida.addRow(['Fine della prova', dati.limiti.provaFinoAl ?? ''])
  guida.addRow(['Sede spenta dal', dati.limiti.spentaDal ?? ''])
  guida.addRow([])
  guida.addRow(['Codice', 'Persona', 'Contata dal', 'Contata fino al']).font = { bold: true }
  for (const p of dati.persone) guida.addRow([p.codice, `${p.cognome} ${p.nome}`.trim(), p.dal, p.al])

  return new Uint8Array(await libro.xlsx.writeBuffer())
}
