import { NextResponse } from 'next/server'
import { z } from 'zod'

import { prendiPresaCron, rilasciaPresaCron } from '@/lib/cron/presa'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { eseguiDispatch } from '@/lib/push/dispatch'
import { withRoute } from '@/lib/logging/with-route'
import { segretoCronValido } from '@/lib/security/segreto-cron'
import { createAdminClient } from '@/lib/supabase/server-client'
import { eseguiControlloTimbrature, OPERAZIONE_CONTROLLO_TIMBRATURE } from '@/lib/timbrature/controllo'
import { parseBody } from '@/lib/validation/http'

// Il giro SQL (`timbrature_controllo_tick`, ogni 5 minuti) bussa qui solo con una sede accesa e aperta, con timeout 300000:
// lo tiene fermo il lock `cron-max-duration`. La route spedisce anche la push (`eseguiDispatch`, qui sotto): 300 s è il minimo
// che pretende `__tests__/lib/push-dispatch-durata.test.ts` da chi la chiama, perché una Function troncata dopo la presa
// lascerebbe le notifiche marcate e mai spedite.
export const maxDuration = 300

const JOB = OPERAZIONE_CONTROLLO_TIMBRATURE
const bodySchema = z.object({})

/**
 * L'avviso del mattino: avvisa lo staff di chi non ha timbrato e ricorda alle insegnanti di timbrare. Vedi
 * `@/lib/timbrature/controllo`. Un solo giro alla volta (la presa): due giri insieme manderebbero i messaggi due volte.
 */
export const POST = withRoute('timbrature/controllo/cron:POST', async (request: Request) => {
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
    const presa = await prendiPresaCron(supabase, JOB)
    if (presa.esito === 'altrui') {
      return NextResponse.json({ success: true, saltato: 'giro-in-corso' })
    }
    if (presa.esito === 'guasto') {
      // La riga `error` l'ha già scritta `prendiPresaCron`.
      return NextResponse.json({ error: 'Giro non riuscito', codice: 'ERRORE_INTERNO' }, { status: 500 })
    }

    try {
      const esito = await eseguiControlloTimbrature(supabase, new Date())
      if (!esito.ok) {
        // La riga `error` col motivo l'ha già scritta il giro; qui niente battito `ok`.
        return NextResponse.json({ error: 'Giro non riuscito', codice: 'ERRORE_INTERNO' }, { status: 500 })
      }
      // La push subito, ma solo se questo giro ha creato qualcosa di nuovo: la chiamata sta QUI e non nella libreria, perché il
      // lock della durata cerca `eseguiDispatch` nel testo della route. Non lancia: restituisce uno stato. Se è 500 le righe sono
      // già in coda e le spedisce il giro normale entro 5 minuti: il giro dei controlli resta riuscito, il guasto si registra.
      if (esito.nuovi > 0) {
        const push = await eseguiDispatch({ origine: 'timbrature' })
        if (push.stato !== 200) {
          logEvento('cron', 'warn', {
            operazione: JOB,
            esito: 'dispatch-non-riuscito',
            stato: push.stato,
            msg: `${JOB}: push immediata non riuscita, parte col giro normale`,
          })
        }
      }
      // Il battito a OGNI giro (AGENTS regola 5): senza, «nessun avviso» e «giro mai partito» sono uguali.
      logEvento('cron', 'info', {
        operazione: JOB,
        esito: 'ok',
        sedi: esito.sedi,
        avvisi: esito.avvisi,
        promemoria: esito.promemoria,
        ms: Date.now() - t0,
        msg: `${JOB}: ok`,
      })
      return NextResponse.json({ success: true, sedi: esito.sedi, avvisi: esito.avvisi, promemoria: esito.promemoria })
    } finally {
      await rilasciaPresaCron(supabase, JOB, presa.token)
    }
  } catch (err) {
    logErrore({ operazione: JOB, evento: 'cron', ms: Date.now() - t0, stato: 500 }, err)
    return NextResponse.json({ error: 'Internal Server Error', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
})
