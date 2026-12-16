import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireDocente } from '@/lib/auth/require-staff'
import { logErrore } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { nomeSede } from '@/lib/scuole/reali'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseQuery } from '@/lib/validation/http'
import { inProva } from '@/lib/timbrature/dati'
import { informativaVista, VERSIONE_INFORMATIVA } from '@/lib/timbrature/informativa'
import { statoDiOggi } from '@/lib/timbrature/oggi'
import { regoleSeAccese } from '@/lib/timbrature/sede-insegnante'

/**
 * `GET /api/teacher/timbrature/oggi` — cosa vede l'insegnante nella scheda della home: se le timbrature ci sono,
 * l'informativa, il turno di oggi, cosa può timbrare ora e cosa ha già timbrato. Funzione spenta o tabelle assenti
 * = `{ attiva: false }` (la scheda non compare), mai un errore.
 */
// Nessun parametro è atteso: quelli in più (es. `userId` che le pagine docente propagano) si ignorano, la sessione decide.
const querySchema = z.object({}).passthrough()

export const GET = withRoute('teacher/timbrature/oggi:GET', async (request: Request) => {
  const OP = 'teacher/timbrature/oggi:GET'
  const auth = await requireDocente(request, ['educator'])
  if (auth.response) return auth.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response
  const nonAttiva = NextResponse.json({ attiva: false })

  const db = await createAdminClient()
  const adesso = new Date()
  const regole = await regoleSeAccese(db, auth.user.scuola_id, adesso)
  if (!regole.ok) {
    if (regole.motivo === 'funzione-assente') return nonAttiva
    logErrore({ operazione: OP, stato: 500 }, regole.error)
    return NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
  if (!regole.data) return nonAttiva

  const vista = await informativaVista(db, auth.user.id)
  if (!vista.ok) {
    if (vista.motivo === 'funzione-assente') return nonAttiva
    logErrore({ operazione: OP, stato: 500 }, vista.error)
    return NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }

  const stato = await statoDiOggi(db, { regole: regole.data, utenteId: auth.user.id, adesso })
  if (!stato.ok) {
    if (stato.motivo === 'funzione-assente') return nonAttiva
    logErrore({ operazione: OP, stato: 500 }, stato.error)
    return NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
  const { giorno, turno, oraAttesa, timbrature, prossimo, entrataMancante } = stato.data

  const nomi = new Map<string, string | null>()
  for (const id of new Set(timbrature.map((t) => t.scuolaId))) nomi.set(id, await nomeSede(db, id, OP))

  return NextResponse.json({
    attiva: true,
    inProva: inProva(regole.data, giorno),
    informativa: { versione: VERSIONE_INFORMATIVA, vista: vista.data },
    turno,
    oraAttesa,
    prossimo,
    entrataMancante,
    timbrature: timbrature.map((t) => ({ verso: t.verso, avvenutaIl: t.avvenutaIl, sedeNome: nomi.get(t.scuolaId) ?? null })),
  })
})
