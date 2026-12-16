import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseQuery } from '@/lib/validation/http'
import { costruisciExcel, leggiDatiExcel, leggiQuadroMese } from '@/lib/timbrature/esporta'
import { nomiSedi } from '@/lib/timbrature/lettura-admin'
import { contestoSede, gate, guasto, logRiga } from '@/lib/timbrature/route-sede'
import { meseZ, sedeZ } from '@/lib/timbrature/schemi'

/**
 * `GET /api/admin/timbrature/esporta?mese=YYYY-MM` — l'Excel del mese, SOLO per il responsabile della sede. Quattro fogli:
 * «Timbrature» (grezze, comprese le sostituite), «Turni e decisioni» (anche le chiusure annullate e le decisioni superate),
 * «Risultato» e «Come si calcola» (le regole in parole e i confini del conteggio). Ogni esportazione lascia una riga di
 * log con la sede e un numero di righe, mai un nome.
 */
const querySchema = z.object({ mese: meseZ.optional(), scuola_id: sedeZ })
const OP = 'admin/timbrature/esporta:GET'
const TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const GET = withRoute('admin/timbrature/esporta:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP, { soloResponsabile: true })
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso, user } = c.ctx
  const mese = q.data.mese ?? dataCivile(adesso).slice(0, 7)

  const quadro = await leggiQuadroMese(db, { regole, mese, adesso })
  if (!quadro.ok) return guasto(OP, quadro)
  const sede = await nomiSedi(db, [scuolaId])
  if (!sede.ok) return guasto(OP, sede)
  const dati = await leggiDatiExcel(db, { regole, quadro: quadro.data, nomeSede: sede.data.get(scuolaId) ?? '', adesso })
  if (!dati.ok) return guasto(OP, dati)

  const bytes = await costruisciExcel(dati.data)
  // Chi ha esportato (solo l'uuid) e quale mese: i dati di tutta la sede escono da qui.
  logRiga(OP, 'esportato', scuolaId, dati.data.timbrature.length, { utente_id: user.id, mese })
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': TIPO,
      'Content-Disposition': `attachment; filename="timbrature-${mese}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
})
