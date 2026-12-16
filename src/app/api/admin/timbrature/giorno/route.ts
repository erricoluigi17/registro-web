import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseQuery } from '@/lib/validation/http'
import { inProva, leggiGiornate, personaleSede } from '@/lib/timbrature/dati'
import { leggiSchermo, nomiSedi, nomiUtenti } from '@/lib/timbrature/lettura-admin'
import { contestoSede, gate, guasto, guastoDb, rispostaOk } from '@/lib/timbrature/route-sede'
import { dataZ, sedeZ } from '@/lib/timbrature/schemi'

/**
 * `GET /api/admin/timbrature/giorno?giorno=` — la giornata di oggi (o di un giorno) per la segreteria e la direzione:
 * chi ha un turno, una timbratura o una variazione quel giorno, e quante giornate aspettano una decisione.
 * Nomi solo qui (a chi ha diritto); nei log mai.
 */
const querySchema = z.object({ giorno: dataZ.optional(), scuola_id: sedeZ })

export const GET = withRoute('admin/timbrature/giorno:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, 'admin/timbrature/giorno:GET')
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso } = c.ctx
  const giorno = q.data.giorno ?? dataCivile(adesso)

  const schermo = await leggiSchermo(db, scuolaId)
  if (!schermo.ok) return guasto('admin/timbrature/giorno:GET', schermo)

  // Un giorno di chiusura della sede non è «non timbrato»: la pagina lo dice.
  const chiusure = await db
    .from('timbrature_chiusure')
    .select('dal, al')
    .eq('scuola_id', scuolaId)
    .is('annullata_il', null)
    .lte('dal', giorno)
    .gte('al', giorno)
  if (chiusure.error) return guastoDb('admin/timbrature/giorno:GET', chiusure.error)

  const base = {
    attiva: regole.attiva,
    inProva: inProva(regole, giorno),
    // `{ dal, al }` della chiusura che copre il giorno (la prima, se più d'una), `null` altrimenti: le annullate non contano.
    chiusura: ((chiusure.data ?? []) as Array<{ dal: string; al: string }>).map((c) => ({ dal: String(c.dal), al: String(c.al) }))[0] ?? null,
    schermo: schermo.data,
    daDecidere: 0,
    persone: [] as unknown[],
  }
  // Sede spenta: si vedono le giornate fino a quella dello spegnimento (incluso); dopo, solo lo stato dello schermo.
  if (!regole.attiva && !(regole.spentaDal && giorno <= regole.spentaDal)) return rispostaOk(base)

  const giornate = await leggiGiornate(db, { regole, dal: giorno, al: giorno, adesso })
  if (!giornate.ok) return guasto('admin/timbrature/giorno:GET', giornate)
  const pers = await personaleSede(db, scuolaId, { dal: giorno, al: giorno })
  if (!pers.ok) return guasto('admin/timbrature/giorno:GET', pers)
  const anagrafe = new Map(pers.data.map((p) => [p.utenteId, p]))

  // Chi ha un turno o una timbratura, più chi ha una variazione: i riposi senza niente non si mostrano.
  const rilevanti = giornate.data.filter((x) => x.turno !== null || x.timbrature.length > 0 || x.variazione !== null)
  const sedi = await nomiSedi(db, rilevanti.flatMap((x) => x.timbrature.map((t) => t.scuolaId)))
  if (!sedi.ok) return guasto('admin/timbrature/giorno:GET', sedi)
  const firmatari = await nomiUtenti(db, rilevanti.flatMap((x) => (x.decisione ? [x.decisione.decisaDa] : [])))
  if (!firmatari.ok) return guasto('admin/timbrature/giorno:GET', firmatari)

  const persone = rilevanti.map((x) => {
    const p = anagrafe.get(x.utenteId)
    const firma = x.decisione ? firmatari.data.get(x.decisione.decisaDa) : undefined
    return {
      utenteId: x.utenteId,
      nome: p?.nome ?? '',
      cognome: p?.cognome ?? '',
      stato: x.stato,
      minutiRitardo: x.minutiRitardo,
      oraAttesa: x.oraAttesa,
      turno: x.turno,
      timbrature: x.timbrature.map((t) => ({
        id: t.id,
        verso: t.verso,
        avvenutaIl: t.avvenutaIl,
        metodo: t.metodo,
        sedeNome: sedi.data.get(t.scuolaId) ?? '',
      })),
      decisione: x.decisione
        ? {
            esito: x.decisione.esito,
            decisaDaNome: firma ? `${firma.nome} ${firma.cognome}`.trim() || null : null,
            decisaIl: x.decisione.decisaIl,
          }
        : null,
      variazione: x.variazione,
    }
  })
  // È una lettura che la pagina ripete spesso: non lascia una riga di log a ogni giro.
  return rispostaOk({
    ...base,
    daDecidere: rilevanti.filter((x) => x.stato === 'ritardo_da_decidere').length,
    persone,
  })
})
