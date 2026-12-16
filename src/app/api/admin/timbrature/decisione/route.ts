import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody } from '@/lib/validation/http'
import { leggiGiornate } from '@/lib/timbrature/dati'
import {
  contestoSede,
  gate,
  guasto,
  guastoDb,
  logRiga,
  rispondi,
  rispostaOk,
  spente,
  verificaPersona,
} from '@/lib/timbrature/route-sede'
import { dataZ, sedeZ, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `POST /api/admin/timbrature/decisione` — la segreteria o la direzione decide se un ritardo era «comunicato» o «non
 * comunicato». Il programma non decide mai. Ogni decisione è una riga nuova e firmata; vale l'ultima, le precedenti
 * restano (la tabella non si modifica). Solo una giornata in ritardo si può decidere.
 */
const schema = z.object({
  scuola_id: sedeZ,
  utente_id: uuidZ,
  giorno: dataZ,
  esito: z.enum(['comunicato', 'non_comunicato']),
})

const STATI_IN_RITARDO = new Set(['ritardo_da_decidere', 'ritardo_comunicato', 'ritardo_non_comunicato'])
const OP = 'admin/timbrature/decisione:POST'

export const POST = withRoute(OP, async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, schema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso, user } = c.ctx
  if (!regole.attiva) return spente()

  const rifiuto = await verificaPersona(c.ctx, OP, b.data.utente_id)
  if (rifiuto) return rifiuto

  const giornate = await leggiGiornate(db, {
    regole,
    dal: b.data.giorno,
    al: b.data.giorno,
    utenteIds: [b.data.utente_id],
    adesso,
  })
  if (!giornate.ok) return guasto(OP, giornate)
  const giornata = giornate.data.find((x) => x.giorno === b.data.giorno)
  if (!giornata || !STATI_IN_RITARDO.has(giornata.stato)) {
    logRiga(OP, 'rifiutato-non-in-ritardo', scuolaId)
    return rispondi(409, 'La giornata non è in ritardo', 'GIORNATA_NON_IN_RITARDO')
  }

  const { data, error } = await db
    .from('ritardi_decisioni')
    .insert({
      utente_id: b.data.utente_id,
      scuola_id: scuolaId,
      giorno: b.data.giorno,
      esito: b.data.esito,
      decisa_da: user.id,
    })
    .select('id')
    .single()
  if (error) return guastoDb(OP, error)
  logRiga(OP, b.data.esito === 'comunicato' ? 'decisa-comunicato' : 'decisa-non-comunicato', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})
