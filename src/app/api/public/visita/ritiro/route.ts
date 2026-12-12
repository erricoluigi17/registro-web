import { after } from 'next/server'
import { z } from 'zod'
import { registraNoDopoInvio } from '@/lib/crm/scelta-cookie'
import { logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { clientIp, rateLimit } from '@/lib/security/rate-limit'
import { zUuid } from '@/lib/validation/common'
import { parseBody } from '@/lib/validation/http'

/**
 * `POST /api/public/visita/ritiro` · il «No» ai cookie dato DOPO aver inviato il modulo della pagina delle visite
 * (regia, 11/12/2026).
 *
 * La famiglia che ha inviato il modulo con «Accetto» e poi sceglie «No» nel riquadro dei cookie (su `/visita`, sulla
 * pagina di grazie o sull'informativa): la pagina manda qui l'identificativo casuale della sua richiesta, tenuto nel
 * cookie tecnico `kv_richiesta`, e la scheda del CRM riceve il «No» (`registraNoDopoInvio`): da lì la visita fissata non
 * va né a Meta né a Google. Vale solo da «sì» a «no»: un «Accetto» dato dopo non passa da qui.
 *
 * Porta anonima, come il modulo: tetto per indirizzo PRIMA del corpo, corpo `{ r }` e nient'altro (zod stretto), mai
 * dati personali (l'identificativo è casuale e viaggia nel corpo, non nell'indirizzo). Non rivela se l'identificativo
 * esiste: la risposta è SEMPRE 204 vuota, e la ricerca e la scrittura avvengono dopo la risposta (`after()`), così
 * nemmeno il tempo di risposta cambia. Il corpo storto è 400, il tetto 429: nessuno dei due dice niente di una richiesta.
 */
const OP = 'public/visita/ritiro:POST'
const TETTO = { limit: 10, windowMs: 10 * 60_000 }

const corpoSchema = z.object({ r: zUuid }).strict()

const vuota = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } })

export const POST = withRoute('public/visita/ritiro:POST', async (request: Request) => {
  // Il tetto PRIMA del corpo: un anonimo oltre la soglia non fa leggere al server niente.
  const tetto = await rateLimit(`visita-ritiro:${clientIp(request)}`, TETTO)
  if (!tetto.ok) {
    logEvento('visita', 'warn', { operazione: OP, esito: 'tetto-superato' })
    return vuota(429)
  }

  const corpo = await parseBody(request, corpoSchema)
  if ('response' in corpo) return corpo.response

  const r = corpo.data.r
  after(() => registraNoDopoInvio(r))
  return vuota(204)
})
