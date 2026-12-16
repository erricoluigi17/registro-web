import type { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { leggiGiornate } from '@/lib/timbrature/dati'
import {
  contestoSede,
  dataNonModificabile,
  conflittoConcorrente,
  dataTroppoIndietro,
  intervalloNonValido,
  entrataGiaRegistrata,
  oraConcordataFuoriTurno,
  rifiuta,
  gate,
  guasto,
  guastoDb,
  logRiga,
  nonTrovato,
  variazioneGiaPresente,
  rispostaOk,
  verificaPersona,
} from '@/lib/timbrature/route-sede'
import { dataZ, oraZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `POST /api/admin/timbrature/variazioni` — un'entrata concordata (un giorno solo, da oggi in poi, dopo l'inizio del
 * turno, e solo se la persona non è già entrata) o un'assenza (da oggi indietro o avanti, senza motivo né testo libero). `DELETE ?id=` non toglie la riga:
 * scrive `annullata_il` e chi l'ha annullata, perché il registro non perde niente.
 */
const corpo = z
  .object({
    scuola_id: sedeZ,
    utente_id: uuidZ,
    tipo: z.enum(['entrata_concordata', 'assenza']),
    dal: dataZ,
    al: dataZ,
    ora: oraZ.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.al < v.dal) ctx.addIssue({ code: 'custom', path: ['al'], message: 'La fine precede l’inizio' })
    if (v.tipo === 'entrata_concordata') {
      if (!v.ora) ctx.addIssue({ code: 'custom', path: ['ora'], message: 'Manca l’ora concordata' })
      if (v.dal !== v.al) ctx.addIssue({ code: 'custom', path: ['al'], message: 'Un giorno solo' })
    } else if (v.ora) {
      ctx.addIssue({ code: 'custom', path: ['ora'], message: 'L’assenza non ha un’ora' })
    }
  })
const patchSchema = z.object({ scuola_id: sedeZ, id: uuidZ, al: dataZ })
const queryElimina = z.object({ id: uuidZ, scuola_id: sedeZ })

const OP_POST = 'admin/timbrature/variazioni:POST'
const OP_DELETE = 'admin/timbrature/variazioni:DELETE'
const OP_PATCH = 'admin/timbrature/variazioni:PATCH'
/** Come le timbrature a mano: il registro non si riscrive oltre due mesi indietro. */
const GIORNI_INDIETRO = 60

export const POST = withRoute('admin/timbrature/variazioni:POST', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, corpo)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_POST)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso, user } = c.ctx
  const v = b.data

  const rifiuto = await verificaPersona(c.ctx, OP_POST, v.utente_id, v.dal)
  if (rifiuto) return rifiuto

  if (v.dal < sommaGiorni(dataCivile(adesso), -GIORNI_INDIETRO)) {
    return rifiuta(OP_POST, 'troppo-indietro', scuolaId, dataTroppoIndietro(), { utente_id: v.utente_id })
  }

  if (v.tipo === 'entrata_concordata') {
    // Solo da oggi in poi: concordare «a posteriori» un ritardo già avvenuto cambierebbe il passato.
    const oggi = dataCivile(adesso)
    if (v.dal < oggi) return rifiuta(OP_POST, 'data-passata', scuolaId, dataNonModificabile(), { utente_id: v.utente_id })
    // L'ora concordata sta dentro il turno di quel giorno: dopo l'inizio e prima della fine.
    const giornate = await leggiGiornate(db, { regole, dal: v.dal, al: v.dal, utenteIds: [v.utente_id], adesso })
    if (!giornate.ok) return guasto(OP_POST, giornate)
    const giornata = giornate.data.find((x) => x.giorno === v.dal)
    const turno = giornata?.turno ?? null
    if (!turno || (v.ora as string) <= turno.inizio || (v.ora as string) >= turno.fine) {
      return rifiuta(OP_POST, 'ora-fuori-turno', scuolaId, oraConcordataFuoriTurno(), { utente_id: v.utente_id })
    }
    // Chi è già entrata oggi non ha un'entrata da concordare: il ritardo si decide con «Comunicato».
    if (v.dal === oggi && giornata?.entrata) {
      return rifiuta(OP_POST, 'entrata-gia-registrata', scuolaId, entrataGiaRegistrata(), { utente_id: v.utente_id })
    }
  }

  // Per ogni giorno una variazione sola: niente seconda entrata concordata, niente entrata concordata insieme a un'assenza, niente due assenze sovrapposte.
  const esistenti = await db
    .from('variazioni_personale')
    .select('id, tipo')
    .eq('utente_id', v.utente_id)
    .is('annullata_il', null)
    .lte('dal', v.al)
    .gte('al', v.dal)
  if (esistenti.error) return guastoDb(OP_POST, esistenti.error, scuolaId)
  // Qualunque variazione che si sovrappone (anche due assenze) è un conflitto: per ogni giorno ce n'è una sola.
  const conflitto = ((esistenti.data ?? []) as unknown[]).length > 0
  if (conflitto) {
    return rifiuta(OP_POST, 'variazione-presente', scuolaId, variazioneGiaPresente(), { utente_id: v.utente_id })
  }

  const { data, error } = await db
    .from('variazioni_personale')
    .insert({
      utente_id: v.utente_id,
      scuola_id: scuolaId,
      tipo: v.tipo,
      dal: v.dal,
      al: v.al,
      ora: v.tipo === 'entrata_concordata' ? v.ora : null,
      registrata_da: user.id,
    })
    .select('id')
    .single()
  if (error) {
    // L'indice unico delle entrate concordate: due richieste insieme, la seconda trova la prima.
    if ((error as { code?: string }).code === '23505') {
      return rifiuta(OP_POST, 'variazione-presente', scuolaId, variazioneGiaPresente(), { utente_id: v.utente_id })
    }
    return guastoDb(OP_POST, error, scuolaId)
  }
  logRiga(OP_POST, v.tipo === 'assenza' ? 'assenza-registrata' : 'entrata-concordata-registrata', scuolaId, 1)
  return rispostaOk({ success: true, id: (data as { id: string } | null)?.id ?? null }, 201)
})

export const DELETE = withRoute('admin/timbrature/variazioni:DELETE', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryElimina)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_DELETE)
  if ('response' in c) return c.response
  const { db, scuolaId, adesso, user } = c.ctx

  // Come l'inserimento: una variazione che comincia più di 60 giorni fa non si annulla.
  const letta = await db
    .from('variazioni_personale')
    .select('id, dal, annullata_il')
    .eq('id', q.data.id)
    .eq('scuola_id', scuolaId)
  if (letta.error) return guastoDb(OP_DELETE, letta.error, scuolaId)
  const esistente = ((letta.data ?? []) as Array<{ id: string; dal: string; annullata_il: string | null }>)[0]
  if (!esistente) return rifiuta(OP_DELETE, 'non-trovata', scuolaId, nonTrovato(), { id: q.data.id })
  // Già annullata da un'altra richiesta: 409, perché la pagina rilegge l'elenco solo su quello (con un 404 l'assenza
  // vecchia resterebbe a schermo e ogni nuovo «Annulla» fallirebbe). Il 404 è per un id che non c'è o non è di questa sede.
  if (esistente.annullata_il) return rifiuta(OP_DELETE, 'conflitto-concorrente', scuolaId, conflittoConcorrente(), { id: esistente.id })
  if (esistente.dal < sommaGiorni(dataCivile(adesso), -GIORNI_INDIETRO)) {
    return rifiuta(OP_DELETE, 'troppo-indietro', scuolaId, dataTroppoIndietro(), { id: esistente.id })
  }

  const { data, error } = await db
    .from('variazioni_personale')
    .update({ annullata_il: adesso.toISOString(), annullata_da: user.id })
    .eq('id', q.data.id)
    .eq('scuola_id', scuolaId)
    .is('annullata_il', null)
    .select('id')
  if (error) return guastoDb(OP_DELETE, error, scuolaId)
  // La riga era attiva alla lettura e non lo è più all'aggiornamento: un'altra richiesta l'ha annullata nel mezzo. È una
  // gara, non un id sbagliato: 409, così la pagina rilegge l'elenco.
  if (((data ?? []) as unknown[]).length === 0) {
    return rifiuta(OP_DELETE, 'conflitto-concorrente', scuolaId, conflittoConcorrente(), { id: esistente.id })
  }
  logRiga(OP_DELETE, 'variazione-annullata', scuolaId, 1)
  return rispostaOk({ success: true })
})

/**
 * `PATCH { scuola_id, id, al }` — accorcia un'assenza ancora attiva: `al` è il nuovo ultimo giorno di assenza (da ieri in
 * poi, non prima di `dal`, prima dell'`al` attuale). I giorni passati non cambiano, quindi nessun limite di 60 giorni su `dal`:
 * un'assenza lunga (maternità) si può chiudere. La riga vecchia resta leggibile: la funzione `assenza_accorcia` la annulla
 * e ne scrive una nuova (stesso `dal`, nuovo `al`, firmata) in UNA transazione. Annullata nel frattempo da un'altra
 * richiesta → 409 `CONFLITTO_CONCORRENTE`. Risposta 200 `{ variazione: { id, tipo, dal, al, ora } }`.
 */
export const PATCH = withRoute('admin/timbrature/variazioni:PATCH', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const b = await parseBody(request, patchSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_PATCH)
  if ('response' in c) return c.response
  const { db, scuolaId, adesso, user } = c.ctx

  const letta = await db
    .from('variazioni_personale')
    .select('id, utente_id, dal, al, annullata_il')
    .eq('id', b.data.id)
    .eq('scuola_id', scuolaId)
    .eq('tipo', 'assenza')
  if (letta.error) return guastoDb(OP_PATCH, letta.error, scuolaId)
  const vecchia = ((letta.data ?? []) as Array<{ id: string; utente_id: string; dal: string; al: string; annullata_il: string | null }>)[0]
  if (!vecchia) return rifiuta(OP_PATCH, 'non-trovata', scuolaId, nonTrovato(), { id: b.data.id })
  // Già annullata: 409 come l'annullo concorrente (vedi DELETE), così la pagina rilegge l'elenco.
  if (vecchia.annullata_il) {
    return rifiuta(OP_PATCH, 'conflitto-concorrente', scuolaId, conflittoConcorrente(), { id: vecchia.id, utente_id: vecchia.utente_id })
  }

  const ieri = sommaGiorni(dataCivile(adesso), -1)
  if (b.data.al < vecchia.dal) {
    return rifiuta(OP_PATCH, 'intervallo', scuolaId, intervalloNonValido(), { id: vecchia.id, utente_id: vecchia.utente_id })
  }
  // Solo accorciare, e non oltre ieri: i giorni già passati restano com'erano.
  if (b.data.al < ieri || b.data.al >= vecchia.al) {
    return rifiuta(OP_PATCH, 'data-passata', scuolaId, dataNonModificabile(), { id: vecchia.id, utente_id: vecchia.utente_id })
  }

  // Un'unica chiamata alla funzione del database: annulla la vecchia e scrive la nuova nella stessa transazione, con la
  // vecchia bloccata (`FOR UPDATE`). Niente a metà, niente righe riusate.
  const r = await db.rpc('assenza_accorcia', { p_scuola: scuolaId, p_id: vecchia.id, p_al: b.data.al, p_da: user.id })
  if (r.error) {
    const messaggio = typeof r.error.message === 'string' ? r.error.message : ''
    const esito = (motivo: string, risposta: NextResponse) =>
      rifiuta(OP_PATCH, motivo, scuolaId, risposta, { id: vecchia.id, utente_id: vecchia.utente_id })
    // Annullata da un'altra richiesta fra la nostra lettura e il blocco: due chiusure insieme, o una chiusura e un annullo.
    if (messaggio.includes('VARIAZIONE_GIA_ANNULLATA')) return esito('conflitto-concorrente', conflittoConcorrente())
    if (messaggio.includes('VARIAZIONE_NON_TROVATA')) return esito('non-trovata', nonTrovato())
    if (messaggio.includes('INTERVALLO_NON_VALIDO')) return esito('intervallo', intervalloNonValido())
    if (messaggio.includes('DATA_NON_MODIFICABILE')) return esito('data-passata', dataNonModificabile())
    return guastoDb(OP_PATCH, r.error, scuolaId)
  }
  const nuova = ((r.data ?? []) as Array<{ id: string; tipo: string; dal: string; al: string }>)[0]
  if (!nuova) {
    return guastoDb(OP_PATCH, new Error('assenza_accorcia non ha restituito la riga'), scuolaId)
  }
  logRiga(OP_PATCH, 'assenza-accorciata', scuolaId, 1, {
    id: nuova.id,
    utente_id: vecchia.utente_id,
    dal: String(nuova.dal),
    al: String(nuova.al),
  })
  return rispostaOk({ variazione: { id: nuova.id, tipo: 'assenza', dal: String(nuova.dal), al: String(nuova.al), ora: null } })
})
