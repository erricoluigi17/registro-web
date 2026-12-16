import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { leggiTutte } from '@/lib/timbrature/lettura-admin'
import {
  contestoSede,
  dataTroppoIndietro,
  gate,
  guasto,
  guastoDb,
  logRiga,
  nonTrovato,
  rifiuta,
  rispostaOk,
} from '@/lib/timbrature/route-sede'
import { dataZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `GET/POST/DELETE /api/admin/timbrature/chiusure` — i giorni in cui la sede è chiusa (festivi, neve, ponti):
 * non sono «non timbrati». Si può registrare anche una chiusura già passata, al massimo 60 giorni indietro: è una
 * correzione firmata. `DELETE` non cancella: scrive `annullata_da` e `annullata_il` (stesso limite di 60 giorni), e da
 * quel momento ogni lettura, il calcolo e il giro del mattino la ignorano; l'Excel la elenca a parte come annullata.
 */
const queryGet = z.object({ scuola_id: sedeZ })
const postSchema = z
  .object({ scuola_id: sedeZ, dal: dataZ, al: dataZ })
  .refine((v) => v.al >= v.dal, { message: 'La fine precede l’inizio', path: ['al'] })
const queryDelete = z.object({ scuola_id: sedeZ, id: uuidZ })

const OP_GET = 'admin/timbrature/chiusure:GET'
const OP_POST = 'admin/timbrature/chiusure:POST'
const OP_DELETE = 'admin/timbrature/chiusure:DELETE'
const GIORNI_INDIETRO = 60

export const GET = withRoute('admin/timbrature/chiusure:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryGet)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_GET)
  if ('response' in c) return c.response
  const { db, scuolaId } = c.ctx
  const righe = await leggiTutte(() =>
    db.from('timbrature_chiusure').select('id, dal, al').eq('scuola_id', scuolaId).is('annullata_il', null),
  )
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
  const { db, scuolaId, user, adesso } = c.ctx
  const limite = sommaGiorni(dataCivile(adesso), -GIORNI_INDIETRO)
  if (b.data.dal < limite) return rifiuta(OP_POST, 'troppo-indietro', scuolaId, dataTroppoIndietro())
  const { data, error } = await db
    .from('timbrature_chiusure')
    .insert({ scuola_id: scuolaId, dal: b.data.dal, al: b.data.al, creata_da: user.id })
    .select('id')
    .single()
  if (error) return guastoDb(OP_POST, error, scuolaId)
  const id = (data as { id: string } | null)?.id ?? null
  logRiga(OP_POST, 'chiusura-registrata', scuolaId, 1, { id, dal: b.data.dal, al: b.data.al })
  return rispostaOk({ success: true, id }, 201)
})

export const DELETE = withRoute('admin/timbrature/chiusure:DELETE', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryDelete)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_DELETE)
  if ('response' in c) return c.response
  const { db, scuolaId, user, adesso } = c.ctx
  const limite = sommaGiorni(dataCivile(adesso), -GIORNI_INDIETRO)

  const trovata = await db
    .from('timbrature_chiusure')
    .select('id, dal, al')
    .eq('id', q.data.id)
    .eq('scuola_id', scuolaId)
    .is('annullata_il', null)
  if (trovata.error) return guastoDb(OP_DELETE, trovata.error, scuolaId)
  const riga = ((trovata.data ?? []) as Array<{ id: string; dal: string; al: string }>)[0]
  if (!riga) return rifiuta(OP_DELETE, 'non-trovata', scuolaId, nonTrovato(), { id: q.data.id })
  if (riga.dal < limite) return rifiuta(OP_DELETE, 'troppo-indietro', scuolaId, dataTroppoIndietro(), { id: riga.id })

  // Non si cancella: si annulla con la firma, perché il registro non perde niente.
  const { data, error } = await db
    .from('timbrature_chiusure')
    .update({ annullata_da: user.id, annullata_il: adesso.toISOString() })
    .eq('id', riga.id)
    .eq('scuola_id', scuolaId)
    .is('annullata_il', null)
    .select('id')
  if (error) return guastoDb(OP_DELETE, error, scuolaId)
  if (((data ?? []) as unknown[]).length === 0) return rifiuta(OP_DELETE, 'non-trovata', scuolaId, nonTrovato(), { id: riga.id })
  logRiga(OP_DELETE, 'chiusura-annullata', scuolaId, 1, { id: riga.id, dal: String(riga.dal), al: String(riga.al) })
  return rispostaOk({ success: true })
})
