// =============================================================================
// IL GIRO DELLE PROGRAMMATE — fa uscire i contenuti, avvisa chi li ha caricati se restano fermi,
// annuncia le uscite alle famiglie. (Galleria — pubblicazione programmata, 2026-12.)
//
// ─── TRE PASSI, IN QUESTO ORDINE ───────────────────────────────────────────────
//  1. RILASCIO: la funzione SQL `galleria_programmate_rilascia` è la PORTA D'USCITA. Ricontrolla la
//     liberatoria e, in una transazione, o fa uscire la riga (`programmata_per` NULL, `pubblicata_il` =
//     adesso) o la ferma (`trattenuta_il`, motivo `liberatoria`). Qui la si chiama e se ne leggono le righe.
//  2. AVVISO AGLI AUTORI: chi ha caricato un contenuto rimasto fermo lo deve sapere (uno solo per autore e sede,
//     col conteggio: mai un nome, mai una didascalia).
//  3. ANNUNCIO ALLE FAMIGLIE: per ogni contenuto uscito e non ancora annunciato (`annuncio_il` NULL).
//
// ─── L'ANNUNCIO LEGGE ESATTAMENTE LE RIGHE CHE IL GIRO SQL VEDE ────────────────
// Il giro SQL (`galleria_programmate_tick`) chiama il server se esiste una riga con `pubblicata_il` valorizzata,
// `annuncio_il` NULL, uscita nelle ultime 24 ore e non nel cestino. `annunciaUscite` legge ESATTAMENTE quelle
// (`soloVive` aggiunge `programmata_per IS NULL`, già implicato dal vincolo `galleria_media_v2_uscita_coerente_chk`).
// Se ne leggesse meno, il giro chiamerebbe il server ogni minuto per 24 ore senza che nessuno timbri.
//
// ─── IL TIMBRO `annuncio_il` ───────────────────────────────────────────────────
// Si mette quando `notificaGenitoriGalleria` risponde un numero, ZERO COMPRESO: nessuna famiglia da avvisare è un
// esito buono. Solo `null` (la preparazione dell'avviso è fallita) è un guasto: niente timbro, e si ritenta al giro dopo.
//
// ─── A CHI VA L'AVVISO: SOLO AI BAMBINI ANCORA NELLA SEDE ──────────────────────
// I `tag_students` della riga sono quelli del giorno del caricamento; fino all'uscita possono passare 60 giorni e un
// bambino taggato può aver lasciato la sede. Come per i video «Subito» (`pubblicazione-video-automatica.ts`), l'avviso
// va ai bambini EFFETTIVI: si riusa `leggiPerimetro`, la stessa funzione, non una regola scritta di nuovo qui. La riga in
// tabella NON si riscrive: cambia solo a chi va l'avviso. Se non resta nessun bambino e non ci sono classi, nessun avviso
// (e il timbro si mette lo stesso); se il perimetro non si legge, niente avviso e niente timbro: si ritenta al giro dopo.
//
// ─── IL GIORNO DELL'ANNUNCIO È QUELLO DELL'USCITA ──────────────────────────────
// Il giorno è il giorno di Roma di `pubblicata_il` della riga (non quello in cui si annuncia): un contenuto caricato tre
// giorni fa e uscito oggi è «di oggi», ed è il giorno che raccoglie la raffica di avvisi di una famiglia. Si passa come
// `politica` (`giornoCompetenza` = `giornoOperazioneRoma` = giorno dell'uscita, `sopprimiGenitori` falso): la funzione SQL
// `notifiche_galleria_accoda` ricontrolla per famiglia, giorno e contenuto, quindi se l'accodamento riesce ma il timbro
// `annuncio_il` no, il ritentativo del minuto dopo (anche se cade dopo mezzanotte) SI UNISCE all'avviso già accodato e non
// ne crea un secondo. Non è una rettifica storica: `sopprimiGenitori` resta falso e l'avviso alle famiglie parte.
//
// ─── LOG ───────────────────────────────────────────────────────────────────────
// Solo conteggi e uuid. Le chiavi che contengono `media` e la chiave `job` escono redatte: l'id va sotto `entita_id`,
// il nome del giro sotto `operazione`.
// =============================================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { logErrore, logEvento } from '@/lib/logging/logger'
import { notificaEvento } from '@/lib/notifiche/triggers'

import { soloVive } from '@/lib/gallery/cestino'
import { notificaGenitoriGalleria } from '@/lib/gallery/notifica-genitori'
import { leggiPerimetro } from '@/lib/gallery/pubblicazione-video-automatica'
import { oggiRoma } from '@/lib/storici/retroattivita'

export const OPERAZIONE_GIRO_PROGRAMMATE = 'galleria-programmate'
/** Quanto attende la push delle famiglie all'uscita: i contenuti programmati per la stessa ora collassano in un avviso. */
export const MINUTI_BUFFER_USCITA_PROGRAMMATA = 2
/** Quante righe il giro lascia uscire per volta (il resto esce al giro dopo, un minuto più tardi). */
export const LIMITE_RILASCIO_PER_GIRO = 200
/** Le uscite più vecchie non si annunciano più: è la finestra che vede anche il giro SQL. */
const ORE_FINESTRA_ANNUNCIO = 24
/** Quante uscite da annunciare si leggono per giro. */
export const LIMITE_ANNUNCI_PER_GIRO = 500
/**
 * Il giro dura al massimo 60 secondi (`maxDuration`): dopo questo tempo, CONTATO DALL'INIZIO DEL GIRO (rilascio e avvisi agli
 * autori compresi), si smette di annunciare e il resto va al giro dopo.
 */
export const TETTO_ANNUNCI_MS = 45_000

export const TITOLO_AVVISO_AUTORI_FERMI = 'Contenuti programmati fermi'
export const LINK_AVVISO_AUTORI_FERMI = '/teacher/gallery'

export interface RigaRilascio {
  media_id: string
  sede_id: string
  autore_id: string
  esito: 'uscita' | 'trattenuta'
}

type ErroreDb = { code?: string; message: string }

/** Chiama la porta d'uscita. Mai un'eccezione: un errore del database torna come `{ errore }`. */
export async function rilasciaProgrammate(
  supabase: SupabaseClient,
  args: { mediaId: string | null; subito: boolean; limite: number },
): Promise<{ righe: RigaRilascio[] } | { errore: ErroreDb }> {
  try {
    const { data, error } = await supabase.rpc('galleria_programmate_rilascia', {
      p_media_id: args.mediaId,
      p_subito: args.subito,
      p_limite: args.limite,
    })
    if (error) return { errore: { code: error.code, message: error.message } }
    return { righe: Array.isArray(data) ? (data as RigaRilascio[]) : [] }
  } catch (e) {
    return { errore: { message: e instanceof Error ? e.message : 'rilascio-non-riuscito' } }
  }
}

interface RigaDaAnnunciare {
  id: string
  scuola_id: string
  uploaded_by: string
  tag_students: string[] | null
  target_classes: string[] | null
  pubblicata_il: string | null
}

/**
 * Annuncia alle famiglie i contenuti usciti e non ancora annunciati (vedi la testata del file).
 * @returns quanti sono stati timbrati (zero destinatari compreso) e quanti no (da ritentare al giro dopo).
 */
export async function annunciaUscite(
  supabase: SupabaseClient,
  operazione: string,
  opzioni: {
    /** Istante (ms) oltre il quale non si annuncia più. Il giro lo calcola dal proprio inizio; senza, il conto parte da qui. */
    scadenza?: number
  } = {},
): Promise<{ annunciati: number; falliti: number }> {
  const t0 = Date.now()
  const scadenza = opzioni.scadenza ?? t0 + TETTO_ANNUNCI_MS
  const soglia = new Date(t0 - ORE_FINESTRA_ANNUNCIO * 3_600_000).toISOString()
  // LETTURA DICHIARATA: `soloVive` = non nel cestino E già uscita (le righe che il giro SQL conta come «da annunciare»).
  const { data, error } = await soloVive(
    supabase
      .from('galleria_media_v2')
      .select('id, scuola_id, uploaded_by, tag_students, target_classes, pubblicata_il'),
  )
    .not('pubblicata_il', 'is', null)
    .is('annuncio_il', null)
    .gte('pubblicata_il', soglia)
    .order('pubblicata_il', { ascending: true })
    .limit(LIMITE_ANNUNCI_PER_GIRO)
  if (error) {
    logEvento('galleria', 'error', { operazione, esito: 'annuncio-lettura-fallita' }, error)
    return { annunciati: 0, falliti: 1 }
  }

  let annunciati = 0
  let falliti = 0
  let tentate = 0
  for (const riga of (data ?? []) as RigaDaAnnunciare[]) {
    // Ogni giro tenta SEMPRE almeno un annuncio: la scadenza taglia solo dal secondo in poi. Se rilascio e avvisi agli autori
    // consumassero il tetto a ogni giro, senza questa garanzia gli annunci non partirebbero mai (e dopo 24 ore si perderebbero).
    if (tentate > 0 && Date.now() > scadenza) break
    tentate++

    // I bambini taggati che sono ancora nella sede (minuscoli e senza doppioni, come per i video).
    const taggati = [...new Set((riga.tag_students ?? []).map((id) => id.toLowerCase()))]
    let tagEffettivi = taggati
    if (taggati.length > 0) {
      const perimetro = await leggiPerimetro({ supabase, operazione }, riga.scuola_id, taggati)
      if (!perimetro.ok) {
        logEvento('galleria', 'error', { operazione, esito: 'annuncio-perimetro-fallito', entita_id: riga.id, codice: perimetro.codice }, perimetro.errore)
        falliti++
        continue
      }
      tagEffettivi = perimetro.valore.effettivi
    }
    const nUsciti = taggati.length - tagEffettivi.length
    const classi = Array.isArray(riga.target_classes) ? riga.target_classes.filter(Boolean) : []
    // Il giorno dell'uscita (Roma). `pubblicata_il` qui c'è sempre (il filtro della lettura la vuole valorizzata): il ripiego su
    // «adesso» copre solo una riga che arrivasse senza.
    const giornoUscita = oggiRoma(riga.pubblicata_il ? new Date(riga.pubblicata_il) : new Date())

    // Tutti i taggati hanno lasciato la sede e non ci sono classi: nessuno da avvisare (e NON si ricade sull'avviso a tutta
    // la sede, che è ciò che `notificaGenitoriGalleria` farebbe con zero bambini e zero classi). Esito buono: si timbra.
    const nessunoDaAvvisare = taggati.length > 0 && tagEffettivi.length === 0 && classi.length === 0
    const destinatari = nessunoDaAvvisare
      ? 0
      : await notificaGenitoriGalleria(supabase, {
          scuolaId: riga.scuola_id,
          uploadedBy: riga.uploaded_by,
          mediaId: riga.id,
          tagAlunni: tagEffettivi,
          classi: riga.target_classes,
          operazione,
          bufferMin: MINUTI_BUFFER_USCITA_PROGRAMMATA,
          politica: { giornoCompetenza: giornoUscita, giornoOperazioneRoma: giornoUscita, sopprimiGenitori: false },
        })
    // `null` = preparazione dell'avviso fallita (la riga `error` l'ha già scritta la funzione): niente timbro, si ritenta.
    // Un numero, ZERO compreso, è un esito buono: nessuna famiglia da avvisare.
    if (destinatari === null) {
      falliti++
      continue
    }
    // SCRITTURA DICHIARATA: il timbro tocca solo una riga viva e ancora senza timbro (`annuncio_il IS NULL` nel filtro:
    // due giri sovrapposti non si pestano i piedi).
    const { error: errTimbro } = await soloVive(
      supabase
        .from('galleria_media_v2')
        .update({ annuncio_il: new Date().toISOString() })
        .eq('id', riga.id),
    ).is('annuncio_il', null)
    if (errTimbro) {
      logEvento('galleria', 'error', { operazione, esito: 'annuncio-timbro-fallito', entita_id: riga.id }, errTimbro)
      falliti++
      continue
    }
    logEvento('galleria', 'info', { operazione, esito: 'annuncio-uscita-timbrato', entita_id: riga.id, destinatari, n_usciti: nUsciti })
    annunciati++
  }
  return { annunciati, falliti }
}

/** «Un contenuto programmato non è uscito…» / «{n} contenuti programmati non sono usciti…»: solo un numero, mai un nome. */
export function corpoAvvisoAutoriFermi(n: number): string {
  return n === 1
    ? 'Un contenuto programmato non è uscito perché manca una liberatoria. Lo trovi in Galleria, nella sezione Programmate.'
    : `${n} contenuti programmati non sono usciti perché manca una liberatoria. Li trovi in Galleria, nella sezione Programmate.`
}

/** Un avviso per autore e per sede, col conteggio dei contenuti rimasti fermi. Non lancia mai. */
export async function avvisaAutoriFerme(
  supabase: SupabaseClient,
  righe: RigaRilascio[],
  operazione: string,
): Promise<void> {
  const perAutore = new Map<string, { sede: string; autore: string; n: number }>()
  for (const r of righe) {
    if (r.esito !== 'trattenuta') continue
    const chiave = `${r.sede_id}|${r.autore_id}`
    const corrente = perAutore.get(chiave)
    if (corrente) corrente.n++
    else perAutore.set(chiave, { sede: r.sede_id, autore: r.autore_id, n: 1 })
  }
  for (const { sede, autore, n } of perAutore.values()) {
    try {
      await notificaEvento(supabase, {
        tipo: 'galleria_programmata_trattenuta',
        scuolaId: sede,
        utenteIds: [autore],
        titolo: TITOLO_AVVISO_AUTORI_FERMI,
        corpo: corpoAvvisoAutoriFermi(n),
        link: LINK_AVVISO_AUTORI_FERMI,
        entitaTipo: 'galleria',
        entitaId: autore,
        bufferMin: 0,
      })
      // Qui si sa solo che l'avviso è stato CHIESTO: l'esito vero (accodato, tipo spento per la sede, zero destinatari,
      // inserimento fallito) lo scrive `notificaEvento` nei suoi log, perché non lancia e non restituisce niente.
      logEvento('galleria', 'info', { operazione, esito: 'avviso-autore-fermo-richiesto', sede_id: sede, n })
    } catch (e) {
      // Cintura: `notificaEvento` ha il suo try/catch e di norma non arriva qui; copre un guasto di trasporto o un'eccezione imprevista.
      logEvento('galleria', 'error', { operazione, esito: 'avviso-autore-fermo-non-accodato', sede_id: sede, n }, e)
    }
  }
}

export type EsitoGiroProgrammate =
  | { ok: true; usciti: number; trattenuti: number; annunciati: number; annunciFalliti: number }
  | { ok: false }

/** Il giro intero: rilascio, avviso agli autori, annuncio. `{ ok: false }` solo se il rilascio non è riuscito. */
export async function eseguiGiroProgrammate(supabase: SupabaseClient): Promise<EsitoGiroProgrammate> {
  const operazione = OPERAZIONE_GIRO_PROGRAMMATE
  // Il tetto dell'annuncio parte da QUI: il tempo del rilascio e degli avvisi agli autori (che NON si tagliano: non hanno un
  // ritentativo) conta, altrimenti il caso peggiore supera i 60 secondi della funzione.
  const scadenzaAnnuncio = Date.now() + TETTO_ANNUNCI_MS
  const rilascio = await rilasciaProgrammate(supabase, { mediaId: null, subito: false, limite: LIMITE_RILASCIO_PER_GIRO })
  if ('errore' in rilascio) {
    logErrore({ operazione, evento: 'galleria' }, Object.assign(new Error(rilascio.errore.message), { code: rilascio.errore.code }))
    return { ok: false }
  }
  const usciti = rilascio.righe.filter((r) => r.esito === 'uscita').length
  const trattenuti = rilascio.righe.filter((r) => r.esito === 'trattenuta').length

  await avvisaAutoriFerme(supabase, rilascio.righe, operazione)
  // L'annuncio gira anche quando questo giro non ha fatto uscire niente: ritenta chi era fallito al giro prima.
  const { annunciati, falliti } = await annunciaUscite(supabase, operazione, { scadenza: scadenzaAnnuncio })

  return { ok: true, usciti, trattenuti, annunciati, annunciFalliti: falliti }
}
