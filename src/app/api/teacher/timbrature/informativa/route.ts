import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireDocente } from '@/lib/auth/require-staff'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBody } from '@/lib/validation/http'
import { registraPresaVisione, VERSIONE_INFORMATIVA } from '@/lib/timbrature/informativa'

/** `POST /api/teacher/timbrature/informativa` — «Ho letto». Vale solo per la versione corrente e solo per chi la dà. */
const bodySchema = z.object({ versione: z.string().min(1).max(32) })

export const POST = withRoute('teacher/timbrature/informativa:POST', async (request: Request) => {
  const OP = 'teacher/timbrature/informativa:POST'
  const auth = await requireDocente(request, ['educator'])
  if (auth.response) return auth.response
  const b = await parseBody(request, bodySchema)
  if ('response' in b) return b.response
  // Una versione vecchia (scheda rimasta aperta dopo un cambio del testo) non vale: si rilegge quella nuova.
  if (b.data.versione !== VERSIONE_INFORMATIVA) {
    return NextResponse.json({ error: 'Informativa cambiata', codice: 'INFORMATIVA_DA_LEGGERE' }, { status: 409 })
  }
  const db = await createAdminClient()
  const r = await registraPresaVisione(db, auth.user.id)
  if (!r.ok) {
    if (r.motivo === 'funzione-assente') {
      return NextResponse.json({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, { status: 409 })
    }
    logErrore({ operazione: OP, stato: 500 }, r.error)
    return NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
  logEvento('timbrature', 'info', { operazione: OP, esito: 'informativa-vista', utente_id: auth.user.id, versione: VERSIONE_INFORMATIVA })
  return NextResponse.json({ vista: true, versione: VERSIONE_INFORMATIVA })
})
