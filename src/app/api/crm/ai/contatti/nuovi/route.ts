import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { assertSedeDelToken, chiudiChiamataAi, requireIntegrazioneAi, ricontrollaChiaveAttiva } from '@/lib/crm/ai/accesso'
import { dettagliSchede, etaRichiesteSito } from '@/lib/crm/ai/contatti'
import { primoNome } from '@/lib/crm/contatti'
import { rispostaErroreDbSchema } from '@/lib/crm/errori'
import type { SchedaRow } from '@/lib/crm/tipi'
import { withRoute } from '@/lib/logging/with-route'
import { erroreDbSoloCodice } from '@/lib/supabase/errore-tecnico'
import { createAdminClient } from '@/lib/supabase/server-client'
import { zUuid } from '@/lib/validation/common'
import { parseQuery } from '@/lib/validation/http'

const op = 'crm/ai/contatti/nuovi'
const querySchema = z.strictObject({
  sede: zUuid,
  dopo: z.iso.datetime({ offset: true }),
  dopoId: zUuid.optional(),
}, { error: (issue) => issue.code === 'unrecognized_keys' ? 'Sono presenti campi non ammessi' : undefined })

type SchedaNuova = Pick<SchedaRow, 'id' | 'creata_il' | 'telefoni_norm' | 'origine' | 'creato_via' | 'genitore_nome'>

export const GET = withRoute('crm/ai/contatti/nuovi:GET', async (request: NextRequest) => {
  const g = await requireIntegrazioneAi(request, 'contatti_nuovi')
  if ('response' in g) return g.response
  const { ai } = g

  const q = parseQuery(request, querySchema)
  if ('response' in q) return chiudiChiamataAi(ai, q.response)

  const altraSede = assertSedeDelToken(ai, q.data.sede)
  if (altraSede) return chiudiChiamataAi(ai, altraSede, { codice: 'SEDE_NON_ACCESSIBILE' })

  const supabase = await createAdminClient()
  const revocata = await ricontrollaChiaveAttiva(supabase, ai)
  if (revocata) return revocata

  const { dopo, dopoId } = q.data
  const selezione = supabase.from('crm_schede')
    .select('id, creata_il, telefoni_norm, origine, creato_via, genitore_nome')
    .eq('scuola_id', ai.scuolaId)
    // Dal 10/12/2026 anche le schede nate dalla pagina `/visita`: sono le sole a cui gli agenti scrivono davvero.
    .in('creato_via', ['segreteria', 'sito'])
    .is('anonimizzata_il', null)

  // ISO e UUID sono già validati. Conserviamo i microsecondi del database nel cursore.
  const pagina = dopoId
    ? selezione.or(`creata_il.gt."${dopo}",and(creata_il.eq."${dopo}",id.gt.${dopoId})`)
    : selezione.gt('creata_il', dopo)
  const { data, error } = await pagina
    .order('creata_il', { ascending: true })
    .order('id', { ascending: true })
    .limit(100)
    .overrideTypes<SchedaNuova[], { merge: false }>()
  if (error) return chiudiChiamataAi(ai, rispostaErroreDbSchema(erroreDbSoloCodice(error), op))

  const schede = data ?? []
  const dettagli = await dettagliSchede(supabase, ai.scuolaId, schede.map(({ id }) => id), new Date(), op, ai.integrazioneId)
  if ('response' in dettagli) return chiudiChiamataAi(ai, dettagli.response)

  const dalSito = schede.filter((s) => s.creato_via === 'sito').map(({ id }) => id)
  const eta = await etaRichiesteSito(supabase, ai.scuolaId, dalSito, op)
  if ('response' in eta) return chiudiChiamataAi(ai, eta.response)

  /**
   * IL CONTRATTO COL MOTORE DELLA VENDITA (10/12/2026). Ogni contatto dice `via`: `segreteria` o `sito`. Solo quelli
   * del sito portano anche `nome` (il SOLO nome di battesimo, per il primo messaggio WhatsApp) ed `eta` (nido,
   * infanzia, primaria: l'ultima richiesta). Il resto della scheda non esce. Cambiarlo vuol dire cambiare il motore.
   */
  const contatti = schede.map(({ id, creata_il, telefoni_norm, origine, creato_via, genitore_nome }) => {
    const scheda = dettagli.perScheda.get(id)
    const sito = creato_via === 'sito'
    return {
      schedaId: id, creataIl: creata_il, telefono: telefoni_norm[0] ?? null, origine,
      via: sito ? 'sito' : 'segreteria',
      ...(sito ? { nome: primoNome(genitore_nome), eta: eta.perScheda.get(id) ?? null } : {}),
      visita: scheda?.visita ?? null, bambini: scheda?.bambini ?? [],
    }
  })
  const ultima = schede.at(-1)
  return chiudiChiamataAi(ai, NextResponse.json({
    contatti, prossimoDopo: ultima?.creata_il ?? null, prossimoDopoId: ultima?.id ?? null,
  }, { headers: { 'Cache-Control': 'no-store' } }))
})
