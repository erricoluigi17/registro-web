import { NextResponse } from 'next/server'
import { z } from 'zod'

import { eseguiGiroProgrammate, OPERAZIONE_GIRO_PROGRAMMATE } from '@/lib/gallery/programmate'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { segretoCronValido } from '@/lib/security/segreto-cron'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBody } from '@/lib/validation/http'

// Il giro SQL (`galleria_programmate_tick`, ogni minuto) bussa qui solo se c'è lavoro, con timeout 60000:
// lo tiene fermo il lock `cron-max-duration`.
export const maxDuration = 60

const JOB = OPERAZIONE_GIRO_PROGRAMMATE
const bodySchema = z.object({})

/**
 * Il giro delle programmate: fa uscire i contenuti scaduti (con la liberatoria ricontrollata), avvisa chi li ha
 * caricati se restano fermi, annuncia le uscite alle famiglie. Vedi `@/lib/gallery/programmate`.
 */
export const POST = withRoute('gallery/programmate/cron:POST', async (request: Request) => {
  const t0 = Date.now()
  try {
    const secret = request.headers.get('x-cron-secret')
    // Confronto a tempo costante e fail-closed senza `CRON_SECRET`.
    if (!segretoCronValido(secret)) {
      // Si grida SOLO se l'header c'è ma non torna: sul POST anonimo si tace.
      if (secret) {
        logEvento('cron', 'error', {
          operazione: JOB,
          esito: 'secret-errato',
          msg: process.env.CRON_SECRET ? `${JOB}: x-cron-secret non corrispondente` : `${JOB}: CRON_SECRET non configurato`,
        })
      }
      return NextResponse.json({ error: 'Non autorizzato', codice: 'CRON_NON_AUTORIZZATO' }, { status: 401 })
    }

    const b = await parseBody(request, bodySchema)
    if ('response' in b) return b.response

    const supabase = await createAdminClient()
    const esito = await eseguiGiroProgrammate(supabase)
    if (!esito.ok) {
      // La riga `error` col motivo l'ha già scritta il giro; qui niente battito `ok`.
      return NextResponse.json({ error: 'Giro non riuscito', codice: 'ERRORE_INTERNO' }, { status: 500 })
    }

    // Il SUCCESSO si logga (AGENTS regola 5): senza il battito «nessun lavoro» e «giro mai partito» sono uguali.
    logEvento('cron', 'info', {
      operazione: JOB,
      esito: 'ok',
      usciti: esito.usciti,
      trattenuti: esito.trattenuti,
      annunciati: esito.annunciati,
      annunci_falliti: esito.annunciFalliti,
      ms: Date.now() - t0,
      msg: `${JOB}: ok`,
    })
    return NextResponse.json({
      success: true,
      usciti: esito.usciti,
      trattenuti: esito.trattenuti,
      annunciati: esito.annunciati,
      annunci_falliti: esito.annunciFalliti,
    })
  } catch (err) {
    logErrore({ operazione: JOB, evento: 'cron', ms: Date.now() - t0, stato: 500 }, err)
    return NextResponse.json({ error: 'Internal Server Error', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
})
