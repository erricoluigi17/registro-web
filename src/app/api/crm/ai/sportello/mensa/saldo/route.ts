import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { chiudiChiamataAi, requireIntegrazioneAi } from '@/lib/crm/ai/accesso'
import { apriSportello, figlioDelNumero, guastoSportello } from '@/lib/crm/ai/sportello-accesso'
import { ORARIO_LIMITE_ASSISTENTE } from '@/lib/crm/ai/sportello-mensa'
import { logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { saldoCorrente } from '@/lib/mensa/prenota-server'
import { erroreDbSoloCodice } from '@/lib/supabase/errore-tecnico'
import { zDataYMD, zUuid } from '@/lib/validation/common'

const op = 'crm/ai/sportello/mensa/saldo:POST'
const GIORNI_MASSIMI = 31

/** Saldo dei ticket e pranzi di un figlio in un intervallo (al massimo 31 giorni). POST: il numero non va nell'indirizzo. */
const bodySchema = z.strictObject({
  sede: zUuid,
  telefono: z.string().trim().min(6).max(40),
  alunno: zUuid,
  dal: zDataYMD,
  al: zDataYMD,
}).refine((b) => b.dal <= b.al, { message: '«dal» viene dopo «al»', path: ['al'] })
  .refine((b) => (Date.parse(b.al) - Date.parse(b.dal)) / 86_400_000 < GIORNI_MASSIMI,
    { message: `Al massimo ${GIORNI_MASSIMI} giorni`, path: ['al'] })

export const POST = withRoute('crm/ai/sportello/mensa/saldo:POST', async (request: NextRequest) => {
  const g = await requireIntegrazioneAi(request, 'sportello-leggi')
  if ('response' in g) return g.response
  const { ai } = g

  const s = await apriSportello(request, ai, bodySchema)
  if ('response' in s) return s.response
  const { dati, supabase } = s

  const r = await figlioDelNumero(supabase, ai, dati.telefono, dati.alunno)
  if ('response' in r) return r.response
  const alunnoId = r.figlio.alunnoId

  let saldo: number
  try {
    saldo = await saldoCorrente(supabase, alunnoId)
  } catch (e) {
    logEvento('crm', 'error', { operazione: op, esito: 'saldo-non-letto', error_code: erroreDbSoloCodice(e).code })
    return guastoSportello(ai)
  }
  const { data, error } = await supabase.from('mensa_prenotazioni')
    .select('data, stato')
    .eq('alunno_id', alunnoId)
    .gte('data', dati.dal)
    .lte('data', dati.al)
    .order('data')
  if (error) {
    logEvento('crm', 'error', { operazione: op, esito: 'prenotazioni-non-lette', error_code: erroreDbSoloCodice(error).code })
    return guastoSportello(ai)
  }
  const prenotazioni = (data ?? []).map((p) => ({ data: String(p.data), stato: String(p.stato) }))
  return chiudiChiamataAi(ai, NextResponse.json({
    esito: 'ok', saldo, prenotazioni, cutoffOra: ORARIO_LIMITE_ASSISTENTE,
  }), { entitaId: alunnoId })
})
