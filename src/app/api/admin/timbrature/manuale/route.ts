import type { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody } from '@/lib/validation/http'
import {
  contestoSede,
  dataOraNonAmmessa,
  gate,
  guastoDb,
  logRiga,
  nonTrovato,
  personaNonDellaSede,
  rispondi,
  rispostaOk,
  verificaPersona,
  type ContestoSede,
} from '@/lib/timbrature/route-sede'
import { dataZ, MOTIVI_MANUALE, oraZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `POST /api/admin/timbrature/manuale` — la segreteria registra o corregge a mano una timbratura (chi non ha il
 * telefono, schermo spento, entrata dimenticata). Le timbrature non si modificano e non si cancellano: si scrive
 * sempre una riga NUOVA, con chi l'ha fatta e il motivo. Due forme:
 *  · `{ utente_id, giorno, ora, verso, motivo, sostituisce_id? }` — una timbratura nuova, che può sostituirne una;
 *  · `{ sostituisce_id, solo_annulla: true, motivo }` — annulla senza sostituire: la riga nuova prende persona, sede,
 *    verso E ora dell'originale (copiati qui, senza affidarsi all'ora di adesso).
 * Non nel futuro, non oltre 60 giorni fa; una timbratura già sostituita non si corregge due volte (409).
 */
const motivoZ = z.enum(MOTIVI_MANUALE)
const annulla = z.object({
  scuola_id: sedeZ,
  sostituisce_id: uuidZ,
  solo_annulla: z.literal(true),
  motivo: motivoZ,
})
const nuova = z.object({
  scuola_id: sedeZ,
  utente_id: uuidZ,
  giorno: dataZ,
  ora: oraZ,
  verso: z.enum(['entrata', 'uscita']),
  motivo: motivoZ,
  sostituisce_id: uuidZ.optional(),
})
const schema = z.union([annulla, nuova])

const OP = 'admin/timbrature/manuale:POST'
const GIORNI_INDIETRO = 60

interface Originale {
  id: string
  utente_id: string
  scuola_id: string
  verso: 'entrata' | 'uscita'
  avvenuta_il: string
  solo_annulla: boolean
}

/** Gli errori che il database può restituire su questa scrittura sono rifiuti dell'utente, mai un 500. */
function traduciErrore(error: unknown): NextResponse | null {
  const e = error as { code?: string; message?: string } | null
  if (e?.code === '23505') return rispondi(409, 'Timbratura già sostituita', 'TIMBRATURA_GIA_SOSTITUITA')
  if (e?.code === '23514') return dataOraNonAmmessa()
  if (e?.code === '23000' && (e.message ?? '').includes('CORREZIONE_ALTRO_GIORNO')) return dataOraNonAmmessa()
  // Chiave composta (id, utente_id): la riga da correggere è di un'altra persona.
  if (e?.code === '23503') return personaNonDellaSede()
  return null
}

async function leggiOriginale(
  ctx: ContestoSede,
  id: string,
  utenteId?: string,
): Promise<{ response: NextResponse } | { originale: Originale }> {
  let q = ctx.db
    .from('timbrature_personale')
    .select('id, utente_id, scuola_id, verso, avvenuta_il, solo_annulla')
    .eq('id', id)
  if (utenteId) q = q.eq('utente_id', utenteId)
  const { data, error } = await q
  if (error) return { response: guastoDb(OP, error) }
  const originale = ((data ?? []) as Originale[])[0]
  if (!originale) return { response: nonTrovato() }
  // Una riga di annullo non si annulla a sua volta (e non farebbe tornare valida l'originale): stesso 409 della
  // timbratura già corretta. Per rimettere una timbratura annullata per sbaglio se ne inserisce una nuova a mano.
  if (originale.solo_annulla) {
    logRiga(OP, 'rifiutato-gia-sostituita', ctx.scuolaId)
    return { response: rispondi(409, 'Timbratura già sostituita', 'TIMBRATURA_GIA_SOSTITUITA') }
  }
  return { originale }
}

async function giaSostituita(ctx: ContestoSede, id: string): Promise<{ response: NextResponse } | null> {
  const { data, error } = await ctx.db.from('timbrature_personale').select('id').eq('annulla_id', id)
  if (error) return { response: guastoDb(OP, error) }
  if (((data ?? []) as unknown[]).length > 0) {
    logRiga(OP, 'rifiutato-gia-sostituita', ctx.scuolaId)
    return { response: rispondi(409, 'Timbratura già sostituita', 'TIMBRATURA_GIA_SOSTITUITA') }
  }
  return null
}

export const POST = withRoute(OP, async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, schema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP)
  if ('response' in c) return c.response
  const ctx = c.ctx
  const { db, scuolaId, adesso, user } = ctx
  const limite = sommaGiorni(dataCivile(adesso), -GIORNI_INDIETRO)

  let riga: Record<string, unknown>
  if ('solo_annulla' in b.data) {
    const o = await leggiOriginale(ctx, b.data.sostituisce_id)
    if ('response' in o) return o.response
    const { originale } = o
    const rifiuto = await verificaPersona(ctx, OP, originale.utente_id)
    if (rifiuto) return rifiuto
    if (dataCivile(new Date(originale.avvenuta_il)) < limite) return dataOraNonAmmessa()
    const gia = await giaSostituita(ctx, originale.id)
    if (gia) return gia.response
    riga = {
      utente_id: originale.utente_id,
      scuola_id: originale.scuola_id,
      verso: originale.verso,
      avvenuta_il: originale.avvenuta_il,
      metodo: 'manuale',
      registrata_da: user.id,
      motivo: b.data.motivo,
      annulla_id: originale.id,
      solo_annulla: true,
    }
  } else {
    const v = b.data
    const rifiuto = await verificaPersona(ctx, OP, v.utente_id)
    if (rifiuto) return rifiuto
    const istante = istanteCivile(v.giorno, `${v.ora}:00`)
    if (!istante) return dataOraNonAmmessa()
    // L'ora si confronta con l'ora del server: mai nel futuro (il database lo rifiuterebbe comunque), né troppo indietro.
    if (Date.parse(istante) > adesso.getTime() || v.giorno < limite) return dataOraNonAmmessa()
    if (v.sostituisce_id) {
      const o = await leggiOriginale(ctx, v.sostituisce_id, v.utente_id)
      if ('response' in o) return o.response
      // La correzione resta nello stesso giorno di Roma dell'originale: spostarla cambierebbe i conti senza traccia.
      if (dataCivile(new Date(o.originale.avvenuta_il)) !== v.giorno) return dataOraNonAmmessa()
      const gia = await giaSostituita(ctx, o.originale.id)
      if (gia) return gia.response
    }
    riga = {
      utente_id: v.utente_id,
      scuola_id: scuolaId,
      verso: v.verso,
      avvenuta_il: istante,
      metodo: 'manuale',
      registrata_da: user.id,
      motivo: v.motivo,
      annulla_id: v.sostituisce_id ?? null,
      solo_annulla: false,
    }
  }

  const { data, error } = await db.from('timbrature_personale').insert(riga).select('id').single()
  if (error) {
    const rifiuto = traduciErrore(error)
    if (rifiuto) {
      logRiga(OP, 'rifiutato-dal-database', scuolaId)
      return rifiuto
    }
    return guastoDb(OP, error)
  }
  logRiga(OP, riga.solo_annulla === true ? 'annullata' : riga.annulla_id ? 'corretta' : 'registrata', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})
