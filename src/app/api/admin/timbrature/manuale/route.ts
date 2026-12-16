import type { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { istanteCivile } from '@/lib/format/confini-giorno'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody } from '@/lib/validation/http'
import { timbratureValide, type Timbratura } from '@/lib/timbrature/giornata'
import {
  contestoSede,
  dataOraNonAmmessa,
  dataTroppoIndietro,
  gate,
  guastoDb,
  logRiga,
  nonTrovato,
  personaNonDellaSede,
  rifiuta,
  timbraturaFuoriSequenza,
  versoNonModificabile,
  timbraturaGiaSostituita,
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
 * Non nel futuro, non oltre 60 giorni fa; una timbratura già sostituita non si corregge due volte (409). Una correzione
 * prende persona, sede e verso dell'originale. Il risultato del giorno non può avere due entrate o due uscite di fila
 * (409 `TIMBRATURA_FUORI_SEQUENZA`): un rientro (entrata, uscita, entrata) resta ammesso.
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
  const e = error as { code?: string; message?: string; details?: string } | null
  const testo = `${e?.message ?? ''} ${e?.details ?? ''}`
  if (e?.code === '23505') return timbraturaGiaSostituita()
  if (e?.code === '23514') return dataOraNonAmmessa()
  if (e?.code === '23000' && testo.includes('CORREZIONE_ALTRO_GIORNO')) return dataOraNonAmmessa()
  // Solo la chiave composta (id, utente_id) della correzione: la riga da correggere è di un'altra persona. Ogni altra
  // chiave esterna violata è un guasto vero (sede o utente inesistenti) e si registra come tale.
  if (e?.code === '23503' && testo.includes('timbrature_personale_annulla_fk')) return personaNonDellaSede()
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
  if (error) return { response: guastoDb(OP, error, ctx.scuolaId) }
  const originale = ((data ?? []) as Originale[])[0]
  if (!originale) return { response: nonTrovato() }
  // Una riga di annullo non si annulla a sua volta (e non farebbe tornare valida l'originale): stesso 409 della
  // timbratura già corretta. Per rimettere una timbratura annullata per sbaglio se ne inserisce una nuova a mano.
  if (originale.solo_annulla) {
    return { response: rifiuta(OP, 'gia-sostituita', ctx.scuolaId, timbraturaGiaSostituita()) }
  }
  return { originale }
}

async function giaSostituita(ctx: ContestoSede, id: string): Promise<{ response: NextResponse } | null> {
  const { data, error } = await ctx.db.from('timbrature_personale').select('id').eq('annulla_id', id)
  if (error) return { response: guastoDb(OP, error, ctx.scuolaId) }
  if (((data ?? []) as unknown[]).length > 0) {
    return { response: rifiuta(OP, 'gia-sostituita', ctx.scuolaId, timbraturaGiaSostituita()) }
  }
  return null
}

/** Quante volte due righe consecutive hanno lo stesso verso. */
function ripetizioni(righe: Timbratura[]): number {
  let n = 0
  for (let i = 1; i < righe.length; i++) if (righe[i].verso === righe[i - 1].verso) n++
  return n
}

/**
 * La sequenza valida del giorno (ordinata per ora, in qualunque sede) DOPO la scrittura non può avere più ripetizioni di
 * prima: un'entrata di troppo o un'uscita di troppo si correggono, non si aggiungono. Una sequenza già storta che la
 * scrittura sistema, o non peggiora, passa.
 */
async function controllaSequenza(
  ctx: ContestoSede,
  utenteId: string,
  giorno: string,
  nuova: { verso: 'entrata' | 'uscita'; avvenutaIl: string; annullaId: string | null; soloAnnulla: boolean },
): Promise<NextResponse | null> {
  const da = istanteCivile(giorno, '00:00:00')
  const a = istanteCivile(sommaGiorni(giorno, 1), '00:00:00')
  if (!da || !a) return rifiuta(OP, 'data-ora', ctx.scuolaId, dataOraNonAmmessa(), { utente_id: utenteId })
  const { data, error } = await ctx.db
    .from('timbrature_personale')
    .select('id, verso, avvenuta_il, annulla_id, solo_annulla')
    .eq('utente_id', utenteId)
    .gte('avvenuta_il', da)
    .lt('avvenuta_il', a)
  if (error) return guastoDb(OP, error, ctx.scuolaId)
  const righe: Timbratura[] = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    verso: r.verso as Timbratura['verso'],
    avvenutaIl: new Date(String(r.avvenuta_il)).toISOString(),
    metodo: 'manuale',
    scuolaId: ctx.scuolaId,
    annullaId: (r.annulla_id as string | null) ?? null,
    soloAnnulla: r.solo_annulla === true,
  }))
  const prima = ripetizioni(timbratureValide(righe))
  const dopoRighe = timbratureValide([
    ...righe,
    { id: 'nuova', metodo: 'manuale', scuolaId: ctx.scuolaId, ...nuova, avvenutaIl: new Date(nuova.avvenutaIl).toISOString() },
  ])
  const dopo = ripetizioni(dopoRighe)
  // A mano non si inserisce un'uscita senza un'entrata valida prima, nello stesso giorno: con un'uscita messa a mano
  // un'entrata a mano poteva poi cancellare un ritardo vero (uscita 7:58, poi entrata 7:55).
  if (nuova.verso === 'uscita' && !nuova.soloAnnulla) {
    const istanteUscita = Date.parse(nuova.avvenutaIl)
    const conEntrata = dopoRighe.some((t) => t.verso === 'entrata' && Date.parse(t.avvenutaIl) < istanteUscita)
    if (!conEntrata) return rifiuta(OP, 'uscita-senza-entrata', ctx.scuolaId, timbraturaFuoriSequenza(), { utente_id: utenteId })
  }
  if (dopo > prima) return rifiuta(OP, 'fuori-sequenza', ctx.scuolaId, timbraturaFuoriSequenza(), { utente_id: utenteId })
  return null
}

export const POST = withRoute('admin/timbrature/manuale:POST', async (request: NextRequest) => {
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
    const giornoOriginale = dataCivile(new Date(originale.avvenuta_il))
    const rifiuto = await verificaPersona(ctx, OP, originale.utente_id, giornoOriginale)
    if (rifiuto) return rifiuto
    if (giornoOriginale < limite) {
      return rifiuta(OP, 'troppo-indietro', scuolaId, dataTroppoIndietro(), { utente_id: originale.utente_id })
    }
    const gia = await giaSostituita(ctx, originale.id)
    if (gia) return gia.response
    const seq = await controllaSequenza(ctx, originale.utente_id, giornoOriginale, {
      verso: originale.verso,
      avvenutaIl: originale.avvenuta_il,
      annullaId: originale.id,
      soloAnnulla: true,
    })
    if (seq) return seq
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
    const rifiuto = await verificaPersona(ctx, OP, v.utente_id, v.giorno)
    if (rifiuto) return rifiuto
    const istante = istanteCivile(v.giorno, `${v.ora}:00`)
    if (!istante) return rifiuta(OP, 'data-ora', scuolaId, dataOraNonAmmessa(), { utente_id: v.utente_id })
    // L'ora si confronta con l'ora del server: mai nel futuro (il database lo rifiuterebbe comunque), né troppo indietro.
    if (Date.parse(istante) > adesso.getTime()) {
      return rifiuta(OP, 'data-ora', scuolaId, dataOraNonAmmessa(), { utente_id: v.utente_id })
    }
    if (v.giorno < limite) {
      return rifiuta(OP, 'troppo-indietro', scuolaId, dataTroppoIndietro(), { utente_id: v.utente_id })
    }
    let sedeRiga = scuolaId
    if (v.sostituisce_id) {
      const o = await leggiOriginale(ctx, v.sostituisce_id, v.utente_id)
      if ('response' in o) return o.response
      // La correzione resta nello stesso giorno di Roma dell'originale: spostarla cambierebbe i conti senza traccia.
      if (dataCivile(new Date(o.originale.avvenuta_il)) !== v.giorno) {
        return rifiuta(OP, 'altro-giorno', scuolaId, dataOraNonAmmessa(), { utente_id: v.utente_id })
      }
      // Una correzione non cambia il verso: per passare da entrata a uscita si annulla e si registra l'altra.
      if (o.originale.verso !== v.verso) {
        return rifiuta(OP, 'verso-cambiato', scuolaId, versoNonModificabile(), { utente_id: v.utente_id })
      }
      const gia = await giaSostituita(ctx, o.originale.id)
      if (gia) return gia.response
      // Come l'annullo, la correzione resta nella sede in cui fu fatta la timbratura originale.
      sedeRiga = o.originale.scuola_id
    }
    const seq = await controllaSequenza(ctx, v.utente_id, v.giorno, {
      verso: v.verso,
      avvenutaIl: istante,
      annullaId: v.sostituisce_id ?? null,
      soloAnnulla: false,
    })
    if (seq) return seq
    riga = {
      utente_id: v.utente_id,
      scuola_id: sedeRiga,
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
    if (rifiuto) return rifiuta(OP, 'dal-database', scuolaId, rifiuto, { codice_db: String((error as { code?: string }).code ?? '') })
    return guastoDb(OP, error, scuolaId)
  }
  logRiga(OP, riga.solo_annulla === true ? 'annullata' : riga.annulla_id ? 'corretta' : 'registrata', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})
