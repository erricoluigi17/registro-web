import { NextResponse } from 'next/server'
import { z } from 'zod'

import { createAdminClient } from '@/lib/supabase/server-client'
import { requireDocente } from '@/lib/auth/require-staff'
import { scuoleDiUtente } from '@/lib/auth/scope'
import { logScrittura } from '@/lib/audit/scrittura'
import { rispostaGuastoGiaRegistrato } from '@/lib/db/guasto'
import { ancheNelCestino, colonnaCestinoAssente, soloProgrammate } from '@/lib/gallery/cestino'
import { istanteProgrammato } from '@/lib/gallery/orario-programmato'
import { annunciaUscite, rilasciaProgrammate } from '@/lib/gallery/programmate'
import { titoloAGestireMedia, type MediaPerTitolo } from '@/lib/gallery/titolo-su-media'
import { segnalaErroreLoggato } from '@/lib/logging/context'
import { logErrore, logEvento } from '@/lib/logging/logger'
import { withRoute } from '@/lib/logging/with-route'
import { zDataOraLocale, zUuid } from '@/lib/validation/common'
import { parseBody } from '@/lib/validation/http'

/* ════════════════════════════════════════════════════════════════════════════
 * PATCH /api/gallery/programmate — le AZIONI sui contenuti programmati
 *
 *   · `cambia_orario`   — sposta l'uscita a un orario FUTURO (per uscire prima c'è «Pubblica subito») e SBLOCCA la riga se
 *                         era ferma: la liberatoria si ricontrolla al nuovo orario, quando il giro la farà uscire;
 *   · `pubblica_subito` — la fa uscire ora, dalla stessa porta del giro (`rilasciaProgrammate`), che ricontrolla la
 *                         liberatoria da sola anche su una riga già ferma, e poi annuncia alle famiglie.
 *
 * ─── CHI PUÒ ─────────────────────────────────────────────────────────────────
 * Le stesse persone che possono ELIMINARE quel media: la regola è `titoloAGestireMedia`, la stessa del DELETE, non una
 * copia. Il gate è `requireDocente`: un genitore si ferma lì (403).
 *
 * ─── L'ESITO È PER ID ────────────────────────────────────────────────────────
 * Un id senza titolo o inesistente non fa fallire gli altri: la risposta 200 porta un esito per ogni id. I titoli si
 * verificano TUTTI prima di scrivere qualunque cosa, così un guasto di lettura di supporto (500) non lascia a metà una
 * richiesta di cento id. Per l'id non autorizzato non si scrive niente, né l'UPDATE né il rilascio.
 *
 * ─── UN DATABASE SENZA LE COLONNE/FUNZIONI NUOVE ─────────────────────────────
 * 503 `CARICAMENTO_NON_DISPONIBILE` e nessun'altra scrittura: mai un'uscita immediata al posto di una programmata.
 * ════════════════════════════════════════════════════════════════════════════ */

// Il nome per i log. Lo stesso letterale sta nel `withRoute` qui sotto: il lock di copertura dei log lo legge come letterale.
const OPERAZIONE = 'gallery/programmate:PATCH'

/** I due codici con cui PostgREST dice «la funzione non c'è» (`PGRST202`) o «il tipo/la funzione non esiste» (`42883`). */
const FUNZIONE_ASSENTE = new Set(['PGRST202', '42883'])

const bodySchema = z
  .object({
    ids: z.array(zUuid).min(1).max(100),
    azione: z.enum(['cambia_orario', 'pubblica_subito']),
    programmata_per: zDataOraLocale.optional(),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.ids).size !== v.ids.length) {
      ctx.addIssue({ code: 'custom', path: ['ids'], message: 'Gli id devono essere distinti' })
    }
    if (v.azione === 'cambia_orario' && v.programmata_per === undefined) {
      ctx.addIssue({ code: 'custom', path: ['programmata_per'], message: 'Serve il nuovo orario' })
    }
    if (v.azione === 'pubblica_subito' && v.programmata_per !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['programmata_per'], message: 'Pubblica subito non ha un orario' })
    }
  })

type EsitoId =
  | 'riprogrammata'
  | 'pubblicata'
  | 'ferma-liberatoria'
  | 'non-programmata'
  | 'non-trovata'
  | 'non-autorizzata'
  | 'anno-chiuso'

/** I due codici con cui il controllo dell'anno scolastico rifiuta: l'anno del contenuto è chiuso o si sta chiudendo. */
const CODICI_ANNO_CHIUSO = new Set(['SEZIONE_SOLA_LETTURA', 'SEZIONE_IN_CHIUSURA'])

/** Il `codice` del corpo di un rifiuto già pronto (la risposta resta intatta: si legge una copia). `null` se non si legge. */
async function codiceDelRifiuto(response: Response): Promise<string | null> {
  try {
    const corpo = (await response.clone().json()) as { codice?: unknown }
    return typeof corpo?.codice === 'string' ? corpo.codice : null
  } catch (e) {
    logEvento('galleria', 'info', { operazione: OPERAZIONE, esito: 'rifiuto-senza-codice-leggibile' }, e)
    return null
  }
}

/** Le colonne che la regola del titolo legge, più quelle che il log e l'audit usano. Mai la didascalia. */
const COLONNE = 'id, scuola_id, anno_id, uploaded_by, target_classes, tag_students, programmata_per, eliminato_il'

/** Le stesse senza `anno_id`, per un database senza lo schema dell'anno (quello della CI): vedi la lettura delle righe. */
const COLONNE_SENZA_ANNO = COLONNE.replace('anno_id, ', '')

interface RigaMedia extends MediaPerTitolo {
  id: string
  programmata_per: string | null
  eliminato_il?: string | null
}

/** L'impianto non ha le colonne o la funzione nuove: si risponde 503 e non si fa altro. */
function caricamentoNonDisponibile(motivo: string): NextResponse {
  logEvento('galleria', 'error', { operazione: OPERAZIONE, esito: 'programmate-non-disponibili', motivo })
  segnalaErroreLoggato()
  return NextResponse.json(
    { error: 'Le pubblicazioni programmate non sono disponibili su questo impianto', codice: 'CARICAMENTO_NON_DISPONIBILE' },
    { status: 503 },
  )
}

export const PATCH = withRoute('gallery/programmate:PATCH', async (request: Request) => {
  try {
    // 1. CHI SEI, prima di leggere il corpo (`corpo-letto-dopo-il-gate`).
    const auth = await requireDocente(request)
    if (auth.response) return auth.response

    const b = await parseBody(request, bodySchema)
    if ('response' in b) return b.response
    const { ids, azione } = b.data

    // 2. L'ORARIO, per tutta la richiesta: un orario sbagliato non lascia scrivere nemmeno gli id buoni.
    let nuovoIstante: string | null = null
    if (azione === 'cambia_orario') {
      const orario = istanteProgrammato(b.data.programmata_per as string, { ammettiPassato: false })
      if (!orario.ok) {
        logEvento('galleria', 'warn', {
          operazione: OPERAZIONE,
          esito: 'orario-rifiutato',
          motivo: orario.motivo,
          error_code: 'PROGRAMMAZIONE_ORARIO_NON_VALIDO',
        })
        return NextResponse.json(
          { error: 'Orario di pubblicazione non valido', codice: 'PROGRAMMAZIONE_ORARIO_NON_VALIDO' },
          { status: 400 },
        )
      }
      nuovoIstante = orario.istante
    }

    const supabase = await createAdminClient()

    // 3. LE RIGHE, ristrette alle sedi di chi opera e cestino compreso. Un id di un altro plesso risponde `non-trovata`, come uno che
    // non esiste: dire «non autorizzata» confermerebbe che quel media c'è (un oracolo fra sedi). Dentro la sede, il titolo si
    // verifica su qualunque riga esista (anche nel cestino) PRIMA di dire «non è programmata»: chi non ha titolo non deve poter
    // distinguere «nel cestino» da «già uscita» da «non programmata».
    const plessi = await scuoleDiUtente(supabase, auth.user)
    // Le righe restano `unknown` fino alla conversione più sotto: le due letture hanno colonne diverse.
    let lette: { data: unknown; error: { code?: string; message: string } | null } = await ancheNelCestino(
      supabase.from('galleria_media_v2').select(COLONNE).in('id', ids).in('scuola_id', plessi),
      'il titolo si verifica su qualunque riga esista nella sede di chi opera, anche nel cestino: chi non ha titolo non deve poter distinguere «nel cestino» da «già uscita» da «non programmata»',
    )
    // DATABASE SENZA LO SCHEMA DELL'ANNO (la CI): si rilegge senza `anno_id`. Senza la chiave nella riga il controllo dell'anno
    // chiuso non ha niente da difendere, come per «Elimina», che legge `select('*')`. Se manca altro, fallisce anche questa.
    if (colonnaCestinoAssente(lette.error)) {
      lette = await ancheNelCestino(
        supabase.from('galleria_media_v2').select(COLONNE_SENZA_ANNO).in('id', ids).in('scuola_id', plessi),
        'stessa lettura di sopra senza la colonna dell’anno, per un database che non l’ha',
      )
      if (!lette.error) logEvento('galleria', 'warn', { operazione: OPERAZIONE, esito: 'degrado-anno-id-assente' })
    }
    if (colonnaCestinoAssente(lette.error)) return caricamentoNonDisponibile('lettura-colonne-assenti')
    if (lette.error) {
      logErrore({ operazione: OPERAZIONE, stato: 500, evento: 'db:galleria_media_v2' }, lette.error)
      return rispostaGuastoGiaRegistrato('lettura')
    }
    const perId = new Map(((lette.data ?? []) as RigaMedia[]).map((r) => [r.id, r]))

    // 4. IL TITOLO di ogni id, TUTTI prima di scrivere: la stessa regola del DELETE.
    const esiti = new Map<string, EsitoId>()
    const daFare: RigaMedia[] = []
    for (const id of ids) {
      const media = perId.get(id)
      if (!media) {
        esiti.set(id, 'non-trovata')
        continue
      }
      const titolo = await titoloAGestireMedia(supabase, { utente: auth.user, media, operazione: OPERAZIONE })
      if (!titolo.ok) {
        // 403 = non ne ha titolo (per questo id soltanto); un 500 è un guasto di lettura di supporto e ferma la richiesta
        // PRIMA di qualunque scrittura.
        if (titolo.response.status !== 403) return titolo.response
        // L'anno scolastico del contenuto è chiuso (o in chiusura): non è un problema di titolo, e alla maestra non va detto «non
        // sono tuoi». Si distingue dal codice del rifiuto; il warn lo porta, così chi legge il log vede il motivo vero.
        const codiceRifiuto = await codiceDelRifiuto(titolo.response)
        if (codiceRifiuto && CODICI_ANNO_CHIUSO.has(codiceRifiuto)) {
          // L'ordine dei controlli per id: sede (già sopra: `non-trovata`), permesso, contenuto ancora programmato, e SOLO alla fine
          // l'anno. Il testo dell'anno chiuso promette «usciranno da soli»: è vero soltanto per chi ha titolo e per un contenuto
          // ancora in attesa. Il controllo dell'anno sta dentro la regola del titolo e vi passa per primo: qui si rifà la domanda
          // del solo titolo, senza l'anno.
          const soloTitolo = await titoloAGestireMedia(supabase, { utente: auth.user, media, operazione: OPERAZIONE, senzaControlloAnno: true })
          if (!soloTitolo.ok) {
            if (soloTitolo.response.status !== 403) return soloTitolo.response
            logEvento('galleria', 'warn', { operazione: OPERAZIONE, esito: 'non-autorizzata', entita_id: id })
            esiti.set(id, 'non-autorizzata')
            continue
          }
          if (media.programmata_per === null || media.eliminato_il != null) {
            esiti.set(id, 'non-programmata')
            continue
          }
          logEvento('galleria', 'warn', { operazione: OPERAZIONE, esito: 'anno-chiuso', entita_id: id, error_code: codiceRifiuto })
          esiti.set(id, 'anno-chiuso')
          continue
        }
        logEvento('galleria', 'warn', { operazione: OPERAZIONE, esito: 'non-autorizzata', entita_id: id })
        esiti.set(id, 'non-autorizzata')
        continue
      }
      daFare.push(media)
    }

    // 5. LE AZIONI, una riga per volta.
    let nUscite = 0
    // Quanti id hanno già un esito che ha cambiato qualcosa: serve al log di un guasto a metà elenco.
    const nFatte = () => [...esiti.values()].filter((e) => e === 'riprogrammata' || e === 'pubblicata').length
    for (const media of daFare) {
      const id = media.id

      if (azione === 'cambia_orario') {
        // `soloProgrammate` DENTRO l'UPDATE: la riga deve essere ancora programmata e viva nell'istante della scrittura (fra la
        // lettura e qui può essere uscita, o finita nel cestino). `.in('scuola_id', plessi)`: l'isolamento di sede scritto dentro la query.
        const res = await soloProgrammate(
          supabase
            .from('galleria_media_v2')
            .update({ programmata_per: nuovoIstante, trattenuta_il: null, trattenuta_motivo: null })
            .eq('id', id)
            .in('scuola_id', plessi),
        ).select('id')
        if (colonnaCestinoAssente(res.error as { code?: string } | null)) return caricamentoNonDisponibile('scrittura-colonne-assenti')
        if (res.error) {
          logEvento('galleria', 'error', { operazione: OPERAZIONE, esito: 'guasto-a-meta-elenco', stato: 500, evento: 'db:galleria_media_v2', entita_id: id, azione, n: ids.length, n_fatte: nFatte() }, res.error)
          segnalaErroreLoggato()
          return rispostaGuastoGiaRegistrato('scrittura')
        }
        if ((res.data ?? []).length === 0) {
          esiti.set(id, 'non-programmata')
          continue
        }
        esiti.set(id, 'riprogrammata')
        await logScrittura(supabase, {
          attore: auth.user,
          entitaTipo: 'galleria_media',
          entitaId: id,
          azione: 'update',
          scuolaId: media.scuola_id ?? null,
          valorePrima: { programmata_per: media.programmata_per },
          valoreDopo: { programmata_per: nuovoIstante },
        })
        continue
      }

      // pubblica_subito: la porta d'uscita è quella del giro. Una riga sola, anche futura o già ferma.
      const rilascio = await rilasciaProgrammate(supabase, { mediaId: id, subito: true, limite: 1 })
      if ('errore' in rilascio) {
        if (colonnaCestinoAssente(rilascio.errore) || FUNZIONE_ASSENTE.has(rilascio.errore.code ?? '')) {
          return caricamentoNonDisponibile('rilascio-non-disponibile')
        }
        // Le uscite già fatte restano da annunciare: NON si annuncia da qui, lo fa il giro di ogni minuto (entro un minuto).
        logEvento('galleria', 'error', { operazione: OPERAZIONE, esito: 'guasto-a-meta-elenco', stato: 500, evento: 'rpc:galleria_programmate_rilascia', entita_id: id, azione, n: ids.length, n_fatte: nFatte(), n_uscite_da_annunciare: nUscite }, rilascio.errore)
        segnalaErroreLoggato()
        return rispostaGuastoGiaRegistrato('scrittura')
      }
      const riga = rilascio.righe.find((r) => r.media_id === id)
      if (!riga) {
        esiti.set(id, 'non-programmata')
      } else if (riga.esito === 'uscita') {
        esiti.set(id, 'pubblicata')
        nUscite++
        await logScrittura(supabase, {
          attore: auth.user,
          entitaTipo: 'galleria_media',
          entitaId: id,
          azione: 'update',
          scuolaId: media.scuola_id ?? null,
          valorePrima: { programmata_per: media.programmata_per },
          valoreDopo: { programmata_per: null, pubblicata: true },
        })
      } else {
        esiti.set(id, 'ferma-liberatoria')
      }
    }

    // 6. L'ANNUNCIO alle famiglie: UNA volta, alla fine, per tutte le uscite della richiesta (la coda le raccoglie in un avviso).
    // Se fallisce l'uscita resta valida: l'avviso resta da fare e il giro di ogni minuto lo ritenta.
    if (nUscite > 0) {
      const annuncio = await annunciaUscite(supabase, OPERAZIONE)
      if (annuncio.falliti > 0) {
        logEvento('galleria', 'warn', {
          operazione: OPERAZIONE,
          esito: 'annuncio-uscite-incompleto',
          annunciati: annuncio.annunciati,
          falliti: annuncio.falliti,
        })
      }
    }

    const risposta = ids.map((id) => ({ id, esito: esiti.get(id) as EsitoId }))
    // IL LOG DI SUCCESSO (AGENTS, regola 5). Solo conteggi ed enumerati: mai una didascalia, mai un nome.
    logEvento('galleria', 'info', {
      operazione: OPERAZIONE,
      esito: 'ok',
      azione,
      n: ids.length,
      n_riuscite: risposta.filter((r) => r.esito === 'riprogrammata' || r.esito === 'pubblicata').length,
      ruolo_attore: auth.user.role,
    })
    return NextResponse.json({ esiti: risposta })
  } catch (error) {
    logErrore({ operazione: OPERAZIONE, stato: 500 }, error)
    return NextResponse.json({ error: 'Internal Server Error', codice: 'ERRORE_INTERNO' }, { status: 500 })
  }
})
