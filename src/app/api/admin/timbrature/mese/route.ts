import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseQuery } from '@/lib/validation/http'
import { leggiQuadroMese } from '@/lib/timbrature/esporta'
import { contestoSede, gate, guasto, logRiga, rispostaOk } from '@/lib/timbrature/route-sede'
import { meseZ, sedeZ } from '@/lib/timbrature/schemi'

/**
 * `GET /api/admin/timbrature/mese?mese=YYYY-MM` — il quadro dei ritardi del mese: SOLO il responsabile della sede
 * (nessun ruolo basta da solo; senza responsabile nominato nessuno lo vede). I giorni arrivano fino a oggi; quelli di
 * prova si vedono (`inProva`) ma restano fuori dai totali del `riepilogo`.
 */
const querySchema = z.object({ mese: meseZ.optional(), scuola_id: sedeZ })
const OP = 'admin/timbrature/mese:GET'

export const GET = withRoute('admin/timbrature/mese:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP, { soloResponsabile: true })
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso } = c.ctx
  const mese = q.data.mese ?? dataCivile(adesso).slice(0, 7)

  const quadro = await leggiQuadroMese(db, { regole, mese, adesso })
  if (!quadro.ok) return guasto(OP, quadro)
  logRiga(OP, 'quadro-letto', scuolaId, quadro.data.persone.length)
  return rispostaOk({
    mese,
    attiva: regole.attiva,
    persone: quadro.data.persone.map((x) => ({
      utenteId: x.persona.utenteId,
      nome: x.persona.nome,
      cognome: x.persona.cognome,
      riepilogo: x.riepilogo,
      giornate: x.giornate.map((gi) => ({
        giorno: gi.giorno,
        stato: gi.stato,
        minutiRitardo: gi.minutiRitardo,
        oraAttesa: gi.oraAttesa,
        entrata: gi.entrata,
        uscita: gi.uscita,
        turno: gi.turno,
        inProva: gi.inProva,
        chiusura: gi.chiusura,
        decisione: gi.decisione ? { esito: gi.decisione.esito, decisaIl: gi.decisione.decisaIl } : null,
      })),
    })),
  })
})
