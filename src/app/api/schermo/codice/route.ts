import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { clientIp, rateLimit } from '@/lib/security/rate-limit'
import { nomeSede } from '@/lib/scuole/reali'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseQuery } from '@/lib/validation/http'
import { leggiRegole } from '@/lib/timbrature/dati'
import { COOKIE_SCHERMO, improntaCredenziale, schermoDaCredenziale, segnaVisto, valoriSchermo } from '@/lib/timbrature/schermo'

/**
 * `GET /api/schermo/codice` · i valori correnti di QR e cifre per lo schermo all'ingresso.
 *
 * Porta senza sessione: il gate è il cookie `kv_schermo` (credenziale casuale di 32 byte, nel database solo l'impronta).
 * La pagina la chiama ogni 5-10 secondi: per questo un successo NON scrive nessuna riga di log (sarebbero 8.640 al giorno).
 * Restano loggati i rifiuti e gli errori. `app_log` deduplica per (impronta, giorno): rifiuti identici sommano le occorrenze
 * su UNA riga, perché nel log non entrano né IP né credenziale né `distingui`; la pagina poi ritenta ogni 5 minuti dopo un 401/409. Non restituisce mai il segreto né valori di finestre future.
 */
const OP = 'schermo/codice:GET'
// Due tetti. Per IP, largo: tre schermi sulla stessa rete con codici da 5 secondi fanno 36 richieste al minuto, e un
// tetto stretto li spegnerebbe a vicenda (un codice che scompare = nessuno timbra). Per schermo, dopo il cookie.
const TETTO_IP = { limit: 120, windowMs: 60_000 }
const TETTO_SCHERMO = { limit: 60, windowMs: 60_000 }
// Nessun parametro è atteso: quelli in più (es. un numero per evitare la cache) si ignorano.
const querySchema = z.object({}).passthrough()

const nonSalvare = { 'Cache-Control': 'no-store' }
const risposta = (corpo: Record<string, unknown>, status: number, extra: Record<string, string> = {}) =>
  NextResponse.json(corpo, { status, headers: { ...nonSalvare, ...extra } })

function troppeRichieste(retryAfterMs: number, tipo: 'ip' | 'schermo') {
  logEvento('timbrature', 'warn', { operazione: OP, esito: 'tetto-superato', tipo })
  return risposta({ error: 'Troppe richieste', codice: 'TROPPE_RICHIESTE' }, 429, {
    'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
  })
}

export const GET = withRoute('schermo/codice:GET', async (request: NextRequest) => {
  const tetto = await rateLimit(`schermo-ip:${clientIp(request)}`, TETTO_IP)
  if (!tetto.ok) return troppeRichieste(tetto.retryAfterMs, 'ip')
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response

  const adesso = new Date()
  const db = await createAdminClient()

  const schermo = await schermoDaCredenziale(db, request.cookies.get(COOKIE_SCHERMO)?.value)
  if (!schermo.ok) {
    if (schermo.motivo === 'funzione-assente') return risposta({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, 409)
    logErrore({ operazione: OP, stato: 500 }, schermo.error)
    return risposta({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, 500)
  }
  if (!schermo.data) {
    logEvento('timbrature', 'warn', { operazione: OP, esito: 'schermo-non-riconosciuto' })
    return risposta({ error: 'Schermo non abbinato', codice: 'SCHERMO_NON_ABBINATO' }, 401)
  }

  const tettoSchermo = await rateLimit(`schermo-cred:${improntaCredenziale(request.cookies.get(COOKIE_SCHERMO)?.value ?? '')}`, TETTO_SCHERMO)
  if (!tettoSchermo.ok) return troppeRichieste(tettoSchermo.retryAfterMs, 'schermo')

  const regole = await leggiRegole(db, [schermo.data.scuolaId])
  if (!regole.ok) {
    if (regole.motivo === 'funzione-assente') return risposta({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, 409)
    logErrore({ operazione: OP, stato: 500 }, regole.error)
    return risposta({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, 500)
  }
  const sede = regole.data[0]
  if (!sede || !sede.attiva) return risposta({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, 409)

  await segnaVisto(db, schermo.data, adesso)
  const nome = await nomeSede(db, schermo.data.scuolaId, OP)
  const v = valoriSchermo(schermo.data.segreto, sede, adesso)
  return risposta(
    {
      sede: nome,
      qr: v.qr,
      cifre: v.cifre,
      qrScadeTraMs: v.qrScadeTraMs,
      cifreScadeTraMs: v.cifreScadeTraMs,
      oraServer: adesso.toISOString(),
    },
    200,
  )
})
