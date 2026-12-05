import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { leggiVisibilita, type CoppiaAvviso } from '@/lib/anno/visibilita-genitore'
import { chiudiChiamataAi, requireIntegrazioneAi } from '@/lib/crm/ai/accesso'
import { apriSportello, figliDelNumero, guastoSportello } from '@/lib/crm/ai/sportello-accesso'
import { logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { erroreDbSoloCodice } from '@/lib/supabase/errore-tecnico'
import { zUuid } from '@/lib/validation/common'

const op = 'crm/ai/sportello/avvisi:POST'
const LETTI = 200
const MASSIMO = 30

/**
 * Gli avvisi non scaduti che il genitore vede nell'app, solo quelli dei figli attivi in questa sede. La visibilità la
 * decide la stessa funzione SQL del feed dei genitori (`avvisi_visibili_genitore`); la scadenza la stessa regola
 * (`scadenza_avviso` ancora davanti, inclusa). Se lo schema non ha la funzione non si ripiega su niente: guasto.
 */
const bodySchema = z.strictObject({
  sede: zUuid,
  telefono: z.string().trim().min(6).max(40),
})

interface RigaAvviso {
  id: string
  titolo: string | null
  contenuto: string | null
  giorno_competenza: string | null
  scadenza_adesione: string | null
}

export const POST = withRoute('crm/ai/sportello/avvisi:POST', async (request: NextRequest) => {
  const g = await requireIntegrazioneAi(request, 'sportello-leggi')
  if ('response' in g) return g.response
  const { ai } = g

  const s = await apriSportello(request, ai, bodySchema)
  if ('response' in s) return s.response
  const { dati, supabase } = s

  const r = await figliDelNumero(supabase, ai, dati.telefono)
  if ('response' in r) return r.response
  const figliQui = new Set(r.figli.map((f) => f.alunnoId))

  const visibili = await leggiVisibilita<CoppiaAvviso>(supabase, 'avvisi_visibili_genitore', r.genitoreId)
  if (visibili.stato !== 'ok') return guastoSportello(ai)
  const alunniPerAvviso = new Map<string, string[]>()
  for (const c of visibili.righe) {
    if (!figliQui.has(c.alunno_id)) continue
    const alunni = alunniPerAvviso.get(c.avviso_id) ?? []
    if (!alunni.includes(c.alunno_id)) alunni.push(c.alunno_id)
    alunniPerAvviso.set(c.avviso_id, alunni)
  }
  if (alunniPerAvviso.size === 0) return chiudiChiamataAi(ai, NextResponse.json({ esito: 'ok', avvisi: [] }))

  const { data, error } = await supabase.from('avvisi')
    .select('id, titolo, contenuto, giorno_competenza, scadenza_adesione')
    .eq('scuola_id', ai.scuolaId)
    .gte('scadenza_avviso', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(LETTI)
  if (error) {
    logEvento('crm', 'error', { operazione: op, esito: 'avvisi-non-letti', error_code: erroreDbSoloCodice(error).code })
    return guastoSportello(ai)
  }
  const avvisi = ((data ?? []) as RigaAvviso[])
    .filter((a) => alunniPerAvviso.has(a.id))
    .slice(0, MASSIMO)
    .map((a) => ({
      id: a.id, titolo: a.titolo ?? '', contenuto: a.contenuto ?? '',
      giorno_competenza: a.giorno_competenza, scadenza_adesione: a.scadenza_adesione,
      alunni: alunniPerAvviso.get(a.id) ?? [],
    }))
  return chiudiChiamataAi(ai, NextResponse.json({ esito: 'ok', avvisi }))
})
