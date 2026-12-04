import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { chiudiChiamataAi, requireIntegrazioneAi } from '@/lib/crm/ai/accesso'
import { chiaveIdempotenza } from '@/lib/crm/ai/idempotenza'
import { apriSportello, figlioDelNumero, guastoSportello, nonTrovato } from '@/lib/crm/ai/sportello-accesso'
import { prenotaPranzoAssistente } from '@/lib/crm/ai/sportello-mensa'
import { withRoute } from '@/lib/logging/with-route'
import { zDataYMD, zUuid } from '@/lib/validation/common'
import { validationError } from '@/lib/validation/http'

/** Prenota il pranzo di un figlio per un giorno. Serve una `Idempotency-Key`, come ogni scrittura dell'assistente. */
const bodySchema = z.strictObject({
  sede: zUuid,
  telefono: z.string().trim().min(6).max(40),
  alunno: zUuid,
  data: zDataYMD,
})

export const POST = withRoute('crm/ai/sportello/mensa:POST', async (request: NextRequest) => {
  const g = await requireIntegrazioneAi(request, 'sportello-pranzo')
  if ('response' in g) return g.response
  const { ai } = g

  const s = await apriSportello(request, ai, bodySchema)
  if ('response' in s) return s.response
  const { dati, supabase } = s

  if (chiaveIdempotenza(request) === null) {
    return chiudiChiamataAi(ai, validationError([
      { path: ['Idempotency-Key'], message: 'Header Idempotency-Key mancante o non valido' },
    ]))
  }

  const r = await figlioDelNumero(supabase, ai, dati.telefono, dati.alunno)
  if ('response' in r) return r.response

  const esito = await prenotaPranzoAssistente(supabase, ai.scuolaId, r.figlio.alunnoId, dati.data)
  if (esito.esito === 'guasto') return guastoSportello(ai)
  if (esito.esito === 'non-trovato') return nonTrovato(ai)
  return chiudiChiamataAi(ai, NextResponse.json(esito), { codice: esito.esito, entitaId: r.figlio.alunnoId })
})
