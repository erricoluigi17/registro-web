import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { personaleSede } from '@/lib/timbrature/dati'
import { leggiTutte } from '@/lib/timbrature/lettura-admin'
import {
  contestoSede,
  dataNonModificabile,
  intervalloNonValido,
  gate,
  guasto,
  guastoDb,
  logRiga,
  nonTrovato,
  rifiuta,
  rispostaOk,
  turnoGiaIniziato,
  verificaPersona,
} from '@/lib/timbrature/route-sede'
import { dataZ, oraZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `GET/POST/PATCH /api/admin/timbrature/turni` — le eccezioni all'orario di sede, per persona e giorno della settimana
 * (1 lunedì … 6 sabato). Inizio e fine nulli = quel giorno non lavora. Una riga nuova con la stessa data di inizio vince
 * su quella vecchia (`creato_il` più recente). Si cambia solo da domani in poi (da oggi finché la sede non è mai stata accesa): cambiare il passato
 * ricalcolerebbe i giorni già conteggiati. `PATCH { id, al }` chiude un'eccezione da oggi in poi, mai allungandola.
 */
const queryGet = z.object({ scuola_id: sedeZ, utente_id: uuidZ.optional() })
const postSchema = z
  .object({
    scuola_id: sedeZ,
    utente_id: uuidZ,
    giorno_settimana: z.number().int().min(1).max(6),
    inizio: oraZ.nullish(),
    fine: oraZ.nullish(),
    dal: dataZ,
    al: dataZ.nullish(),
  })
  .superRefine((v, ctx) => {
    const senza = !v.inizio && !v.fine
    const completo = !!v.inizio && !!v.fine
    if (!senza && !completo) ctx.addIssue({ code: 'custom', path: ['fine'], message: 'Inizio e fine insieme, o nessuno' })
    if (completo && (v.fine as string) <= (v.inizio as string)) {
      ctx.addIssue({ code: 'custom', path: ['fine'], message: 'La fine segue l’inizio' })
    }
    if (v.al && v.al < v.dal) ctx.addIssue({ code: 'custom', path: ['al'], message: 'La fine precede l’inizio' })
  })
const queryDelete = z.object({ scuola_id: sedeZ, id: uuidZ })
const patchSchema = z.object({ scuola_id: sedeZ, id: uuidZ, al: dataZ })

const OP_GET = 'admin/timbrature/turni:GET'
const OP_POST = 'admin/timbrature/turni:POST'
const OP_PATCH = 'admin/timbrature/turni:PATCH'
const OP_DELETE = 'admin/timbrature/turni:DELETE'

const hhmm = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, 5) : null)

export const GET = withRoute('admin/timbrature/turni:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryGet)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_GET)
  if ('response' in c) return c.response
  const { db, scuolaId } = c.ctx

  const righe = await leggiTutte(() => {
    let query = db
      .from('turni_personale')
      .select('id, utente_id, giorno_settimana, inizio, fine, dal, al, creato_il')
      .eq('scuola_id', scuolaId)
    if (q.data.utente_id) query = query.eq('utente_id', q.data.utente_id)
    return query
  })
  if (!righe.ok) return guasto(OP_GET, righe)
  const pers = await personaleSede(db, scuolaId, { dal: '0001-01-01', al: '9999-12-31' })
  if (!pers.ok) return guasto(OP_GET, pers)
  const anagrafe = new Map(pers.data.map((p) => [p.utenteId, p]))
  const turni = righe.data
    .filter((r) => anagrafe.has(String(r.utente_id)))
    .map((r) => {
      const p = anagrafe.get(String(r.utente_id))
      return {
        id: String(r.id),
        utenteId: String(r.utente_id),
        nome: p?.nome ?? '',
        cognome: p?.cognome ?? '',
        giornoSettimana: Number(r.giorno_settimana),
        inizio: hhmm(r.inizio),
        fine: hhmm(r.fine),
        dal: String(r.dal),
        al: (r.al as string | null) ?? null,
      }
    })
    .sort((a, b) => (a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : 0))
  // Le insegnanti attuali, anche a sede spenta: le eccezioni si inseriscono prima di accendere.
  const attuali = await personaleSede(db, scuolaId)
  if (!attuali.ok) return guasto(OP_GET, attuali)
  const persone = attuali.data.map((p) => ({ utenteId: p.utenteId, nome: p.nome, cognome: p.cognome }))
  return rispostaOk({ turni, persone })
})

export const POST = withRoute('admin/timbrature/turni:POST', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, postSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_POST)
  if ('response' in c) return c.response
  const { db, scuolaId, adesso, user } = c.ctx
  const v = b.data

  const rifiuto = await verificaPersona(c.ctx, OP_POST, v.utente_id)
  if (rifiuto) return rifiuto
  // Un turno vale da domani (da oggi finché la sede non è mai stata accesa: nessun giorno è ancora contato).
  const oggi = dataCivile(adesso)
  if (v.dal < (c.ctx.regole.attivaDal === null ? oggi : sommaGiorni(oggi, 1))) {
    return rifiuta(OP_POST, 'data-passata', scuolaId, dataNonModificabile(), { utente_id: v.utente_id })
  }

  const { data, error } = await db
    .from('turni_personale')
    .insert({
      utente_id: v.utente_id,
      scuola_id: scuolaId,
      giorno_settimana: v.giorno_settimana,
      inizio: v.inizio ? `${v.inizio}:00` : null,
      fine: v.fine ? `${v.fine}:00` : null,
      dal: v.dal,
      al: v.al ?? null,
      creato_da: user.id,
    })
    .select('id')
    .single()
  if (error) return guastoDb(OP_POST, error, scuolaId)
  logRiga(OP_POST, 'turno-registrato', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})

export const PATCH = withRoute('admin/timbrature/turni:PATCH', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, patchSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_PATCH)
  if ('response' in c) return c.response
  const { db, scuolaId, adesso } = c.ctx

  const letto = await db.from('turni_personale').select('id, dal, al').eq('id', b.data.id).eq('scuola_id', scuolaId)
  if (letto.error) return guastoDb(OP_PATCH, letto.error, scuolaId)
  const riga = ((letto.data ?? []) as Array<{ id: string; dal: string; al: string | null }>)[0]
  if (!riga) return rifiuta(OP_PATCH, 'non-trovato', scuolaId, nonTrovato(), { id: b.data.id })
  // Si chiude da oggi in poi (i giorni già passati restano com'erano), mai prima dell'inizio e mai allungando.
  const oggi = dataCivile(adesso)
  if (b.data.al < riga.dal) return rifiuta(OP_PATCH, 'intervallo', scuolaId, intervalloNonValido(), { id: riga.id })
  if (b.data.al < oggi || (riga.al !== null && b.data.al > riga.al)) {
    return rifiuta(OP_PATCH, 'data-passata', scuolaId, dataNonModificabile())
  }

  const { error } = await db.from('turni_personale').update({ al: b.data.al }).eq('id', b.data.id).eq('scuola_id', scuolaId)
  if (error) return guastoDb(OP_PATCH, error, scuolaId)
  logRiga(OP_PATCH, 'turno-chiuso', scuolaId, 1)
  return rispostaOk({ success: true })
})

/**
 * `DELETE ?id=` — toglie DAVVERO un'eccezione non ancora iniziata (`dal` dopo oggi): non ha prodotto nessun conto, quindi
 * non lascia niente da conservare. Una già iniziata si chiude con `PATCH` (`al` = oggi: da domani torna l'orario di sede).
 */
export const DELETE = withRoute('admin/timbrature/turni:DELETE', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryDelete)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_DELETE)
  if ('response' in c) return c.response
  const { db, scuolaId, adesso } = c.ctx

  const letto = await db
    .from('turni_personale')
    .select('id, utente_id, dal, al')
    .eq('id', q.data.id)
    .eq('scuola_id', scuolaId)
  if (letto.error) return guastoDb(OP_DELETE, letto.error, scuolaId)
  const riga = ((letto.data ?? []) as Array<{ id: string; utente_id: string; dal: string; al: string | null }>)[0]
  if (!riga) return rifiuta(OP_DELETE, 'non-trovato', scuolaId, nonTrovato(), { id: q.data.id })
  if (riga.dal <= dataCivile(adesso)) {
    return rifiuta(OP_DELETE, 'gia-iniziato', scuolaId, turnoGiaIniziato(), { id: riga.id, utente_id: riga.utente_id })
  }
  const { error } = await db.from('turni_personale').delete().eq('id', riga.id).eq('scuola_id', scuolaId)
  if (error) return guastoDb(OP_DELETE, error, scuolaId)
  logRiga(OP_DELETE, 'turno-tolto', scuolaId, 1, {
    id: riga.id,
    utente_id: riga.utente_id,
    dal: String(riga.dal),
    al: riga.al === null ? null : String(riga.al),
  })
  return rispostaOk({ success: true })
})
