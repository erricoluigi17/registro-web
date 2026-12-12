import type { SupabaseClient } from '@supabase/supabase-js'
import { registraEvento } from '@/lib/crm/eventi'
import { logEvento } from '@/lib/logging/logger'
import { sediReali } from '@/lib/scuole/reali'
import { createAdminClient } from '@/lib/supabase/server-client'

/**
 * CRM · LA SCELTA SUI COOKIE DI UNA SCHEDA (pagina `/visita`, regia dell'11/12/2026).
 *
 * La famiglia risponde alla domanda sui cookie nel modulo: la risposta va nei `dati` dell'evento `richiesta_sito`
 * (`cookie: 'si' | 'no'`). Se DOPO l'invio sceglie «No» nel riquadro dei cookie (su `/visita`, sulla pagina di grazie o
 * sull'informativa), la pagina lo manda a `POST /api/public/visita/ritiro` e la scheda riceve un evento `modificata`
 * scritto dal sistema, con `dati.campi = 'cookie'` e `dati.scelta = 'no'`: resta nella storia, come ogni cambio.
 *
 * La scelta della scheda è quella dell'ultima richiesta che ne porta una, salvo un «No» arrivato DOPO quella richiesta.
 * Vale in un verso solo, da «sì» a «no»: un «Accetto» nel riquadro non scrive niente sulla scheda, e solo un modulo
 * nuovo con «Accetto» torna a dire «sì».
 */

export type DatiEvento = Record<string, unknown>
export interface RichiestaLetta { dati: DatiEvento; creato_il: string }
export type Scelta = 'si' | 'no'

/** I `dati` del «No» dato dopo l'invio: nomi e codici, mai un testo. */
export const DATI_NO_DOPO_INVIO = { campi: 'cookie', scelta: 'no' } as const

const conScelta = (r: RichiestaLetta) => r.dati.cookie === 'si' || r.dati.cookie === 'no'

/**
 * `richieste` dalla più recente. Il «No» vince se è arrivato dopo la richiesta che ha detto «sì», o nello stesso istante,
 * o se un orario non si legge: nel dubbio non si comunica niente.
 */
export function sceltaDellaScheda(
  richieste: readonly RichiestaLetta[],
  ultimoNo: string | null,
): { scelta: Scelta | null; richiesta: RichiestaLetta | undefined } {
  const richiesta = richieste.find(conScelta)
  const scelta = (richiesta?.dati.cookie as Scelta | undefined) ?? null
  if (scelta !== 'si' || !richiesta || ultimoNo === null) return { scelta, richiesta }
  const no = Date.parse(ultimoNo)
  const si = Date.parse(richiesta.creato_il)
  const dopo = Number.isNaN(no) || Number.isNaN(si) || no >= si
  return { scelta: dopo ? 'no' : 'si', richiesta }
}

/**
 * Legge le richieste dal sito della scheda (le ultime 20) e l'ultimo «No» dato dopo l'invio, sempre nella sua sede.
 * Lancia se il database risponde con un errore: chi chiama decide che cosa farne.
 */
export async function leggiSceltaCookie(
  supabase: SupabaseClient,
  schedaId: string,
  scuolaId: string,
): Promise<{ scelta: Scelta | null; richiesta: RichiestaLetta | undefined; richieste: RichiestaLetta[] }> {
  const [richieste, ritiri] = await Promise.all([
    supabase.from('crm_eventi').select('dati, creato_il')
      .eq('scheda_id', schedaId).eq('scuola_id', scuolaId).eq('tipo', 'richiesta_sito')
      .order('creato_il', { ascending: false }).limit(20),
    supabase.from('crm_eventi').select('creato_il')
      .eq('scheda_id', schedaId).eq('scuola_id', scuolaId).eq('tipo', 'modificata').eq('autore_via', 'sistema')
      .eq('dati->>campi', DATI_NO_DOPO_INVIO.campi)
      .order('creato_il', { ascending: false }).limit(1),
  ])
  for (const r of [richieste, ritiri]) if (r.error) throw new Error(`lettura della scelta sui cookie: ${r.error.code}`)
  const lette = ((richieste.data ?? []) as { dati: unknown; creato_il: unknown }[]).map((r) => ({
    dati: r.dati && typeof r.dati === 'object' ? (r.dati as DatiEvento) : {},
    creato_il: typeof r.creato_il === 'string' ? r.creato_il : '',
  }))
  const ultimo = ((ritiri.data ?? []) as { creato_il: unknown }[])[0]?.creato_il
  return { ...sceltaDellaScheda(lette, typeof ultimo === 'string' ? ultimo : null), richieste: lette }
}

const OPERAZIONE_NO = 'crm/scelta-cookie:no-dopo-invio'

/**
 * Il «No» dato dopo l'invio, dall'identificativo casuale della richiesta (`r`, lo stesso del «contatto» per Meta).
 *
 * Cerca l'evento `richiesta_sito` con quel `dati.evento` fra le sedi note (vere e di collaudo), poi, nella sede della
 * scheda: niente se la scheda è anonimizzata, niente se la scelta della scheda non è «sì» (già «no», o mai data);
 * altrimenti un evento `modificata` del sistema con `DATI_NO_DOPO_INVIO`. Non lancia e non risponde a nessuno: chi
 * chiama (la porta pubblica) dice sempre la stessa cosa, che l'identificativo esista o no. Una riga di log con l'esito,
 * mai l'identificativo.
 */
export async function registraNoDopoInvio(r: string): Promise<void> {
  const log = (livello: 'info' | 'warn' | 'error', esito: string, extra: Record<string, unknown> = {}, err?: unknown) =>
    logEvento('visita', livello, { operazione: OPERAZIONE_NO, esito, ...extra }, err)
  // Un tentativo in più (revisione finale, 11/12/2026): la famiglia ha già avuto il suo 204 e il browser ha già
  // dimenticato l'identificativo, quindi un guasto di un attimo qui perderebbe il «No». Il secondo giro rilegge tutto
  // da capo con una connessione nuova; scrivere due volte non si può, perché dopo il primo «No» la scelta è già «no».
  for (let tentativo = 1; ; tentativo++) {
    try {
      const { esito, campi } = await unTentativo(r)
      return log('info', esito, campi)
    } catch (err) {
      if (tentativo >= 2) return log('error', 'no-non-registrato', {}, err)
      log('warn', 'riprovo', {}, err)
    }
  }
}

/** Una lettura e, se serve, una scrittura. Lancia a ogni guasto, così chi chiama può riprovare. */
async function unTentativo(r: string): Promise<{ esito: string; campi?: Record<string, unknown> }> {
  const supabase = await createAdminClient()
  const sedi = await sediReali(supabase, OPERAZIONE_NO)
  if (sedi.error) throw new Error(`sedi non leggibili: ${sedi.error.code ?? ''}`)
  const note = sedi.tutte.map((s) => s.id)
  if (note.length === 0) return { esito: 'nessuna-richiesta' }

  const { data: trovate, error } = await supabase.from('crm_eventi').select('scheda_id, scuola_id')
    .eq('tipo', 'richiesta_sito').eq('dati->>evento', r).in('scuola_id', note).limit(1)
  if (error) throw new Error(`ricerca della richiesta: ${error.code}`)
  const trovata = ((trovate ?? []) as { scheda_id: unknown; scuola_id: unknown }[])[0]
  if (!trovata || typeof trovata.scheda_id !== 'string' || typeof trovata.scuola_id !== 'string') {
    return { esito: 'nessuna-richiesta' }
  }
  const schedaId = trovata.scheda_id
  const scuolaId = trovata.scuola_id
  const campi = { entita_id: schedaId, scuola_id: scuolaId }

  const [scheda, cookie] = await Promise.all([
    supabase.from('crm_schede').select('id, anonimizzata_il').eq('id', schedaId).eq('scuola_id', scuolaId).maybeSingle(),
    leggiSceltaCookie(supabase, schedaId, scuolaId),
  ])
  if (scheda.error) throw new Error(`lettura della scheda: ${scheda.error.code}`)
  if (!scheda.data) return { esito: 'nessuna-richiesta', campi }
  if ((scheda.data as { anonimizzata_il?: unknown }).anonimizzata_il) return { esito: 'scheda-anonimizzata', campi }
  if (cookie.scelta !== 'si') return { esito: 'niente-da-cambiare', campi }

  const scritto = await registraEvento(supabase, {
    schedaId, scuolaId, tipo: 'modificata', autore: null, autoreVia: 'sistema', dati: { ...DATI_NO_DOPO_INVIO },
  })
  if (!scritto) throw new Error('scrittura dell’evento: non riuscita')
  return { esito: 'no-registrato', campi }
}
