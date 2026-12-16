import type { SupabaseClient } from '@supabase/supabase-js'
import { dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { staffScuola } from '@/lib/notifiche/destinatari'
import { notificaEvento } from '@/lib/notifiche/triggers'
import { eseguiDispatch } from '@/lib/push/dispatch'
import { fallimento, leggiGiornate, leggiRegole, type GiornataPersona, type RegoleSede } from './dati'

/**
 * L'AVVISO DEL MATTINO. Il giro ogni 5 minuti (`timbrature_controllo_tick` → `/api/timbrature/controllo/cron`)
 * avvisa lo staff di chi non ha timbrato e ricorda alle insegnanti di timbrare.
 *
 * Due metà separate di proposito:
 *  · `decidiMessaggi`: funzione PURA (regole, giornate, stato dello schermo, ora → messaggi). Niente database, niente
 *    orologio: si prova con l'ora finta.
 *  · `eseguiControlloTimbrature`: legge, chiama `decidiMessaggi` e MANDA.
 *
 * Il giro non ha memoria: non sa cosa ha già mandato. A non mandare due volte pensa la chiave di deduplica
 * (`notifiche.chiave_dedup`, unica e permanente); a non mandare messaggi vecchi pensa la finestra di 60 minuti.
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
  sedeNome: string
  giornate: GiornataPersona[]
  schermo: StatoSchermo | null
  adesso: Date
}): MessaggioTimbrature[] {
  const { regole, giornate, schermo, adesso } = p
  if (!regole.attiva) return []
  const t = adesso.getTime()
  const giorno = dataCivile(adesso)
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
  const daInizioGiorno = istante('00:00')

  // ── 1. lo schermo: dal quarto d'ora prima del primo turno alla fine dell'ultimo ──
  const inizi = lavorano.map((g) => (g.turno as NonNullable<GiornataPersona['turno']>).inizio).sort()
  const fini = lavorano.map((g) => (g.turno as NonNullable<GiornataPersona['turno']>).fine).sort()
  const apre = istante(inizi[0]) - SCHERMO_ANTICIPO_MIN * MIN
  const chiude = istante(fini[fini.length - 1])
  if (t >= apre && t <= chiude) {
    const visto = schermo?.vistoIl ? Date.parse(schermo.vistoIl) : Number.NaN
    const spento = schermo === null || Number.isNaN(visto) || t - visto > SCHERMO_NON_VISTO_MS
    if (spento) {
      // Un avviso all'ora al massimo: lo schermo spento resta spento a ogni giro, e lo staff non va sommerso.
      const ora = Math.floor((t - daInizioGiorno) / (60 * MIN))
      // Con lo schermo spento nessuno può timbrare: dire chi non l'ha fatto sarebbe dare la colpa alle persone.
      return [
        {
          tipo: 'timbrature_schermo_spento',
          destinatari: 'staff',
          utenteId: null,
          titolo: `Schermo delle timbrature spento · ${sede}`,
          corpo: 'Lo schermo all’ingresso non risponde: le insegnanti non possono timbrare. Controlla che il computer sia acceso e la pagina aperta.',
          link,
          momento: `h${ora}`,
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
    const nessuna =
      attese.length >= SOGLIA_NESSUNA && attese.every((g) => g.entrata === null || Date.parse(g.entrata) > riferimento)

    if (!nessuna && t >= quandoPromemoria && t < quandoPromemoria + FINESTRA_MS) {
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

    if (t >= quandoAvviso && t < quandoAvviso + FINESTRA_MS && senzaEntrata.length > 0) {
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
          corpo: `Attese alle ${ora}. Apri le timbrature per decidere.`,
          link,
          momento: ora,
        })
      }
    }
  }

  // ── 3. le uscite: a fine turno + 15, a chi è entrata e non è uscita ──
  for (const g of lavorano) {
    if (g.entrata === null || g.uscita !== null) continue
    const fine = istante((g.turno as NonNullable<GiornataPersona['turno']>).fine) + USCITA_DOPO_MIN * MIN
    if (t >= fine && t < fine + FINESTRA_MS) {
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
  avvisi: number
  promemoria: number
}

interface RigaSede {
  id: string
  nome: string
}

/** Il giro intero. Tabelle assenti (CI, prima del merge) = giro vuoto con esito ok. Non lancia: `ok: false` se qualcosa è andato storto. */
export async function eseguiControlloTimbrature(db: SupabaseClient, adesso: Date): Promise<EsitoControllo> {
  const operazione = OPERAZIONE_CONTROLLO_TIMBRATURE
  const vuoto: EsitoControllo = { ok: true, sedi: 0, avvisi: 0, promemoria: 0 }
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

    const giorno = dataCivile(adesso)
    let ok = true
    let avvisi = 0
    let promemoria = 0
    let partiti = 0

    for (const r of accese) {
      const g = await leggiGiornate(db, { regole: r, dal: giorno, al: giorno, adesso })
      if (!g.ok) {
        if (g.motivo !== 'funzione-assente') {
          ok = false
          logErrore({ operazione, evento: 'cron', stato: 500, scuola_id: r.scuolaId }, g.error)
        }
        continue
      }
      const messaggi = decidiMessaggi({
        regole: r,
        sedeNome: nomi.get(r.scuolaId) ?? 'sede',
        giornate: g.data,
        schermo: statoSchermi.get(r.scuolaId) ?? null,
        adesso,
      })
      if (messaggi.length === 0) continue

      const staff = messaggi.some((m) => m.destinatari === 'staff') ? await destinatariStaff(db, r) : []
      for (const m of messaggi) {
        const utenteIds = m.destinatari === 'staff' ? staff : m.utenteId ? [m.utenteId] : []
        if (utenteIds.length === 0) continue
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
          chiaveDedup: (uid) => `timbrature:${m.tipo}:${r.scuolaId}:${giorno}:${m.momento}:${uid}`,
        })
        partiti++
        if (m.destinatari === 'staff') avvisi++
        else promemoria++
      }
    }

    // Come la chat: le righe sono in coda, il giro della push le spedisce adesso e non fra cinque minuti.
    if (partiti > 0) {
      try {
        await eseguiDispatch({ origine: 'chat' })
      } catch (err) {
        // La push può ancora partire dal giro ogni 5 minuti: il guasto si registra, il giro non fallisce per questo.
        logEvento('cron', 'warn', { operazione, esito: 'dispatch-non-eseguito', msg: `${operazione}: push immediata non riuscita, parte col giro normale` }, err)
      }
    }

    return { ok, sedi: accese.length, avvisi, promemoria }
  } catch (err) {
    logErrore({ operazione, evento: 'cron', stato: 500 }, err)
    return { ...vuoto, ok: false }
  }
}

/** Responsabile della sede + segreteria, una sola volta ciascuno. */
async function destinatariStaff(db: SupabaseClient, regole: RegoleSede): Promise<string[]> {
  const segreteria = await staffScuola(db, regole.scuolaId, ['segreteria'])
  return [...new Set([...(regole.responsabileId ? [regole.responsabileId] : []), ...segreteria])]
}
