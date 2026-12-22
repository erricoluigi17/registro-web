import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  cambiaRettaDopoRitiro, ERRORI_RETTA_DOPO_RITIRO, leggiRettaDopoRitiro, RUOLI_RETTA_DOPO_RITIRO, type CodiceRettaDopoRitiro,
} from '@/lib/anno/retta-dopo-ritiro'
import { haUnRuolo, type AppUser } from '@/lib/auth/predicati-ruolo'
import { requireStaff } from '@/lib/auth/require-staff'
import { assertAlunnoInScope, scuoleDiUtente } from '@/lib/auth/scope'
import { logErrore } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBody, parseQuery } from '@/lib/validation/http'

// ============================================================================
// «CONTINUA A PAGARE LA RETTA FINO A FINE ANNO» per un bambino ritirato.
//
// GET  dice com'è (tutto lo staff: chi apre la scheda vede se la famiglia paga ancora);
// POST lo cambia, e solo admin e segreteria. Le regole stanno in `@/lib/anno/retta-dopo-ritiro`.
// ============================================================================

const querySchema = z.object({ alunno_id: z.string().uuid() })
const bodySchema = z.object({ alunno_id: z.string().uuid(), attivo: z.boolean() })

type Client = Awaited<ReturnType<typeof createAdminClient>>

function nonLetta(): NextResponse {
  return NextResponse.json(
    { error: 'Non è stato possibile leggere la scelta sulla retta. Riprova.', codice: 'RETTA_DOPO_RITIRO_NON_LETTA' },
    { status: 500 },
  )
}

/** Un rifiuto, col suo codice scritto per esteso: il lock `errori-con-codice` controlla così che ognuno sia dichiarato e tradotto. */
function rifiuto(motivo: CodiceRettaDopoRitiro): NextResponse {
  const e = ERRORI_RETTA_DOPO_RITIRO[motivo]
  const stato = { status: e.stato }
  switch (motivo) {
    case 'RETTA_DOPO_RITIRO_NON_RITIRATO': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_NON_RITIRATO' }, stato)
    case 'RETTA_DOPO_RITIRO_ANNO_CHIUSO': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_ANNO_CHIUSO' }, stato)
    case 'RETTA_DOPO_RITIRO_ESENTE': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_ESENTE' }, stato)
    case 'RETTA_DOPO_RITIRO_A_CARICO': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_A_CARICO' }, stato)
    case 'RETTA_DOPO_RITIRO_NON_DISPONIBILE': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_NON_DISPONIBILE' }, stato)
    case 'RETTA_DOPO_RITIRO_NON_SALVATA': return NextResponse.json({ error: e.testo, codice: 'RETTA_DOPO_RITIRO_NON_SALVATA' }, stato)
  }
}

async function sedeDi(supabase: Client, utente: AppUser, alunnoId: string): Promise<string | null> {
  const plessi = await scuoleDiUtente(supabase, utente)
  const { data, error } = await supabase.from('alunni').select('scuola_id').eq('id', alunnoId).in('scuola_id', plessi).maybeSingle()
  if (error) logErrore({ operazione: 'admin/students/retta-dopo-ritiro:sede', stato: 500 }, error)
  return (data?.scuola_id as string | null | undefined) ?? null
}

export const GET = withRoute('admin/students/retta-dopo-ritiro:GET', async (request: NextRequest) => {
  const auth = await requireStaff(request)
  if (auth.response) return auth.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response

  const supabase = await createAdminClient()
  const fuori = await assertAlunnoInScope(supabase, auth.user, q.data.alunno_id)
  if (fuori) return fuori
  const scuolaId = await sedeDi(supabase, auth.user, q.data.alunno_id)
  const stato = scuolaId ? await leggiRettaDopoRitiro(supabase, { alunnoId: q.data.alunno_id, scuolaId }) : null
  if (!stato) return nonLetta()
  return NextResponse.json({ stato, puo_cambiare: haUnRuolo(auth.user, RUOLI_RETTA_DOPO_RITIRO) })
})

export const POST = withRoute('admin/students/retta-dopo-ritiro:POST', async (request: NextRequest) => {
  const auth = await requireStaff(request, RUOLI_RETTA_DOPO_RITIRO)
  if (auth.response) return auth.response
  const b = await parseBody(request, bodySchema)
  if ('response' in b) return b.response
  const { alunno_id: alunnoId, attivo } = b.data

  const supabase = await createAdminClient()
  const fuori = await assertAlunnoInScope(supabase, auth.user, alunnoId)
  if (fuori) return fuori
  const scuolaId = await sedeDi(supabase, auth.user, alunnoId)
  if (!scuolaId) return nonLetta()

  const esito = await cambiaRettaDopoRitiro(supabase, { alunnoId, scuolaId, attivo, attore: auth.user })
  if (!esito.ok) return rifiuto(esito.codice)
  return NextResponse.json({ success: true, cambiato: esito.cambiato, stato: esito.stato })
})
