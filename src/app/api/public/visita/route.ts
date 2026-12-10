import { randomUUID } from 'node:crypto'
import { after } from 'next/server'
import { normalizzaEmail, normalizzaTelefono } from '@/lib/crm/contatti'
import { sendEmailDetailed } from '@/lib/email/send'
import { CONTENUTI, COMUNE_SEDE } from '@/lib/landing/contenuti'
import { DESTINATARIO_AVVISO, testoAvviso, type EsitoCrm } from '@/lib/landing/avviso'
import { codiciAnnuncio, type CodiciAnnuncio } from '@/lib/landing/codici'
import { codiceProvaMeta, gettoneMeta, inviaLeadMeta } from '@/lib/landing/meta'
import {
  campiDelModulo, datiRichiesta, indirizzoGrazie, indirizzoModuloErrore, indirizzoNonRiuscito, nomeCompleto,
  richiestaVisitaSchema, sedeDaSlug, type RichiestaVisita,
} from '@/lib/landing/richiesta'
import { logEvento } from '@/lib/logging/logger'
import { clientIp, rateLimit } from '@/lib/security/rate-limit'
import { sediReali } from '@/lib/scuole/reali'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseData, parseMultipart } from '@/lib/validation/http'
import { withRoute } from '@/lib/logging/with-route'

/**
 * `POST /api/public/visita` · il modulo della pagina delle visite (`/visita`, piano del 09/12/2026).
 *
 * Porta anonima: chi lascia il numero non ha un account. Il perimetro è il tetto per IP (consumato PRIMA di leggere il
 * corpo), l'esca `sito_web`, lo schema zod (sede fra quelle vere, numero ed email riconosciuti da `normalizzaTelefono`
 * e `normalizzaEmail`, casella della privacy spuntata) e la sede cercata per nome fra le sedi reali. Chi passa può solo SCRIVERE una richiesta: non
 * legge niente, e la risposta è un indirizzo di pagina.
 *
 * Risponde SEMPRE con un 303 verso una pagina, mai JSON: il modulo lo posta il browser anche senza JavaScript, e una
 * risposta che non è una pagina sarebbe un vicolo cieco sul telefono di un genitore.
 *  · scheda nel CRM o posta partita → `/visita/grazie?sede&per&r` (r: identificativo casuale, anche per il Pixel;
 *    `per` solo se il link dell'annuncio portava l'età: il modulo non la chiede);
 *  · niente di registrato e posta fallita → `/visita/grazie#non-riuscito` (WhatsApp e numero);
 *  · dati da correggere → `/visita?sede&per#modulo-errore`.
 *
 * Il CRM si scrive con `crm_sito_richiesta` (migrazione 20261210092500): scheda nuova con origine e `creato_via` «sito»
 * (nome e cognome in `genitore_nome`, telefono, email), oppure la richiesta aggiunta alla storia della scheda che ha già
 * quel numero. Il messaggio della famiglia è il `testo` dell'evento `richiesta_sito`, come una nota. Gli agenti di vendita la leggono da
 * `GET /api/crm/ai/contatti/nuovi`. Sul database della CI la funzione non c'è (`PGRST202`): la richiesta resta salva
 * nella posta alla segreteria, e la famiglia vede comunque la pagina di grazie.
 */
const OP = 'public/visita:POST'
const TETTO = { limit: 10, windowMs: 10 * 60_000 }

const vaiA = (indirizzo: string) => new Response(null, { status: 303, headers: { location: indirizzo, 'cache-control': 'no-store' } })

/** Il CRM, con l'esito già classificato e il log scritto. Non lancia. */
async function registraNelCrm(
  supabase: Awaited<ReturnType<typeof createAdminClient>>, d: RichiestaVisita, scuolaId: string, evento: string, ora: Date,
  codici: CodiciAnnuncio | null,
): Promise<EsitoCrm> {
  const { data, error } = await supabase.rpc('crm_sito_richiesta', {
    p_scuola_id: scuolaId,
    p_telefono: d.telefono,
    p_telefono_norm: normalizzaTelefono(d.telefono),
    p_genitore_nome: nomeCompleto(d),
    p_email: d.email,
    p_email_norm: normalizzaEmail(d.email),
    p_messaggio: d.messaggio ?? null,
    p_dati: datiRichiesta(d, evento, ora, codici),
  })
  if (!error) return (data as { creata?: boolean } | null)?.creata ? 'nuova' : 'esistente'
  if (error.code === 'PGRST202') {
    // La migrazione non è applicata: in produzione è un guasto (la richiesta è solo nella posta), in CI è atteso.
    logEvento('visita', 'error', { operazione: OP, esito: 'crm-non-installato', error_code: error.code, scuola_id: scuolaId })
  } else if (/AMBIGUITA_CONTATTO/.test(error.message ?? '')) {
    logEvento('visita', 'warn', { operazione: OP, esito: 'ambiguita-contatto', scuola_id: scuolaId })
  } else {
    logEvento('visita', 'error', { operazione: OP, esito: 'crm-non-riuscito', error_code: error.code ?? null, scuola_id: scuolaId })
  }
  return 'non-registrata'
}

async function avvisaSegreteria(d: RichiestaVisita, sede: string, crm: EsitoCrm, ora: Date, evento: string): Promise<boolean> {
  const { subject, text } = testoAvviso({
    sede, eta: d.per, nome: d.nome, cognome: d.cognome, telefono: d.telefono, email: d.email, messaggio: d.messaggio,
    crm, quando: ora, campagna: d.utm_campaign,
  })
  const esito = await sendEmailDetailed({ to: [DESTINATARIO_AVVISO], subject, text, chiaveIdempotenza: `visita-${evento}` })
  if (!esito.ok) logEvento('visita', 'error', { operazione: OP, esito: 'avviso-non-partito', stato: crm })
  return esito.ok
}

export const POST = withRoute('public/visita:POST', async (request: Request) => {
  // Il tetto PRIMA del corpo: un anonimo non deve far leggere al server niente, oltre la soglia.
  const tetto = await rateLimit(`visita:${clientIp(request)}`, TETTO)
  if (!tetto.ok) {
    logEvento('visita', 'warn', { operazione: OP, esito: 'tetto-superato' })
    return vaiA(indirizzoNonRiuscito())
  }

  const corpo = await parseMultipart(request)
  if ('response' in corpo) return corpo.response
  const grezzo = campiDelModulo(corpo.data)

  // L'esca: la riempie solo un programma. Gli si risponde come a tutti, senza scrivere niente.
  if ((grezzo.sito_web ?? '').trim() !== '') {
    logEvento('visita', 'warn', { operazione: OP, esito: 'esca' })
    return vaiA(indirizzoGrazie('cesa', undefined, randomUUID()))
  }

  const v = parseData(richiestaVisitaSchema, grezzo)
  if ('response' in v) {
    logEvento('visita', 'info', { operazione: OP, esito: 'dati-non-validi' })
    return vaiA(indirizzoModuloErrore(grezzo.sede, grezzo.per))
  }
  const d = v.data
  const evento = randomUUID()
  const ora = new Date()
  // I codici dell'annuncio solo col «si» del modulo: `_ga` e `_fbp` possono esserci da una visita al vecchio sito.
  const codici = d.cookie === 'si' ? codiciAnnuncio(request, d, ora, CONTENUTI.googleId) : null

  let sede: Awaited<ReturnType<typeof sedeDaSlug>> = null
  let crm: EsitoCrm = 'non-registrata'
  try {
    const supabase = await createAdminClient()
    const sedi = await sediReali(supabase, OP)
    sede = sedi.error ? null : sedeDaSlug(sedi, d.sede)
    if (sede) crm = await registraNelCrm(supabase, d, sede.id, evento, ora, codici)
    else logEvento('visita', 'error', { operazione: OP, esito: 'sede-non-trovata', tipo: d.sede })
  } catch (err) {
    // Configurazione mancante o rete giù: la richiesta non deve morire qui, la posta è il ripiego.
    logEvento('visita', 'error', { operazione: OP, esito: 'crm-eccezione' }, err)
  }

  const nomeSede = sede?.nome ?? (d.sede === 'prova' ? 'Sede di prova' : `Kidville ${COMUNE_SEDE[d.sede]}`)
  if (crm === 'non-registrata') {
    // Il CRM non l'ha presa: la posta è l'unica copia, e si aspetta di sapere se è partita.
    if (!(await avvisaSegreteria(d, nomeSede, crm, ora, evento))) {
      logEvento('visita', 'error', { operazione: OP, esito: 'richiesta-persa', grado: d.per ?? null, scuola_id: sede?.id ?? null })
      return vaiA(indirizzoNonRiuscito(d.sede, d.per))
    }
  } else {
    after(() => avvisaSegreteria(d, nomeSede, crm, ora, evento))
  }

  // La sede di collaudo non sporca i conti: manda solo col codice degli eventi di prova, e allora marcata.
  const codiceProva = d.sede === 'prova' ? codiceProvaMeta() : null
  const gettone = gettoneMeta()
  if (gettone && d.cookie === 'si' && (d.sede !== 'prova' || codiceProva)) {
    after(() => inviaLeadMeta({
      eventId: evento, telefonoNorm: normalizzaTelefono(d.telefono) as string, emailNorm: normalizzaEmail(d.email) as string,
      sede: d.sede, eta: d.per, quando: ora,
      url: new URL('/visita', request.url).toString(), ip: clientIp(request), userAgent: request.headers.get('user-agent'),
      fbp: codici?.fbp, fbc: codici?.fbc, ...(codiceProva ? { codiceProva } : {}),
    }, gettone))
  }

  // Il battito: la sola prova che la pagina riceve richieste (nessuna schermata si riempie a vista).
  logEvento('visita', 'info', { operazione: OP, esito: 'richiesta-ricevuta', stato: crm, grado: d.per ?? null, scuola_id: sede?.id ?? null })
  return vaiA(indirizzoGrazie(d.sede, d.per, evento, Boolean(codiceProva)))
})
