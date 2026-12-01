import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { chiudiChiamataAi, requireIntegrazioneAi } from '@/lib/crm/ai/accesso'
import { apriSportello, figliDelNumero } from '@/lib/crm/ai/sportello-accesso'
import { withRoute } from '@/lib/logging/with-route'
import { zUuid } from '@/lib/validation/common'

/** Chi scrive è un genitore iscritto in questa sede? Solo i nomi di battesimo dei figli attivi, mai l'id del genitore. */
const bodySchema = z.strictObject({
  sede: zUuid,
  telefono: z.string().trim().min(6).max(40),
})

export const POST = withRoute('crm/ai/sportello/genitore:POST', async (request: NextRequest) => {
  const g = await requireIntegrazioneAi(request, 'sportello-leggi')
  if ('response' in g) return g.response
  const { ai } = g

  const s = await apriSportello(request, ai, bodySchema)
  if ('response' in s) return s.response
  const { dati, supabase } = s

  const r = await figliDelNumero(supabase, ai, dati.telefono)
  if ('response' in r) return r.response
  return chiudiChiamataAi(ai, NextResponse.json({ esito: 'uno', figli: r.figli }))
})
