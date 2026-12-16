import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireDocente } from '@/lib/auth/require-staff'
import { dataCivile } from '@/i18n/config'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { nomeSede } from '@/lib/scuole/reali'
import { rateLimit, tettoRaggiunto } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/server-client'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { fallimento, leggiGiornate } from '@/lib/timbrature/dati'
import { informativaVista } from '@/lib/timbrature/informativa'
import { statoDiOggi } from '@/lib/timbrature/oggi'
import { verificaCodice } from '@/lib/timbrature/schermo'
import { regoleSeAccese } from '@/lib/timbrature/sede-insegnante'
import { riepilogoMese } from '@/lib/timbrature/riepilogo'

/**
 * Timbrature dell'insegnante, dalla sua app.
 *  · `GET ?mese=YYYY-MM` — il proprio mese, in sola lettura. Di chi è lo decide la sessione: nessun parametro lo cambia.
 *  · `POST { verso, canale, codice }` — timbra. L'ora è quella del server: un'ora mandata dal telefono non esiste per
 *    lo schema, e `timbratura_registra` scrive `now()`. Mai in coda: se il server non risponde, non è stato registrato.
 */
const TETTO = { limit: 5, windowMs: 60_000 }
// Venti codici rifiutati per persona e per GIORNO DI ROMA: la data sta nella chiave, quindi a mezzanotte (di Roma) si riparte.
// La finestra è più larga del giorno solo perché la riga si possa ripulire: a separare i giorni è la chiave.
const TETTO_RIFIUTI = { limit: 20, windowMs: 24 * 3600_000 }
const chiaveRifiuti = (utenteId: string, adesso: Date) => `timbratura-rifiuti:${utenteId}:${dataCivile(adesso)}`
const RUOLI = ['educator'] as const

const querySchema = z.object({ mese: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
const bodySchema = z.object({
  verso: z.enum(['entrata', 'uscita']),
  canale: z.enum(['qr', 'cifre']),
  codice: z.string().min(1).max(64),
})
// QR: i 16 caratteri già senza prefisso. Cifre: sei cifre. Qualunque altra forma non è un codice.
const FORMA = { qr: /^[A-Za-z0-9_-]{16}$/, cifre: /^\d{6}$/ } as const

const spente = () => NextResponse.json({ error: 'Timbrature non attive', codice: 'TIMBRATURE_SPENTE' }, { status: 409 })
const interno = () => NextResponse.json({ error: 'Errore interno', codice: 'ERRORE_INTERNO' }, { status: 500 })

function ultimoDelMese(mese: string): string {
  const [a, m] = mese.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
}

export const GET = withRoute('teacher/timbrature:GET', async (request: Request) => {
  const auth = await requireDocente(request, RUOLI)
  if (auth.response) return auth.response
  const q = parseQuery(request, querySchema)
  if ('response' in q) return q.response

  const OP = 'teacher/timbrature:GET'
  const db = await createAdminClient()
  const regole = await regoleSeAccese(db, auth.user.scuola_id, new Date())
  if (!regole.ok) {
    if (regole.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, regole.error)
    return interno()
  }
  if (!regole.data) return spente()

  // Il mese si ferma a OGGI, come il quadro del responsabile: le assenze future già registrate non entrano nei totali di uno
  // solo dei due (le due viste devono dare gli stessi numeri).
  const adesso = new Date()
  const dal = `${q.data.mese}-01`
  const al = [ultimoDelMese(q.data.mese), dataCivile(adesso)].sort()[0]
  if (dal > al) return NextResponse.json({ giornate: [], riepilogo: riepilogoMese([]) })
  const g = await leggiGiornate(db, { regole: regole.data, dal, al, utenteIds: [auth.user.id], adesso })
  if (!g.ok) {
    if (g.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, g.error)
    return interno()
  }
  const giornate = g.data.map((x) => ({
    giorno: x.giorno,
    stato: x.stato,
    minutiRitardo: x.minutiRitardo,
    oraAttesa: x.oraAttesa,
    entrata: x.entrata,
    uscita: x.uscita,
    inProva: x.inProva,
    chiusura: x.chiusura,
    turno: x.turno ? { inizio: x.turno.inizio, fine: x.turno.fine } : null,
    timbrature: x.timbrature.map((t) => ({ verso: t.verso, avvenutaIl: t.avvenutaIl })),
  }))
  return NextResponse.json({ giornate, riepilogo: riepilogoMese(g.data) })
})

export const POST = withRoute('teacher/timbrature:POST', async (request: Request) => {
  const OP = 'teacher/timbrature:POST'
  const auth = await requireDocente(request, RUOLI)
  if (auth.response) return auth.response
  const userId = auth.user.id

  const tetto = await rateLimit(`timbratura:${userId}`, TETTO)
  if (!tetto.ok) {
    logEvento('timbrature', 'warn', { operazione: OP, esito: 'tetto-superato', utente_id: userId })
    return NextResponse.json(
      { error: 'Troppi tentativi', codice: 'TROPPE_RICHIESTE' },
      { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(tetto.retryAfterMs / 1000))) } },
    )
  }
  const b = await parseBody(request, bodySchema)
  if ('response' in b) return b.response
  const { verso, canale, codice } = b.data

  const adesso = new Date()
  const db = await createAdminClient()
  const sedeMadre = auth.user.scuola_id as string | null | undefined

  const regole = await regoleSeAccese(db, sedeMadre, adesso)
  if (!regole.ok) {
    if (regole.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, regole.error)
    return interno()
  }
  if (!regole.data || !sedeMadre) return spente()

  const vista = await informativaVista(db, userId)
  if (!vista.ok) {
    if (vista.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, vista.error)
    return interno()
  }
  if (!vista.data) {
    return NextResponse.json({ error: 'Informativa da leggere', codice: 'INFORMATIVA_DA_LEGGERE' }, { status: 409 })
  }

  // Il verso richiesto si giudica sullo stato di OGGI, lo stesso che la scheda ha mostrato: una scheda rimasta aperta
  // da ieri non può timbrare un'uscita come prima riga del giorno. Se l'ultima timbratura valida ha già quel verso,
  // decide la funzione del database (doppio tocco entro 2 minuti = già registrata; dopo = GIA_TIMBRATO).
  const stato = await statoDiOggi(db, { regole: regole.data, utenteId: userId, adesso })
  if (!stato.ok) {
    if (stato.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, stato.error)
    return interno()
  }
  const ultima = stato.data.timbrature[stato.data.timbrature.length - 1]
  if (!(ultima && ultima.verso === verso) && stato.data.prossimo !== verso) {
    logEvento('timbrature', 'info', { operazione: OP, esito: 'verso-non-atteso', verso, utente_id: userId })
    return NextResponse.json({ error: 'La situazione di oggi è cambiata', codice: 'VERSO_NON_ATTESO' }, { status: 409 })
  }

  // I rifiuti hanno un tetto loro (20 al giorno di Roma per persona). Si guarda PRIMA di valutare il codice, e senza consumare:
  // chi ha esaurito i tentativi non può più indovinare, nemmeno con il codice giusto. Il tetto si consuma solo qui sotto, su un
  // codice sbagliato — mai su un guasto nostro e mai su chi timbra bene.
  const chiave = chiaveRifiuti(userId, adesso)
  const bloccato = async (motivo: string) => {
    logEvento('timbrature', 'warn', { operazione: OP, esito: 'tetto-rifiuti-superato', motivo, canale, utente_id: userId })
    return NextResponse.json(
      { error: 'Troppi codici sbagliati oggi', codice: 'TROPPI_CODICI_SBAGLIATI' },
      { status: 429 },
    )
  }
  if (await tettoRaggiunto(chiave, TETTO_RIFIUTI)) return await bloccato('prima-del-codice')
  const rifiuto = async (motivo: string) => {
    const tettoRifiuti = await rateLimit(chiave, TETTO_RIFIUTI)
    if (!tettoRifiuti.ok) return await bloccato(motivo)
    // Il codice non si registra mai: solo il motivo e il canale.
    logEvento('timbrature', 'warn', { operazione: OP, esito: 'codice-rifiutato', motivo, canale, utente_id: userId })
    return NextResponse.json({ error: 'Codice non valido o scaduto', codice: 'CODICE_NON_VALIDO' }, { status: 422 })
  }
  if (!FORMA[canale].test(codice)) return await rifiuto('forma')

  const sede = await verificaCodice(db, { canale, codice, sedeMadre, adesso })
  if (!sede.ok) {
    if (sede.motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, sede.error)
    return interno()
  }
  if (!sede.data) return await rifiuto('non-riconosciuto')

  const { data, error } = await db.rpc('timbratura_registra', {
    p_utente: userId,
    p_scuola: sede.data.scuolaId,
    p_verso: verso,
    p_metodo: canale,
  })
  if (error) {
    if (typeof error.message === 'string' && error.message.includes('GIA_TIMBRATO')) {
      logEvento('timbrature', 'info', { operazione: OP, esito: 'gia-timbrato', verso, canale, utente_id: userId })
      return NextResponse.json({ error: 'Già timbrato', codice: 'GIA_TIMBRATO' }, { status: 409 })
    }
    if (fallimento(error).motivo === 'funzione-assente') return spente()
    logErrore({ operazione: OP, stato: 500 }, error)
    return interno()
  }
  const riga = (Array.isArray(data) ? data[0] : data) as
    | { id: string; avvenuta_il: string; gia_registrata: boolean }
    | null
    | undefined
  if (!riga) {
    logErrore({ operazione: OP, stato: 500 }, new Error('timbratura_registra senza riga'))
    return interno()
  }

  const sedeNome = await nomeSede(db, sede.data.scuolaId, OP)
  logEvento('timbrature', 'info', {
    operazione: OP,
    esito: riga.gia_registrata ? 'doppio-tocco' : 'registrata',
    verso,
    canale,
    utente_id: userId,
    scuola_id: sede.data.scuolaId,
    giorno: dataCivile(adesso),
  })
  return NextResponse.json(
    { id: riga.id, verso, avvenutaIl: new Date(riga.avvenuta_il).toISOString(), sedeNome, giaRegistrata: riga.gia_registrata === true },
    { status: 201 },
  )
})
