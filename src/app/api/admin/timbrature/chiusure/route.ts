import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { leggiTutte } from '@/lib/timbrature/lettura-admin'
import {
  contestoSede,
  gate,
  guasto,
  guastoDb,
  logRiga,
  nonTrovato,
  rispostaOk,
} from '@/lib/timbrature/route-sede'
import { dataZ, sedeZ, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `GET/POST/DELETE /api/admin/timbrature/chiusure` — i giorni in cui la sede è chiusa (festivi, neve, ponti):
 * non sono «non timbrati». Si può registrare anche una chiusura già passata: è una correzione firmata, e il quadro
 * del mese la mostra come riposo.
 */
const queryGet = z.object({ scuola_id: sedeZ })
const postSchema = z
  .object({ scuola_id: sedeZ, dal: dataZ, al: dataZ })
  .refine((v) => v.al >= v.dal, { message: 'La fine precede l’inizio', path: ['al'] })
const queryDelete = z.object({ scuola_id: sedeZ, id: uuidZ })

const OP_GET = 'admin/timbrature/chiusure:GET'
const OP_POST = 'admin/timbrature/chiusure:POST'
const OP_DELETE = 'admin/timbrature/chiusure:DELETE'

export const GET = withRoute('admin/timbrature/chiusure:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryGet)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_GET)
  if ('response' in c) return c.response
  const { db, scuolaId } = c.ctx
  const righe = await leggiTutte(() => db.from('timbrature_chiusure').select('id, dal, al').eq('scuola_id', scuolaId))
  if (!righe.ok) return guasto(OP_GET, righe)
  const chiusure = righe.data
    .map((r) => ({ id: String(r.id), dal: String(r.dal), al: String(r.al) }))
    .sort((a, b) => (a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : 0))
  return rispostaOk({ chiusure })
})

export const POST = withRoute('admin/timbrature/chiusure:POST', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, postSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_POST)
  if ('response' in c) return c.response
  const { db, scuolaId, user } = c.ctx
  const { data, error } = await db
    .from('timbrature_chiusure')
    .insert({ scuola_id: scuolaId, dal: b.data.dal, al: b.data.al, creata_da: user.id })
    .select('id')
    .single()
  if (error) return guastoDb(OP_POST, error)
  logRiga(OP_POST, 'chiusura-registrata', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})

export const DELETE = withRoute('admin/timbrature/chiusure:DELETE', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryDelete)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_DELETE)
  if ('response' in c) return c.response
  const { db, scuolaId } = c.ctx
  const { data, error } = await db
    .from('timbrature_chiusure')
    .delete()
    .eq('id', q.data.id)
    .eq('scuola_id', scuolaId)
    .select('id')
  if (error) return guastoDb(OP_DELETE, error)
  if (((data ?? []) as unknown[]).length === 0) return nonTrovato()
  logRiga(OP_DELETE, 'chiusura-tolta', scuolaId, 1)
  return rispostaOk({ success: true })
})
