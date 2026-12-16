import type { SupabaseClient } from '@supabase/supabase-js'
import { dataCivile } from '@/i18n/config'
import { aBlocchi } from '@/lib/db/blocchi'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { isNotificaAbilitata } from '@/lib/notifiche/config'
import { staffScuola } from '@/lib/notifiche/destinatari'
import { notificaEvento } from '@/lib/notifiche/triggers'
import { responsabileInCarica } from './lettura-admin'
import { fallimento, leggiGiornate, leggiRegole, type GiornataPersona, type RegoleSede } from './dati'

/**
 * L'AVVISO DEL MATTINO. Il giro ogni 5 minuti (`timbrature_controllo_tick` → `/api/timbrature/controllo/cron`)
 * avvisa lo staff di chi non ha timbrato e ricorda alle insegnanti di timbrare.
 *
 * Due metà separate di proposito:
 *  · `decidiMessaggi`: funzione PURA (regole, giornate, stato dello schermo, ora → messaggi). Niente database, niente
 *    orologio: si prova con l'ora finta.
 *  · `eseguiControlloTimbrature`: legge, chiama `decidiMessaggi` e mette in coda i messaggi NUOVI. La spedizione della push
 *    (`eseguiDispatch`) la fa la ROUTE: restituisce quanti messaggi sono nuovi, e la route spedisce solo se ce n'è almeno uno.
 *
 * Il giro non ha memoria: non sa cosa ha già mandato. Prima di mandare legge quali chiavi di deduplica esistono già
 * (`notifiche.chiave_dedup`, unica e permanente: è lei a garantire che non nasca un doppione anche con due giri insieme); a non
 * mandare messaggi vecchi pensa la finestra di 60 minuti.
 * Nessun messaggio contiene un nome: solo numeri, ore e la sede.
 */

export const OPERAZIONE_CONTROLLO_TIMBRATURE = 'timbrature-controllo'

export type TipoAvvisoTimbrature =
  | 'timbrature_schermo_spento'
  | 'timbrature_nessuna'
  | 'timbrature_non_timbrate'
  | 'timbrature_promemoria'

/** I quattro tipi, per chi li deve dichiarare (catalogo, push dello staff). */
export const TIPI_AVVISO_TIMBRATURE: readonly TipoAvvisoTimbrature[] = [
  'timbrature_schermo_spento',
  'timbrature_nessuna',
  'timbrature_non_timbrate',
  'timbrature_promemoria',
]

const MIN = 60_000
/** Un messaggio parte al massimo entro un'ora dal suo momento: accendere la sede alle 14 non manda gli avvisi delle 8. */
const FINESTRA_MS = 60 * MIN
const PROMEMORIA_DOPO_MIN = 5
const USCITA_DOPO_MIN = 15
const SCHERMO_ANTICIPO_MIN = 15
const SCHERMO_NON_VISTO_MS = 3 * MIN
/** Con almeno tante attese a quell'ora e nessuna timbrata, non è «dimenticanza»: è una sede chiusa o un guasto. */
const SOGLIA_NESSUNA = 3

/** Lo schermo della sede: `null` = mai abbinato. */
export interface StatoSchermo {
  vistoIl: string | null
}

export interface MessaggioTimbrature {
  tipo: TipoAvvisoTimbrature
  /** `staff` = responsabile + segreteria della sede; `insegnante` = solo `utenteId`. */
  destinatari: 'staff' | 'insegnante'
  utenteId: string | null
  titolo: string
  corpo: string
  link: string
  /** Identifica il momento del messaggio: con tipo, sede e giorno è la chiave di deduplica (poi l'utente). */
  momento: string
}

/** «Kidville Aversa» → «Aversa». */
function nomeBreve(nome: string): string {
  return nome.replace(/^kidville\s+/i, '').trim() || nome
}

/** «a Cesa», ma «ad Aversa». */
function inSede(nome: string): string {
  return /^[aeiouàèéìòù]/i.test(nome) ? `ad ${nome}` : `a ${nome}`
}

function linkGiorno(scuolaId: string, giorno: string): string {
  return `/admin/timbrature?sede=${scuolaId}&giorno=${giorno}`
}

export function decidiMessaggi(p: {
  regole: RegoleSede
  /**
   * L'ultimo aggiornamento delle regole della sede (`timbrature_regole.aggiornata_il`). `attiva_dal` è una DATA: non dice a che
   * ora la sede è stata accesa. Se `attiva_dal` è oggi, l'ultimo aggiornamento è la migliore stima che c'è (è l'ora
   * dell'accensione, o di una modifica successiva: nel dubbio si tace di più, mai di meno): i messaggi di momenti precedenti
   * non partono. Assente = vale solo la finestra dei 60 minuti.
   */
  aggiornataIl?: string | null
  sedeNome: string
  giornate: GiornataPersona[]
  schermo: StatoSchermo | null
  adesso: Date
}): MessaggioTimbrature[] {
  const { regole, giornate, schermo, adesso } = p
  if (!regole.attiva) return []
  const t = adesso.getTime()
  const giorno = dataCivile(adesso)
  const accesaMs = regole.attivaDal === giorno && p.aggiornataIl ? Date.parse(p.aggiornataIl) : Number.NaN
  /** Un messaggio di un momento precedente all'accensione di oggi non ha senso: nessuno poteva ancora timbrare. */
  const dopoAccensione = (momento: number): boolean => Number.isNaN(accesaMs) || momento >= accesaMs
  const sede = nomeBreve(p.sedeNome)
  const link = linkGiorno(regole.scuolaId, giorno)

  // Chi lavora oggi: un giorno di chiusura arriva con `chiusura: true` e turno nullo; l'assente non si attende.
  const lavorano = giornate.filter(
    (g) => g.giorno === giorno && !g.chiusura && g.turno !== null && g.stato !== 'riposo' && g.stato !== 'assente',
  )
  if (lavorano.length === 0) return []

  const istante = (ora: string): number => {
    const iso = istanteCivile(giorno, `${ora}:00`)
    return iso ? Date.parse(iso) : Number.NaN
  }

  // ── 1. lo schermo: dal quarto d'ora prima del primo turno alla fine dell'ultimo ──
  const inizi = lavorano.map((g) => (g.turno as NonNullable<GiornataPersona['turno']>).inizio).sort()
  const fini = lavorano.map((g) => (g.turno as NonNullable<GiornataPersona['turno']>).fine).sort()
  const apre = istante(inizi[0]) - SCHERMO_ANTICIPO_MIN * MIN
  const chiude = istante(fini[fini.length - 1])
  if (t >= apre && t <= chiude) {
    const visto = schermo?.vistoIl ? Date.parse(schermo.vistoIl) : Number.NaN
    const spento = schermo === null || Number.isNaN(visto) || t - visto > SCHERMO_NON_VISTO_MS
    if (spento) {
      // La chiave porta l'ISTANTE ESATTO dell'ultima volta che lo schermo è stato visto, che finché resta spento non cambia:
      // un avviso per spegnimento (spento dalla sera prima = un avviso in tutta la giornata). Il freno per la rete che cade e
      // torna di continuo sta in `eseguiControlloTimbrature`: non più di un avviso ogni 30 minuti per sede, senza creare la chiave.
      const momento = `s${schermo?.vistoIl ?? 'mai'}`
      // Con lo schermo spento nessuno può timbrare: dire chi non l'ha fatto sarebbe dare la colpa alle persone.
      return [
        {
          tipo: 'timbrature_schermo_spento',
          destinatari: 'staff',
          utenteId: null,
          titolo: `Schermo delle timbrature spento · ${sede}`,
          corpo: 'Lo schermo all’ingresso non risponde: le insegnanti non possono timbrare. Controlla che il computer sia acceso e la pagina aperta.',
          link,
          momento,
        },
      ]
    }
  }

  const messaggi: MessaggioTimbrature[] = []

  // ── 2-4. le entrate, un gruppo per ogni ora attesa (l'inizio del turno, o l'entrata concordata) ──
  const perOra = new Map<string, GiornataPersona[]>()
  for (const g of lavorano) {
    const ora = g.oraAttesa as string
    perOra.set(ora, [...(perOra.get(ora) ?? []), g])
  }
  for (const [ora, attese] of perOra) {
    const inizio = istante(ora)
    const tolleranza = Math.max((attese[0].turno as NonNullable<GiornataPersona['turno']>).tolleranzaMin, 1)
    const quandoPromemoria = inizio + PROMEMORIA_DOPO_MIN * MIN
    const quandoAvviso = inizio + tolleranza * MIN
    const senzaEntrata = attese.filter((g) => g.entrata === null)

    // «Nessuna ha timbrato» si misura sull'istante dell'avviso (o su adesso, se è prima): così il risultato non cambia
    // se un'insegnante arriva dopo, e un giro ripreso più tardi decide come avrebbe deciso allora.
    const riferimento = Math.min(t, quandoAvviso)
    // «Nessuna» vale per la SEDE intera: se chi attacca alle 7:30 ha timbrato, le tre delle 8:00 che mancano non sono una sede chiusa.
    const nessuna =
      attese.length >= SOGLIA_NESSUNA &&
      lavorano.every((g) => g.entrata === null || Date.parse(g.entrata) > riferimento)

    if (!nessuna && dopoAccensione(quandoPromemoria) && t >= quandoPromemoria && t < quandoPromemoria + FINESTRA_MS) {
      for (const g of senzaEntrata) {
        messaggi.push({
          tipo: 'timbrature_promemoria',
          destinatari: 'insegnante',
          utenteId: g.utenteId,
          titolo: 'Ricordati di timbrare l’entrata',
          corpo: 'Oggi non risulta ancora la tua entrata. Timbra dallo schermo all’ingresso.',
          link: '/teacher/timbrature',
          momento: ora,
        })
      }
    }

    if (dopoAccensione(quandoAvviso) && t >= quandoAvviso && t < quandoAvviso + FINESTRA_MS && senzaEntrata.length > 0) {
      if (nessuna) {
        messaggi.push({
          tipo: 'timbrature_nessuna',
          destinatari: 'staff',
          utenteId: null,
          titolo: `Nessuna timbratura ${inSede(sede)}: sede chiusa o problema?`,
          corpo: `Nessuna delle ${attese.length} insegnanti attese alle ${ora} ha timbrato. Se la sede è chiusa, segnala la chiusura.`,
          link,
          momento: ora,
        })
      } else {
        const n = senzaEntrata.length
        messaggi.push({
          tipo: 'timbrature_non_timbrate',
          destinatari: 'staff',
          utenteId: null,
          titolo: n === 1 ? `1 insegnante non ha ancora timbrato · ${sede}` : `${n} insegnanti non hanno ancora timbrato · ${sede}`,
          corpo: `${n === 1 ? 'Attesa' : 'Attese'} alle ${ora}. Apri le timbrature per decidere.`,
          link,
          momento: ora,
        })
      }
    }
  }

  // ── 3. le uscite: a fine turno + 15, a chi è entrata e non è uscita ──
  for (const g of lavorano) {
    // Conta l'ULTIMA timbratura valida: chi esce alle 12 e rientra alle 13 deve ancora timbrare l'uscita.
    const ultima = [...g.timbrature].sort((a, b) => Date.parse(a.avvenutaIl) - Date.parse(b.avvenutaIl)).pop()
    const versoUltima = ultima?.verso ?? (g.uscita !== null && g.entrata !== null && g.uscita >= g.entrata ? 'uscita' : 'entrata')
    if (g.entrata === null || versoUltima !== 'entrata') continue
    const fine = istante((g.turno as NonNullable<GiornataPersona['turno']>).fine) + USCITA_DOPO_MIN * MIN
    if (dopoAccensione(fine) && t >= fine && t < fine + FINESTRA_MS) {
      messaggi.push({
        tipo: 'timbrature_promemoria',
        destinatari: 'insegnante',
        utenteId: g.utenteId,
        titolo: 'Ricordati di timbrare l’uscita',
        corpo: 'Oggi non risulta ancora la tua uscita. Timbra dallo schermo all’ingresso.',
        link: '/teacher/timbrature',
        momento: `u${(g.turno as NonNullable<GiornataPersona['turno']>).fine}`,
      })
    }
  }

  return messaggi
}

// ─── la parte che manda ────────────────────────────────────────────────────────

export interface EsitoControllo {
  ok: boolean
  sedi: number
  /** Avvisi allo staff davvero NUOVI (non già in coda da un giro precedente). */
  avvisi: number
  /** Promemoria alle insegnanti davvero NUOVI. */
  promemoria: number
  /** `avvisi + promemoria`: la route spedisce la push solo se è maggiore di zero. */
  nuovi: number
}

interface RigaSede {
  id: string
  nome: string
}

/** Chiavi lette per volta: sono lunghe (~110 caratteri) e PostgREST le mette in query string. */
const CHIAVI_PER_QUERY = 20

/**
 * Quali chiavi di deduplica esistono già. Un errore si registra e vale «nessuna esiste»: il database tiene comunque una riga sola
 * per chiave, si rischia solo di contare per nuovo un messaggio vecchio. La colonna assente (database non migrato) è silenziosa.
 */
async function chiaviEsistenti(db: SupabaseClient, chiavi: string[]): Promise<Set<string>> {
  const trovate = new Set<string>()
  for (const blocco of aBlocchi(chiavi, CHIAVI_PER_QUERY)) {
    const { data, error } = await db.from('notifiche').select('chiave_dedup').in('chiave_dedup', blocco)
    if (error) {
      if (fallimento(error).motivo !== 'funzione-assente') {
        logEvento('cron', 'warn', { operazione: OPERAZIONE_CONTROLLO_TIMBRATURE, esito: 'chiavi-non-lette', msg: `${OPERAZIONE_CONTROLLO_TIMBRATURE}: chiavi già usate non lette, si manda e decide il database` }, error)
      }
      return new Set()
    }
    for (const r of (data ?? []) as Array<{ chiave_dedup: string | null }>) if (r.chiave_dedup) trovate.add(r.chiave_dedup)
  }
  return trovate
}

/** Fra due avvisi di «schermo spento» della stessa sede e dello stesso giorno passano almeno 30 minuti. */
const PAUSA_AVVISI_SCHERMO_MS = 30 * 60 * 1000

/**
 * C'è già un avviso di schermo spento di questa sede partito negli ultimi 30 minuti? La lettura passa dall'indice sull'utente
 * (`idx_notifiche_utente`): destinatari = lo staff della sede, quello stesso a cui va l'avviso (responsabile compreso), e righe con
 * `tipo` e `entita_id` (= la sede) dell'avviso. Niente `like` sulla chiave: non usa nessun indice e scorrerebbe tutta la tabella.
 * Il tempo si confronta con l'orologio passato alla funzione, non con quello del database. Elenco vuoto = non si legge niente.
 * Lettura fallita = no, si manda: meglio un avviso in più.
 */
async function avvisoSchermoRecente(db: SupabaseClient, scuolaId: string, staff: string[], adesso: Date): Promise<boolean> {
  if (staff.length === 0) return false
  const da = new Date(adesso.getTime() - PAUSA_AVVISI_SCHERMO_MS).toISOString()
  const { data, error } = await db
    .from('notifiche')
    .select('chiave_dedup')
    .in('utente_id', staff)
    .eq('tipo', 'timbrature_schermo_spento')
    .eq('entita_id', scuolaId)
    .gte('creato_il', da)
    .limit(1)
  if (error) {
    if (fallimento(error).motivo !== 'funzione-assente') {
      logEvento('cron', 'warn', { operazione: OPERAZIONE_CONTROLLO_TIMBRATURE, esito: 'avviso-schermo-non-letto', msg: `${OPERAZIONE_CONTROLLO_TIMBRATURE}: avvisi di schermo spento recenti non letti, si manda` }, error)
    }
    return false
  }
  return ((data ?? []) as unknown[]).length > 0
}

/** Il giro intero. Tabelle assenti (CI, prima del merge) = giro vuoto con esito ok. Non lancia: `ok: false` se qualcosa è andato storto. */
export async function eseguiControlloTimbrature(db: SupabaseClient, adesso: Date): Promise<EsitoControllo> {
  const operazione = OPERAZIONE_CONTROLLO_TIMBRATURE
  const vuoto: EsitoControllo = { ok: true, sedi: 0, avvisi: 0, promemoria: 0, nuovi: 0 }
  try {
    const regole = await leggiRegole(db)
    if (!regole.ok) {
      if (regole.motivo === 'funzione-assente') {
        logEvento('cron', 'info', { operazione, esito: 'funzione-spenta', msg: `${operazione}: tabelle non ancora create, giro vuoto` })
        return vuoto
      }
      logErrore({ operazione, evento: 'cron', stato: 500 }, regole.error)
      return { ...vuoto, ok: false }
    }
    const accese = regole.data.filter((r) => r.attiva)
    if (accese.length === 0) return vuoto
    const ids = accese.map((r) => r.scuolaId)

    const sedi = await db.from('schools').select('id, nome').in('id', ids)
    if (sedi.error) {
      logErrore({ operazione, evento: 'cron', stato: 500 }, sedi.error)
      return { ...vuoto, ok: false }
    }
    const nomi = new Map(((sedi.data ?? []) as RigaSede[]).map((s) => [s.id, s.nome]))

    const schermi = await db.from('timbrature_schermi').select('scuola_id, visto_il').in('scuola_id', ids)
    if (schermi.error) {
      const f = fallimento(schermi.error)
      if (f.motivo === 'funzione-assente') return vuoto
      logErrore({ operazione, evento: 'cron', stato: 500 }, schermi.error)
      return { ...vuoto, ok: false }
    }
    const statoSchermi = new Map(
      ((schermi.data ?? []) as Array<{ scuola_id: string; visto_il: string | null }>).map((s) => [s.scuola_id, { vistoIl: s.visto_il }]),
    )

    // L'ora dell'ultimo aggiornamento delle regole: serve solo a non avvisare per ore precedenti all'accensione di oggi.
    // Non è indispensabile: se non si legge, vale la finestra dei 60 minuti.
    const regoleAgg = await db.from('timbrature_regole').select('scuola_id, aggiornata_il').in('scuola_id', ids)
    if (regoleAgg.error && fallimento(regoleAgg.error).motivo !== 'funzione-assente') {
      logEvento('cron', 'warn', { operazione, esito: 'accensione-non-letta', msg: `${operazione}: ora di accensione non letta` }, regoleAgg.error)
    }
    const aggiornate = new Map(
      ((regoleAgg.error ? [] : regoleAgg.data ?? []) as Array<{ scuola_id: string; aggiornata_il: string | null }>).map((r) => [r.scuola_id, r.aggiornata_il]),
    )

    const giorno = dataCivile(adesso)
    let ok = true
    let avvisi = 0
    let promemoria = 0

    for (const r of accese) {
      const g = await leggiGiornate(db, { regole: r, dal: giorno, al: giorno, adesso })
      if (!g.ok) {
        if (g.motivo !== 'funzione-assente') {
          ok = false
          logErrore({ operazione, evento: 'cron', stato: 500 }, g.error)
        }
        continue
      }
      const messaggi = decidiMessaggi({
        regole: r,
        aggiornataIl: aggiornate.get(r.scuolaId) ?? null,
        sedeNome: nomi.get(r.scuolaId) ?? 'sede',
        giornate: g.data,
        schermo: statoSchermi.get(r.scuolaId) ?? null,
        adesso,
      })
      if (messaggi.length === 0) continue

      const staff = messaggi.some((m) => m.destinatari === 'staff') ? await destinatariStaff(db, r) : []
      const chiave = (m: MessaggioTimbrature, uid: string) => `timbrature:${m.tipo}:${r.scuolaId}:${giorno}:${m.momento}:${uid}`
      const conDestinatari = messaggi
        .map((m) => ({ m, utenteIds: m.destinatari === 'staff' ? staff : m.utenteId ? [m.utenteId] : [] }))
        .filter((x) => x.utenteIds.length > 0)

      // Un tipo spento dalla sede non produce mai la sua chiave: contarlo per «nuovo» a ogni giro lancerebbe la spedizione a
      // vuoto ogni 5 minuti e farebbe un battito falso. `notificaEvento` rifà lo stesso controllo (con la cache), ma qui serve prima.
      const abilitati = new Map<string, boolean>()
      for (const tipo of new Set(conDestinatari.map((x) => x.m.tipo))) {
        abilitati.set(tipo, await isNotificaAbilitata(db, tipo, r.scuolaId))
      }
      const abilitatiOra = conDestinatari.filter((x) => abilitati.get(x.m.tipo) !== false)

      // Schermo spento: se per questa sede e questo giorno ne è già partito uno negli ultimi 30 minuti si salta SENZA creare la chiave,
      // così al giro dopo si riprova e uno spegnimento lungo arriva sempre (al più 30 minuti dopo).
      const haSchermo = abilitatiOra.some((x) => x.m.tipo === 'timbrature_schermo_spento')
      const schermoZittito = haSchermo && (await avvisoSchermoRecente(db, r.scuolaId, staff, adesso))
      const daMandare = abilitatiOra.filter((x) => !(schermoZittito && x.m.tipo === 'timbrature_schermo_spento'))

      // Nuovo = almeno un destinatario senza la sua chiave. Un messaggio già in coda non si conta e non fa partire la push.
      const esistenti = await chiaviEsistenti(db, daMandare.flatMap((x) => x.utenteIds.map((u) => chiave(x.m, u))))
      for (const { m, utenteIds } of daMandare) {
        if (utenteIds.every((u) => esistenti.has(chiave(m, u)))) continue
        await notificaEvento(db, {
          tipo: m.tipo,
          scuolaId: r.scuolaId,
          utenteIds,
          titolo: m.titolo,
          corpo: m.corpo,
          link: m.link,
          entitaTipo: 'timbrature',
          entitaId: r.scuolaId,
          // Subito: un avviso del mattino con dieci minuti di attesa arriva dopo la fine del problema.
          bufferMin: 0,
          chiaveDedup: (uid) => chiave(m, uid),
        })
        if (m.destinatari === 'staff') avvisi++
        else promemoria++
      }
    }

    return { ok, sedi: accese.length, avvisi, promemoria, nuovi: avvisi + promemoria }
  } catch (err) {
    logErrore({ operazione, evento: 'cron', stato: 500 }, err)
    return { ...vuoto, ok: false }
  }
}

/**
 * Responsabile della sede (solo se è ancora in direzione: stessa regola del «posto vacante» del quadro) + segreteria,
 * una sola volta ciascuno. Se la verifica del responsabile fallisce si avvisa comunque lui: meglio un avviso in più.
 */
async function destinatariStaff(db: SupabaseClient, regole: RegoleSede): Promise<string[]> {
  const segreteria = await staffScuola(db, regole.scuolaId, ['segreteria'])
  const incarica = await responsabileInCarica(db, regole)
  let responsabile: string | null
  if (incarica.ok) responsabile = incarica.data
  else {
    logErrore({ operazione: 'timbrature/destinatariStaff', stato: 500 }, incarica.error)
    responsabile = regole.responsabileId
  }
  return [...new Set([...(responsabile ? [responsabile] : []), ...segreteria])]
}
