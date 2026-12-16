import type { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { RUOLI_DIREZIONE } from '@/lib/auth/predicati-ruolo'
import { logErrore } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { direzioneDellaSede, leggiTutte } from '@/lib/timbrature/lettura-admin'
import type { RegoleSede } from '@/lib/timbrature/dati'
import {
  contestoSede,
  dataNonModificabile,
  gate,
  guasto,
  guastoDb,
  logRiga,
  regoleSalvateAMeta,
  rifiuta,
  responsabileNonDellaDirezione,
  responsabileNonNominato,
  soloResponsabile,
  rispostaOk,
} from '@/lib/timbrature/route-sede'
import { dataZ, oraZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `GET/PUT /api/admin/timbrature/regole` — le regole della sede. Mai il segreto dello schermo: sta in un'altra tabella
 * che qui non si legge. `PUT` solo direzione. Orario e tolleranza si cambiano da oggi in poi (una riga per data di
 * inizio, così i giorni vecchi non si ricalcolano). Accendere scrive `attiva_dal` = oggi e, se manca, la prima riga di
 * orario; senza responsabile non si accende (l'avviso del mattino non avrebbe destinatario). `responsabile_id` lo cambia
 * solo il responsabile in carica, o la direzione se è vuoto, e deve essere una persona della direzione.
 */
const queryGet = z.object({ scuola_id: sedeZ })
const orarioSchema = z
  .object({
    dal: dataZ,
    inizio: oraZ,
    fine: oraZ,
    giorni: z.array(z.number().int().min(1).max(6)).min(1).max(6),
    tolleranza_min: z.number().int().min(1).max(60),
  })
  .refine((o) => o.fine > o.inizio, { message: 'La fine segue l’inizio', path: ['fine'] })
const putSchema = z.object({
  scuola_id: sedeZ,
  attiva: z.boolean().optional(),
  prova_fino_al: dataZ.nullable().optional(),
  qr_secondi: z.number().int().min(5).max(60).optional(),
  cifre_secondi: z.number().int().min(5).max(60).optional(),
  responsabile_id: uuidZ.nullable().optional(),
  orario: orarioSchema.optional(),
})

const OP_GET = 'admin/timbrature/regole:GET'
const OP_PUT = 'admin/timbrature/regole:PUT'

const hhmm = (v: unknown): string => String(v).slice(0, 5)
const conSecondi = (ora: string) => `${ora}:00`

/**
 * Orario e regole si scrivono in passi separati (PostgREST non ha transazioni). Se un passo DOPO la prima scrittura
 * fallisce, il guasto non è un semplice 500: l'orario o la chiusura sono già scritti e la pagina deve dirlo. Riprovare
 * è senza danni: l'orario con la stessa data si riscrive, la chiusura già presente non si duplica. Un guasto di
 * «tabella assente» resta «funzione spenta», come ovunque.
 */
function dopoScrittura(scuolaId: string, error: unknown, scritto: boolean): NextResponse {
  const codice = (error as { code?: unknown } | null)?.code
  const assente = typeof codice === 'string' && ['PGRST205', 'PGRST202', '42P01', '42883', '42703', 'PGRST204'].includes(codice)
  if (!scritto || assente || codice === '23505') return guastoDb(OP_PUT, error, scuolaId)
  logErrore({ operazione: OP_PUT, stato: 500 }, error)
  logRiga(OP_PUT, 'salvata-a-meta', scuolaId)
  return regoleSalvateAMeta()
}

export const GET = withRoute('admin/timbrature/regole:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryGet)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_GET)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, user } = c.ctx

  const orari = await leggiTutte(() =>
    db.from('timbrature_orari_sede').select('id, dal, inizio, fine, giorni, tolleranza_min').eq('scuola_id', scuolaId),
  )
  if (!orari.ok) return guasto(OP_GET, orari)
  const direzione = await direzioneDellaSede(db, scuolaId)
  if (!direzione.ok) return guasto(OP_GET, direzione)
  // Un responsabile archiviato o non più della direzione non c'è più: il posto è vacante e si può nominarne un altro.
  const responsabile = direzione.data.find((p) => p.id === regole.responsabileId) ?? null
  const responsabileId = responsabile?.id ?? null

  return rispostaOk({
    regole: {
      scuolaId,
      attiva: regole.attiva,
      attivaDal: regole.attivaDal,
      provaFinoAl: regole.provaFinoAl,
      qrSecondi: regole.qrSecondi,
      cifreSecondi: regole.cifreSecondi,
      responsabileId,
      spentaDal: regole.spentaDal ?? null,
    },
    orari: orari.data
      .map((r) => ({
        id: String(r.id),
        dal: String(r.dal),
        inizio: hhmm(r.inizio),
        fine: hhmm(r.fine),
        giorni: ((r.giorni as unknown[]) ?? []).map(Number),
        tolleranzaMin: Number(r.tolleranza_min),
      }))
      .sort((a, b) => (a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : 0)),
    responsabile,
    direzione: direzione.data,
    sonoResponsabile: responsabileId === user.id,
    puoModificare: (RUOLI_DIREZIONE as readonly string[]).includes(String(g.user.role)),
  })
})

/**
 * L'UNICO punto che scrive `attiva`: sempre insieme a `spenta_dal` (e a `attiva_dal` alla prima accensione), perché il
 * database accetta ancora una sede spenta senza data e la regola la garantisce solo la route. Un secondo spegnimento
 * non sposta la data; riaccendere non riscrive `attiva_dal`.
 */
function campiAttivazione(attiva: boolean, regole: RegoleSede, oggi: string): Record<string, unknown> {
  if (attiva) {
    return { attiva: true, spenta_dal: null, ...(regole.attivaDal === null ? { attiva_dal: oggi } : {}) }
  }
  // Una sede mai accesa non ha giorni contati: spegnerla non scrive nessuna data.
  if (regole.attivaDal === null) return { attiva: false }
  return { attiva: false, spenta_dal: regole.attiva ? oggi : (regole.spentaDal ?? oggi) }
}

export const PUT = withRoute('admin/timbrature/regole:PUT', async (request: NextRequest) => {
  const g = await gate(request, { soloDirezione: true })
  if ('response' in g) return g.response
  const b = await parseBody(request, putSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_PUT)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso, user } = c.ctx
  const v = b.data
  const oggi = dataCivile(adesso)
  const domani = sommaGiorni(oggi, 1)

  // ── responsabile: lo cambia solo chi lo è in carica, o la direzione se il posto è vuoto o vacante ──
  const direzione = await direzioneDellaSede(db, scuolaId)
  if (!direzione.ok) return guasto(OP_PUT, direzione)
  const inCarica = direzione.data.some((p) => p.id === regole.responsabileId) ? regole.responsabileId : null
  if (v.responsabile_id !== undefined && v.responsabile_id !== inCarica) {
    if (inCarica !== null && inCarica !== user.id) {
      return rifiuta(OP_PUT, 'non-responsabile', scuolaId, soloResponsabile())
    }
    if (v.responsabile_id !== null && !direzione.data.some((p) => p.id === v.responsabile_id)) {
      return rifiuta(OP_PUT, 'responsabile-non-direzione', scuolaId, responsabileNonDellaDirezione())
    }
  }
  const responsabileFinale = v.responsabile_id !== undefined ? v.responsabile_id : inCarica
  const accensione = v.attiva === true && !regole.attiva
  if ((v.attiva === true || v.responsabile_id === null) && (v.attiva ?? regole.attiva) && responsabileFinale === null) {
    return rifiuta(OP_PUT, 'senza-responsabile', scuolaId, responsabileNonNominato(409))
  }

  // ── date: il passato non si riscrive ──
  // L'orario vale da domani (da oggi finché la sede non è mai stata accesa: nessun giorno è ancora contato).
  const maiAccesa = regole.attivaDal === null
  if (v.orario && v.orario.dal < (maiAccesa ? oggi : domani)) {
    return rifiuta(OP_PUT, 'data-passata', scuolaId, dataNonModificabile())
  }
  // Una prova già finita non si cambia; una in corso si accorcia o si allunga, ma da oggi in poi (o si toglie).
  if (v.prova_fino_al !== undefined && v.prova_fino_al !== regole.provaFinoAl) {
    const finita = regole.provaFinoAl !== null && regole.provaFinoAl < oggi
    if (finita || (v.prova_fino_al !== null && v.prova_fino_al < oggi)) {
      return rifiuta(OP_PUT, 'data-passata', scuolaId, dataNonModificabile())
    }
  }

  // ── orari ──
  const esistenti = await db.from('timbrature_orari_sede').select('id, dal').eq('scuola_id', scuolaId)
  if (esistenti.error) return guastoDb(OP_PUT, esistenti.error, scuolaId)
  const orari = (esistenti.data ?? []) as Array<{ id: string; dal: string }>
  let scritto = false // vero dopo la prima scrittura: da lì un guasto lascia il lavoro a metà
  const daScrivere: NonNullable<typeof v.orario>[] = []
  if (accensione && orari.length === 0 && v.orario?.dal !== oggi) {
    daScrivere.push({ dal: oggi, inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranza_min: 10 })
  }
  if (v.orario) daScrivere.push(v.orario)
  for (const o of daScrivere) {
    const campi = {
      inizio: conSecondi(o.inizio),
      fine: conSecondi(o.fine),
      giorni: o.giorni,
      tolleranza_min: o.tolleranza_min,
    }
    const presente = orari.find((r) => r.dal === o.dal)
    // Riscrivere una riga futura la firma di nuovo: chi l'ha toccata per ultimo e quando.
    const r = presente
      ? await db
          .from('timbrature_orari_sede')
          .update({ ...campi, creato_da: user.id, creato_il: adesso.toISOString() })
          .eq('id', presente.id)
          .eq('scuola_id', scuolaId)
      : await db.from('timbrature_orari_sede').insert({ ...campi, scuola_id: scuolaId, dal: o.dal, creato_da: user.id })
    if (r.error) return dopoScrittura(scuolaId, r.error, scritto)
    scritto = true
  }

  // ── riaccensione dopo una pausa: i giorni interi in cui era spenta non sono «non timbrato» ──
  let chiusureAutomatiche = 0
  if (accensione && regole.attivaDal !== null && regole.spentaDal) {
    const primo = sommaGiorni(regole.spentaDal, 1)
    const ultimo = sommaGiorni(oggi, -1)
    // Spenta e riaccesa lo stesso giorno o il giorno dopo: nessun giorno intero, quindi nessuna chiusura (dal > al il
    // database la rifiuterebbe).
    if (primo <= ultimo) {
      // Se una chiusura valida copre già quei giorni (un tentativo precedente interrotto da un errore) non se ne aggiunge una seconda.
      const gia = await db
        .from('timbrature_chiusure')
        .select('id')
        .eq('scuola_id', scuolaId)
        .is('annullata_il', null)
        .lte('dal', primo)
        .gte('al', ultimo)
      if (gia.error) return dopoScrittura(scuolaId, gia.error, scritto)
      if (((gia.data ?? []) as unknown[]).length === 0) {
        const ch = await db.from('timbrature_chiusure').insert({ scuola_id: scuolaId, dal: primo, al: ultimo, creata_da: user.id })
        if (ch.error) return dopoScrittura(scuolaId, ch.error, scritto)
        scritto = true
        chiusureAutomatiche = 1
      }
    }
  }

  // ── regole ──
  const campi: Record<string, unknown> = { aggiornata_da: user.id, aggiornata_il: adesso.toISOString() }
  if (v.attiva !== undefined) Object.assign(campi, campiAttivazione(v.attiva, regole, oggi))
  if (v.prova_fino_al !== undefined) campi.prova_fino_al = v.prova_fino_al
  if (v.qr_secondi !== undefined) campi.qr_secondi = v.qr_secondi
  if (v.cifre_secondi !== undefined) campi.cifre_secondi = v.cifre_secondi
  if (v.responsabile_id !== undefined) campi.responsabile_id = v.responsabile_id
  const riga = await db.from('timbrature_regole').select('scuola_id').eq('scuola_id', scuolaId)
  if (riga.error) return dopoScrittura(scuolaId, riga.error, scritto)
  const scrittura =
    ((riga.data ?? []) as unknown[]).length > 0
      ? await db.from('timbrature_regole').update(campi).eq('scuola_id', scuolaId)
      : await db.from('timbrature_regole').insert({ ...campi, scuola_id: scuolaId })
  if (scrittura.error) return dopoScrittura(scuolaId, scrittura.error, scritto)

  const esito = accensione
    ? regole.attivaDal === null ? 'sede-accesa' : 'sede-riaccesa'
    : v.attiva === false ? 'sede-spenta' : 'regole-aggiornate'
  logRiga(OP_PUT, esito, scuolaId, 1, chiusureAutomatiche ? { chiusure_automatiche: chiusureAutomatiche } : {})
  if (v.responsabile_id !== undefined && v.responsabile_id !== regole.responsabileId) {
    logRiga(OP_PUT, 'responsabile-cambiato', scuolaId, undefined, {
      responsabile_prima: regole.responsabileId,
      responsabile_dopo: v.responsabile_id,
    })
  }
  return rispostaOk({ success: true })
})
