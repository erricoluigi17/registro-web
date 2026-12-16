import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireStaff } from '@/lib/auth/require-staff'
import { resolveScuolaScrittura } from '@/lib/auth/scope'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBodyFacoltativo } from '@/lib/validation/http'
import { abbinaSchermo, COOKIE_SCHERMO, DURATA_COOKIE_SCHERMO_S, scollegaSchermo } from '@/lib/timbrature/schermo'

/**
 * Abbinamento dello schermo all'ingresso: `POST` abbina questo computer alla sede, `DELETE` lo scollega.
 * Solo direzione o segreteria, e solo di una sede propria (`resolveScuolaScrittura`: 400 se la sede non è chiara,
 * 403 se non è sua). La credenziale esce una volta sola, nel cookie `kv_schermo`; mai nel corpo, mai nei log.
 */
const schema = z.object({ scuola_id: z.string().nullish() })

const spente = () => NextResponse.json({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, { status: 409 })
const interno = () => NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })

export const POST = withRoute('admin/timbrature/schermo:POST', async (request: NextRequest) => {
  const auth = await requireStaff(request)
  if (auth.response) return auth.response
  const b = await parseBodyFacoltativo(request, schema)
  if ('response' in b) return b.response

  const db = await createAdminClient()
  const sede = await resolveScuolaScrittura(request, db, auth.user, b.data.scuola_id)
  if (sede.response) return sede.response
  const scuolaId = sede.scuolaId as string

  const r = await abbinaSchermo(db, { scuolaId, abbinatoDa: auth.user.id, adesso: new Date() })
  if (!r.ok) {
    if (r.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: 'admin/timbrature/schermo:POST', stato: 500 }, r.error)
    return interno()
  }
  logEvento('timbrature', 'info', {
    operazione: 'admin/timbrature/schermo:POST',
    esito: 'schermo-abbinato',
    scuola_id: scuolaId,
  })
  const res = NextResponse.json({ success: true, scuolaId }, { headers: { 'Cache-Control': 'no-store' } })
  res.cookies.set(COOKIE_SCHERMO, r.data.credenziale, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    maxAge: DURATA_COOKIE_SCHERMO_S,
  })
  return res
})

export const DELETE = withRoute('admin/timbrature/schermo:DELETE', async (request: NextRequest) => {
  const auth = await requireStaff(request)
  if (auth.response) return auth.response
  const b = await parseBodyFacoltativo(request, schema)
  if ('response' in b) return b.response

  const db = await createAdminClient()
  const sede = await resolveScuolaScrittura(request, db, auth.user, b.data.scuola_id)
  if (sede.response) return sede.response
  const scuolaId = sede.scuolaId as string

  const r = await scollegaSchermo(db, scuolaId)
  if (!r.ok) {
    if (r.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: 'admin/timbrature/schermo:DELETE', stato: 500 }, r.error)
    return interno()
  }
  logEvento('timbrature', 'info', {
    operazione: 'admin/timbrature/schermo:DELETE',
    esito: 'schermo-scollegato',
    scuola_id: scuolaId,
    // Un numero, non un booleano da interpretare: 0 = non c'era niente da scollegare.
    n: r.data.eraAbbinato ? 1 : 0,
  })
  return NextResponse.json({ success: true, scuolaId }, { headers: { 'Cache-Control': 'no-store' } })
})
