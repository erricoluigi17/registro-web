import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/server-client'
import { requireUser } from '@/lib/auth/require-staff'
// ⚠️ I predicati si importano da `predicati-ruolo` e MAI da `require-staff`, che
// pure li ri-esporta: quasi 300 file di test sostituiscono `require-staff` per
// intero con una factory `vi.mock`, e un export in più là dentro li renderebbe
// rossi in massa («No "haUnRuolo" export is defined on the mock»). Il modulo puro
// non fa I/O, nessuno lo mocka, ed è il motivo per cui esiste.
import { haUnRuolo, type AppRole, type AppUser } from '@/lib/auth/predicati-ruolo'
import { assertFatturaInScope } from '@/lib/pagamenti/scope-fattura'
import { caricaVisibilitaFatture, type RigaVisibilitaFattura } from '@/lib/pagamenti/visibilita-fatture'
import { descriviTetto, leggiABlocchi } from '@/lib/db/leggi-a-blocchi'
import { parseQuery } from '@/lib/validation/http'
import { zUuid } from '@/lib/validation/common'
import { withRoute } from '@/lib/logging/with-route'
import { logErrore, logEvento } from '@/lib/logging/logger'

// GET /api/pagamenti/fattura/list?pagamento_id=  — elenco delle fatture (quote)
// emesse per un pagamento. Usato dalla UI quando un pagamento ha PIÙ fatture
// (genitori separati) per offrire un download per intestatario.
//
// Accesso: la FAMIGLIA del bambino (per legame, non per sede: due fratelli
// possono stare in due plessi) oppure la contabilità del plesso. Lo decide
// `assertFatturaInScope`, che ha assorbito sia il vecchio `assertPagamentoInScope`
// applicato a tutti — quello che dava 403 al genitore multi-sede — sia il blocco
// `isStaff`/`genitoreHasFiglio` scritto a mano qui dentro.
//
// ── IN BLOCCO: `?pagamento_ids=uuid,uuid,…` (da 1 a 50) ──────────────────────
//
// Una richiesta per riga di pagamento costava circa cinque chiamate a Supabase
// ciascuna. La forma in blocco risponde `{ success, data: { [pagamentoId]: Riga[] },
// negati: string[] }` e risparmia sulle LETTURE, non sulle regole: ogni pagamento
// passa lo stesso gate, la stessa visibilità per documento e lo stesso filtro di
// sede della forma singola (le funzioni qui sotto sono le stesse per tutte e due).
// `negati` raccoglie 403 e 404 senza distinguerli; un guasto resta un 500.

const getQuerySchema = z.object({ pagamento_id: zUuid })

const MASSIMO_PAGAMENTI = 50

const getBloccoSchema = z.object({
  pagamento_id: z.never({ error: 'Indica pagamento_id oppure pagamento_ids, non entrambi' }).optional(),
  pagamento_ids: z
    .string()
    // Un id ripetuto conta una volta (anche scritto con lettere maiuscole).
    .transform((elenco) => [...new Map(elenco.split(',').map((id) => [id.toLowerCase(), id])).values()])
    .pipe(z.array(zUuid).max(MASSIMO_PAGAMENTI, `Al massimo ${MASSIMO_PAGAMENTI} pagamenti per richiesta`)),
})

/** Quante verifiche o elenchi dello Storage partono insieme. */
const IN_PARALLELO = 10

const COLONNE_FATTURA = 'id, scuola_id, numero, anno, quota_label, quota_adult_id, intestatario, pdf_path, sdi_stato, sdi_stato_label, sdi_scarto_motivo, modalita_emissione, parent_registry_id'

/**
 * Codici PostgREST che significano «questo schema qui non c'è», non «è andata
 * storta una lettura»: il DB E2E della CI non è migrato, e lì `fatture_emesse`
 * può non esistere affatto.
 *  42P01 tabella assente · 42703 colonna assente (SELECT) · PGRST204 colonna
 *  assente (INSERT/UPDATE) · PGRST205 tabella non in cache.
 */
const SCHEMA_ASSENTE = new Set(['42P01', '42703', 'PGRST204', 'PGRST205'])

/**
 * 500 — una lettura di PostgREST non è riuscita. `LETTURA_FALLITA` è già
 * dichiarato e tradotto: la sua frase («Non siamo riusciti a leggere i dati.
 * Riprova fra poco.») dice esattamente questo, in entrambe le lingue.
 */
const CODICE_LETTURA_FALLITA = 'LETTURA_FALLITA'

/**
 * 404 — la riga di `pagamenti` non c'è.
 *
 * ⚠️ La frase resta «Pagamento non trovato», che è anche la frase scritta a mano
 * in altri punti di `src/app/api/pagamenti/**` rimasti senza codice: il lock
 * `errori-con-codice` confronta le frasi del CATALOGO con i corpi SENZA codice,
 * quindi la voce i18n di `PAGAMENTO_NON_TROVATO` dev'essere una frase sua e non
 * questa — altrimenti renderebbe rossi quei punti, che questo lavoro non tocca.
 * Stessa ragione già scritta accanto a `PAGAMENTO_INESISTENTE`.
 */
const CODICE_PAGAMENTO_NON_TROVATO = 'PAGAMENTO_NON_TROVATO'

interface RigaFattura {
  id: string
  scuola_id: string | null
  numero: number
  anno: number
  quota_label: string | null
  quota_adult_id: string | null
  intestatario: { nome?: string; cognome?: string } | null
  pdf_path: string | null
  sdi_stato: number | null
  sdi_stato_label: string | null
  /** Il perché di uno scarto, nelle parole di Aruba/SDI. Vedi `RUOLI_MOTIVO_SCARTO`. */
  sdi_scarto_motivo: string | null
  modalita_emissione: 'ordinaria' | 'quote_separate' | null
  parent_registry_id: string | null
}

function stessaSedeFattura(scuolaFattura: unknown, scuolaPagamento: unknown): boolean {
  return typeof scuolaFattura === 'string'
    && typeof scuolaPagamento === 'string'
    && scuolaFattura.trim() !== ''
    && scuolaPagamento.trim() !== ''
    && scuolaFattura.trim().toLowerCase() === scuolaPagamento.trim().toLowerCase()
}

/**
 * CHI PUÒ LEGGERE IL MOTIVO DI UNO SCARTO — e perché non basta il gate di questa
 * rotta.
 *
 * ─── IL GATE AMMETTE DUE PUBBLICI DIVERSI ──────────────────────────────────
 *
 * `assertFatturaInScope` fa passare la FAMIGLIA (per legame col bambino) e lo
 * STAFF (per plesso): questo elenco lo chiedono tutte e due le pelli, la card del
 * genitore (`StoricoPagamenti`) e la riga della segreteria (`FatturaButton`).
 * Sono entrambi accessi legittimi allo stesso elenco, quindi il permesso non
 * basta a decidere quali CAMPI far viaggiare.
 *
 * ─── PERCHÉ QUESTO CAMPO SI FERMA QUI ──────────────────────────────────────
 *
 * `sdi_scarto_motivo` è prosa tecnica del provider — «00311 - Codice
 * destinatario non valido», «Codice fiscale del cessionario non valido» — scritta
 * per chi ritrasmette il documento. A una famiglia non dice niente di azionabile
 * e racconta il funzionamento interno della fatturazione della scuola; per di più
 * è testo del server, mentre le schermate di famiglia prendono le loro frasi dal
 * catalogo i18n (T10-F1), che è la stessa ragione per cui `sdi_stato_label` non
 * si rende (vedi il commento su `FatturaScaricabile`, in
 * `@/lib/pagamenti/scarico-fattura`).
 *
 * ⚠️ E NON BASTA CHE LA UI DEL GENITORE NON LO RENDA: una risposta HTTP si
 * ispeziona, e ciò che viaggia è consegnato. Il campo si OMETTE dal corpo, non si
 * nasconde a schermo.
 *
 * ─── SUI RUOLI REALI, NON SULLA VESTE ──────────────────────────────────────
 *
 * `haUnRuolo` guarda `utenti.ruolo` + il ponte `parents`, non il cookie del ruolo
 * attivo: una segretaria che è anche mamma resta una segretaria anche mentre
 * guarda l'app da genitore. È AUTORIZZAZIONE, e l'autorizzazione non cambia con
 * la vista che si sta guardando (`@/lib/auth/predicati-ruolo`).
 *
 * L'elenco è lo stesso di `RUOLI_CONTABILITA` in `@/lib/pagamenti/scope-fattura`,
 * ed è ricopiato invece di importato per una ragione precisa: là dentro decide
 * CHI PASSA IL GATE, qui decide COSA VEDE CHI È GIÀ PASSATO. Sono due domande
 * diverse sullo stesso insieme di oggi, e legarle vorrebbe dire che allargare
 * l'una allarga l'altra in silenzio — per esempio ammettendo un ruolo nuovo
 * all'elenco delle fatture e regalandogli, senza che nessuno lo decida, anche la
 * prosa del provider.
 */
const RUOLI_MOTIVO_SCARTO: readonly AppRole[] = ['admin', 'coordinator', 'segreteria']

/**
 * I nomi degli oggetti che il bucket `fatture` ha DAVVERO per questo pagamento,
 * oppure `null` se l'elenco non è interrogabile.
 *
 * ─── PERCHÉ NON BASTA LA COLONNA ───────────────────────────────────────────
 *
 * `pdf_disponibile` valeva `!!r.pdf_path`, cioè si fidava di una colonna scritta
 * da un'altra rotta (`fattura/sync`) in un altro momento. Se l'upload nel bucket
 * fallisce dopo che la riga è stata scritta — o se qualcuno ripulisce lo Storage
 * — la colonna continua a dire «sì» e il pulsante «Scarica» porta a un 404. Il
 * dato che conta è nel bucket, e si guarda nel bucket.
 *
 * ─── UNA SOLA CHIAMATA, E PERCHÉ UN PREFISSO BASTA ─────────────────────────
 *
 * Le chiavi hanno la forma `<pagamento_id>-<numero>.pdf` e stanno in RADICE
 * (`fattura/sync` le scrive così): un `search` sul solo `pagamento_id` le copre
 * tutte, quante che siano le quote. Una `list` per riga sarebbe N chiamate allo
 * Storage per disegnare un elenco che ne ha bisogno di una.
 *
 * ─── FAIL-CLOSED ───────────────────────────────────────────────────────────
 *
 * Se l'elenco non si può leggere si risponde `null`, e il chiamante mette tutti
 * i `pdf_disponibile` a `false`. Meglio nessun pulsante che un pulsante che dà
 * 404: il primo si spiega da sé («il documento non è ancora pronto»), il secondo
 * fa telefonare in segreteria.
 */
async function nomiNelBucket(
  supabase: SupabaseClient,
  pagamentoId: string,
): Promise<Set<string> | null> {
  try {
    const { data, error } = await supabase.storage
      .from('fatture')
      .list('', { limit: 100, search: pagamentoId })
    // `supabase-storage-js` NON lancia: ritorna `{ data, error }`. Livello
    // `error` perché la conseguenza si vede a schermo — spariscono dei pulsanti
    // di download che dovrebbero esserci.
    if (error || !data) {
      logEvento('storage', 'error', {
        operazione: 'pagamenti/fattura/list:GET',
        bucket: 'fatture',
        esito: 'elenco-non-interrogabile',
        pagamento_id: pagamentoId,
      }, error ?? undefined)
      return null
    }
    return new Set(data.map((o) => String((o as { name?: unknown }).name ?? '')))
  } catch (e) {
    logEvento('storage', 'error', {
      operazione: 'pagamenti/fattura/list:GET',
      bucket: 'fatture',
      esito: 'elenco-non-interrogabile',
      pagamento_id: pagamentoId,
    }, e)
    return null
  }
}

interface PagamentoLetto {
  id: string
  scuola_id: string | null
  alunno_id: string | null
  tipo: string | null
}

/** 500 — la riga di `pagamenti` non si è potuta leggere: non è «non esiste». */
function pagamentoNonLetto(errore: unknown): NextResponse {
  logErrore({ operazione: 'pagamenti/fattura/list:GET', stato: 500, evento: 'db' }, errore)
  return NextResponse.json(
    { error: 'Lettura del pagamento non riuscita', codice: CODICE_LETTURA_FALLITA },
    { status: 500 },
  )
}

/**
 * La lettura di `fatture_emesse` è fallita. `null` = lo schema qui non c'è, e il
 * chiamante risponde con elenchi vuoti; altrimenti è il 500 già pronto.
 *
 * ─── LA PROSA DI POSTGREST NON ARRIVA A UNA SCHERMATA DI FAMIGLIA ───────────
 *
 * Qui c'era `{ error: error.message }`: davanti a un genitore finiva il messaggio
 * inglese del database, col nome di una colonna dentro. È lo stesso difetto che
 * il 2026-09-05 ha messo davanti alla segreteria di Cesa «there is no unique or
 * exclusion constraint matching the ON CONFLICT specification», nove volte di fila.
 */
function registroNonLetto(errore: unknown): NextResponse | null {
  const codice = (errore as { code?: string }).code ?? ''
  if (SCHEMA_ASSENTE.has(codice)) {
    // Non è un guasto: è il DB E2E della CI, che non è migrato. Elenco vuoto
    // e una riga `info` per dirlo — il canale `db` è in deroga dichiarata
    // (`DEROGHE_INFO_NON_PERSISTITI`) proprio per questi degradi di schema.
    logEvento('db', 'info', {
      operazione: 'pagamenti/fattura/list:GET',
      esito: 'registro-fatture-assente',
      entita_tipo: 'fatture_emesse',
      error_code: codice,
    }, errore)
    return null
  }
  logEvento('db', 'error', {
    operazione: 'pagamenti/fattura/list:GET',
    esito: 'registro-fatture-non-letto',
    entita_tipo: 'fatture_emesse',
    error_code: codice || null,
  }, errore)
  return NextResponse.json(
    { error: 'Elenco delle fatture non disponibile', codice: CODICE_LETTURA_FALLITA },
    { status: 500 },
  )
}

/**
 * Le righe registrate sulla sede del pagamento. Passa PRIMA della visibilità; una
 * riga di un'altra sede non esce e lascia un log.
 */
function soloDellaSede(tutte: RigaFattura[], pagamentoId: string, scuolaPagamento: unknown): RigaFattura[] {
  const dellaSede = tutte.filter((riga) => stessaSedeFattura(riga.scuola_id, scuolaPagamento))
  const righeFuoriSede = tutte.length - dellaSede.length
  if (righeFuoriSede > 0) {
    logEvento('fattura', 'error', {
      operazione: 'pagamenti/fattura/list:GET',
      esito: 'registro-sede-incoerente',
      pagamento_id: pagamentoId,
      scuola_id: scuolaPagamento as string | null,
      righe_fuori_sede: righeFuoriSede,
    }, undefined, { distingui: ['pagamento_id', 'scuola_id'] })
  }
  return dellaSede
}

/**
 * Una riga per quota: tengo la più recente (numero massimo), così una quota
 * scartata e poi ri-emessa non compare due volte. E il motivo dello scarto
 * segue QUELLA riga, non la più vecchia: mostrare il rifiuto di un documento
 * già sostituito manderebbe la segreteria a correggere una fattura ripartita.
 *
 * Riceve righe GIÀ filtrate per visibilità: una riemissione più recente ma
 * intestata all'altro genitore non può cancellare dall'elenco la quota visibile.
 */
function unaPerQuota(visibili: RigaFattura[]): RigaFattura[] {
  const perQuota = new Map<string, RigaFattura>()
  for (const r of visibili) {
    const key = r.quota_adult_id ?? '__single__'
    const cur = perQuota.get(key)
    if (!cur || r.numero >= cur.numero) perQuota.set(key, r)
  }

  return [...perQuota.values()].sort((a, b) => a.numero - b.numero)
}

/** Le righe scelte nella forma che viaggia verso il client. */
async function componiElenco(
  supabase: SupabaseClient,
  pagamentoId: string,
  scelte: RigaFattura[],
  motivoVisibile: boolean,
) {
  // Lo Storage si interroga UNA volta sola, e solo se c'è almeno una chiave da
  // verificare: quando nessuna riga ha `pdf_path` la risposta è già nota (tutti
  // `false`) e una chiamata al bucket sarebbe pagata per niente.
  const daVerificare = scelte.some((r) => Boolean(r.pdf_path))
  const presenti = daVerificare ? await nomiNelBucket(supabase, pagamentoId) : new Set<string>()

  return scelte.map((r) => {
    const intest = r.intestatario ?? {}
    const nome = `${intest.nome ?? ''} ${intest.cognome ?? ''}`.trim()
    return {
      id: r.id,
      numero: r.numero,
      anno: r.anno,
      quota_label: r.quota_label,
      intestatario: nome || r.quota_label || 'Intestatario',
      // La colonna dice DOVE cercare, il bucket dice se c'è: servono entrambi.
      pdf_disponibile: Boolean(r.pdf_path) && presenti !== null && presenti.has(r.pdf_path as string),
      sdi_stato_label: r.sdi_stato_label,
      // La chiave si OMETTE, non si azzera: per la famiglia questo campo non
      // deve comparire affatto nel corpo — nemmeno come `null`, che sarebbe
      // comunque il racconto di una colonna che non la riguarda.
      ...(motivoVisibile ? { sdi_scarto_motivo: r.sdi_scarto_motivo ?? null } : {}),
    }
  })
}

/** Come `Promise.all(voci.map(f))`, ma a gruppi di `IN_PARALLELO`. */
async function aGruppi<T, R>(voci: T[], f: (voce: T) => Promise<R>): Promise<R[]> {
  const esiti: R[] = []
  for (let i = 0; i < voci.length; i += IN_PARALLELO) {
    esiti.push(...(await Promise.all(voci.slice(i, i + IN_PARALLELO).map(f))))
  }
  return esiti
}

interface Voce {
  /** L'id com'è stato chiesto: è la chiave della risposta. */
  richiesto: string
  pag: PagamentoLetto
}

/**
 * Il gate su pagamenti che hanno LO STESSO alunno e la STESSA sede.
 *
 * Il verdetto di `assertFatturaInScope` dipende da chi chiede, dall'alunno (il
 * legame di famiglia) e dalla sede del pagamento (lo scope di lavoro): a parità
 * di tutti e tre, un SÌ vale per tutto il gruppo. L'alunno da solo non basta:
 * allo staff di una sede aprirebbe i pagamenti dello stesso bambino in un'altra.
 * ⚠️ Se il gate comincerà a guardare altro del pagamento, va nella chiave del
 * gruppo anche quello.
 *
 * Un NO invece si ripete pagamento per pagamento: ogni rifiuto deve lasciare la
 * sua riga di log, come nella richiesta singola. Succede solo fuori dall'uso
 * normale, quindi non costa.
 */
async function verificaGruppo(
  supabase: SupabaseClient,
  user: AppUser,
  gruppo: Voce[],
): Promise<{ guasto: NextResponse } | { ammesse: Voce[] }> {
  const ammesse: Voce[] = []
  for (const [i, voce] of gruppo.entries()) {
    const rifiuto = await assertFatturaInScope(supabase, user, voce.richiesto, voce.pag.alunno_id)
    if (!rifiuto) {
      if (i === 0) return { ammesse: gruppo }
      ammesse.push(voce)
    } else if (rifiuto.status !== 403 && rifiuto.status !== 404) {
      // «Non ho potuto verificare» non è «non è tuo».
      return { guasto: rifiuto }
    }
  }
  return { ammesse }
}

/**
 * La forma in blocco (`?pagamento_ids=`). `user` viene da `requireUser`.
 *
 * ⚠️ Per `isolamento-sede-coverage` questa funzione è `<modulo>`, ed è esentata:
 * legge per id arrivati dal client. L'ordine è ciò che regge l'esenzione: di
 * `pagamenti` non esce niente, e `fatture_emesse` si legge SOLO per i pagamenti
 * passati da `assertFatturaInScope` (via `verificaGruppo`). Una query nuova in
 * una funzione di questo file erediterebbe l'esenzione: non aggiungerla senza
 * rileggere quella voce.
 */
async function elencoInBlocco(request: Request, user: AppUser): Promise<Response> {
  const q = parseQuery(request, getBloccoSchema)
  if ('response' in q) return q.response
  const richiesti = q.data.pagamento_ids

  const supabase = await createAdminClient()

  const { data: lette, error: errPag } = await supabase
    .from('pagamenti')
    .select('id, scuola_id, alunno_id, tipo')
    .in('id', richiesti)
  if (errPag) return pagamentoNonLetto(errPag)
  const perId = new Map(((lette ?? []) as PagamentoLetto[]).map((p) => [p.id.toLowerCase(), p]))

  const gruppi = new Map<string, Voce[]>()
  for (const richiesto of richiesti) {
    const pag = perId.get(richiesto.toLowerCase())
    if (!pag) continue
    const chiave = JSON.stringify([pag.alunno_id, pag.scuola_id])
    gruppi.set(chiave, [...(gruppi.get(chiave) ?? []), { richiesto, pag }])
  }

  const verdetti = await aGruppi([...gruppi.values()], (gruppo) => verificaGruppo(supabase, user, gruppo))
  const passati = new Map<string, Voce>()
  for (const verdetto of verdetti) {
    if ('guasto' in verdetto) return verdetto.guasto
    for (const voce of verdetto.ammesse) passati.set(voce.richiesto, voce)
  }
  const ammesse = richiesti.flatMap((id) => passati.get(id) ?? [])
  // Inesistenti e altrui insieme: chi chiede non deve poterli distinguere.
  const negati = richiesti.filter((id) => !passati.has(id))
  if (ammesse.length === 0) return NextResponse.json({ success: true, data: {}, negati })

  // La visibilità dipende da chi chiede, dalla sede e dal tipo di voce.
  const chiaveVisibilita = (pag: PagamentoLetto) => JSON.stringify([pag.scuola_id, pag.tipo])
  const predicati = new Map<string, (riga: RigaVisibilitaFattura) => boolean>()
  for (const { pag } of ammesse) {
    if (predicati.has(chiaveVisibilita(pag))) continue
    const esito = await caricaVisibilitaFatture(supabase, user, pag.scuola_id as string, pag.tipo)
    if (esito.esito === 'errore') return esito.response
    predicati.set(chiaveVisibilita(pag), esito.puoVedere)
  }

  // A blocchi: PostgREST taglia a 1000 righe senza dirlo, e con 50 pagamenti le
  // quote più recenti sparirebbero dall'elenco.
  const lettura = await leggiABlocchi<RigaFattura & { pagamento_id: string }>(() =>
    supabase
      .from('fatture_emesse')
      .select(`pagamento_id, ${COLONNE_FATTURA}`)
      .in('pagamento_id', ammesse.map((voce) => voce.pag.id))
      .order('numero', { ascending: true }),
  )
  if (!lettura.ok) {
    if (lettura.motivo === 'tetto') {
      logErrore(
        { operazione: 'pagamenti/fattura/list:GET', stato: 500, evento: 'db' },
        new Error(descriviTetto('fatture_emesse', lettura)),
      )
      return NextResponse.json(
        { error: 'Elenco delle fatture non disponibile', codice: CODICE_LETTURA_FALLITA },
        { status: 500 },
      )
    }
    const risposta = registroNonLetto(lettura.error)
    if (risposta) return risposta
  }

  const perPagamento = new Map<string, RigaFattura[]>()
  for (const riga of lettura.ok ? lettura.righe : []) {
    perPagamento.set(riga.pagamento_id, [...(perPagamento.get(riga.pagamento_id) ?? []), riga])
  }

  const motivoVisibile = haUnRuolo(user, RUOLI_MOTIVO_SCARTO)
  const elenchi = await aGruppi(ammesse, async ({ richiesto, pag }) => {
    const registrate = soloDellaSede(perPagamento.get(pag.id) ?? [], richiesto, pag.scuola_id)
    const scelte = unaPerQuota(registrate.filter(predicati.get(chiaveVisibilita(pag))!))
    return [richiesto, await componiElenco(supabase, richiesto, scelte, motivoVisibile)] as const
  })

  return NextResponse.json({ success: true, data: Object.fromEntries(elenchi), negati })
}

export const GET = withRoute('pagamenti/fattura/list:GET', async (request: Request) => {
  try {
    const auth = await requireUser(request)
    if (auth.response) return auth.response

    if (new URL(request.url).searchParams.has('pagamento_ids')) {
      return await elencoInBlocco(request, auth.user)
    }

    const q = parseQuery(request, getQuerySchema)
    if ('response' in q) return q.response
    const { pagamento_id } = q.data

    const supabase = await createAdminClient()

    // La riga si legge PRIMA del gate: al gate serve `alunno_id`, perché per la
    // famiglia il perimetro è il LEGAME col bambino e non il plesso.
    const { data: pag, error: errPag } = await supabase
      .from('pagamenti')
      .select('id, scuola_id, alunno_id, tipo')
      .eq('id', pagamento_id)
      .maybeSingle()
    // PostgREST non lancia: senza questo controllo un guasto di lettura sarebbe
    // uscito come «Pagamento non trovato», cioè un'affermazione su un dato che
    // non si è letto.
    if (errPag) return pagamentoNonLetto(errPag)
    if (!pag) {
      return NextResponse.json(
        { error: 'Pagamento non trovato', codice: CODICE_PAGAMENTO_NON_TROVATO },
        { status: 404 },
      )
    }

    const fuoriScope = await assertFatturaInScope(supabase, auth.user, pagamento_id, pag.alunno_id as string | null)
    if (fuoriScope) return fuoriScope

    const visibilita = await caricaVisibilitaFatture(
      supabase,
      auth.user,
      pag.scuola_id as string,
      pag.tipo as string | null,
    )
    if (visibilita.esito === 'errore') return visibilita.response

    const { data, error } = await supabase
      .from('fatture_emesse')
      .select(COLONNE_FATTURA)
      .eq('pagamento_id', pagamento_id)
      .order('numero', { ascending: true })
    if (error) return registroNonLetto(error) ?? NextResponse.json({ success: true, data: [] })

    const tutte = (data ?? []) as unknown as RigaFattura[]
    const dellaSede = soloDellaSede(tutte, pagamento_id, pag.scuola_id)
    // Il filtro per documento viene PRIMA del dedupe (vedi `unaPerQuota`).
    const scelte = unaPerQuota(dellaSede.filter(visibilita.puoVedere))

    // La domanda si fa UNA volta, fuori dal ciclo: è una proprietà di chi chiede,
    // non della singola riga.
    const motivoVisibile = haUnRuolo(auth.user, RUOLI_MOTIVO_SCARTO)

    const fatture = await componiElenco(supabase, pagamento_id, scelte, motivoVisibile)

    return NextResponse.json({ success: true, data: fatture })
  } catch (err) {
    logErrore({ operazione: 'pagamenti/fattura/list:GET', stato: 500 }, err)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
})
