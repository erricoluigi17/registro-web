import { logEvento } from '@/lib/logging/logger'
import { controllaAllergie } from '@/lib/mensa/allergie-check'
import {
  annoAttivoDellaSede, saldoCorrente, scalaTicketPrenotaAtomico, type SupabaseAdmin,
} from '@/lib/mensa/prenota-server'
import { resolveMenuGiorno } from '@/lib/mensa/resolveMenu'
import { entroCutoff, loadMensaConfig, loadResolveOptions, resolveMenuConfigId } from '@/lib/mensa/server'
import { erroreDbSoloCodice } from '@/lib/supabase/errore-tecnico'

/**
 * Il pranzo prenotato dall'assistente su WhatsApp (team 9). Gli stessi controlli del POST dei genitori nell'app (anno
 * scolastico della sede, menù attivo e mensa aperta, sospensione, saldo, pranzo già prenotato), con una differenza voluta:
 * l'orario limite è fisso alle 10:30 per l'assistente (scelta di Luigi del 01/12/2026), mentre l'app dei genitori resta
 * sull'orario della sede. Un giorno alla volta; mai a debito.
 *
 * La stessa richiesta ripetuta non scala due ticket: la RPC è idempotente su (alunno, giorno) e la seconda volta il
 * pranzo risulta già prenotato.
 */

export const ORARIO_LIMITE_ASSISTENTE = '10:30'
const OPERAZIONE = 'crm/ai:sportello-pranzo'

export type EsitoPranzo =
  | { esito: 'prenotato' | 'gia-prenotato' | 'senza-ticket'; saldo: number }
  | { esito: 'oltre-orario' | 'giorno-chiuso' | 'non-trovato' }
  | { esito: 'guasto' }

function guasto(passo: string, errore?: unknown): EsitoPranzo {
  logEvento('crm', 'error', {
    operazione: OPERAZIONE, esito: 'pranzo-non-prenotato', passo, error_code: erroreDbSoloCodice(errore).code ?? null,
  })
  return { esito: 'guasto' }
}

export async function prenotaPranzoAssistente(
  supabase: SupabaseAdmin, sedeId: string, alunnoId: string, data: string, adesso: Date = new Date(),
): Promise<EsitoPranzo> {
  // Prima l'orario, che non costa letture: oltre le 10:30 di oggi (o un giorno passato) non si prenota.
  if (!entroCutoff(data, ORARIO_LIMITE_ASSISTENTE, adesso)) return { esito: 'oltre-orario' }

  const { data: al, error: errAlunno } = await supabase.from('alunni')
    .select('scuola_id, nome, cognome, classe_sezione, section_id, allergies, allergeni')
    .eq('id', alunnoId).maybeSingle()
  if (errAlunno) return guasto('alunno', errAlunno)
  // Un bambino iscritto altrove non si prenota con la chiave di questa sede.
  if (!al || al.scuola_id !== sedeId) return { esito: 'non-trovato' }

  const anno = await annoAttivoDellaSede(supabase, sedeId)
  if (anno === 'guasto') return guasto('anno')
  if (anno && (data < anno.inizio || data > anno.fine)) return { esito: 'giorno-chiuso' }

  const config = await loadMensaConfig(supabase, sedeId)
  const menuConfigId = await resolveMenuConfigId(supabase, sedeId, al.classe_sezione, data)
  const options = await loadResolveOptions(supabase, sedeId, config, menuConfigId)
  const menu = resolveMenuGiorno(data, options)
  if (!menu.attivo || menu.chiuso) return { esito: 'giorno-chiuso' }

  let saldo: number
  try {
    saldo = await saldoCorrente(supabase, alunnoId)
  } catch (e) {
    return guasto('saldo', e)
  }

  const { data: esistente, error: errEsistente } = await supabase.from('mensa_prenotazioni')
    .select('id, stato').eq('alunno_id', alunnoId).eq('data', data).maybeSingle()
  // Non si sa se il pasto c'è già: scalare un ticket al buio potrebbe farlo pagare due volte.
  if (errEsistente) return guasto('esistente', errEsistente)
  if (esistente?.stato === 'prenotato') return { esito: 'gia-prenotato', saldo }

  // Mai a debito. Per un giorno solo la regola dei sospesi dei genitori («solo col credito già caricato») coincide con
  // questa, e non serve leggere la sospensione.
  if (saldo < 1) return { esito: 'senza-ticket', saldo }

  const esito = await scalaTicketPrenotaAtomico(supabase, {
    alunnoId, scuolaId: sedeId, data, origine: 'assistente', utenteId: null, saldoPrima: saldo, operazione: OPERAZIONE,
  })
  if (!esito.ok) return guasto('scalo')

  await controllaAllergie(supabase, {
    id: alunnoId, nome: al.nome, cognome: al.cognome,
    classe_sezione: al.classe_sezione ?? null, section_id: (al.section_id as string | null) ?? null,
    scuola_id: sedeId, allergies: al.allergies ?? null, allergeni: (al.allergeni as string[] | null) ?? null,
  }, data, sedeId, options)
  logEvento('crm', 'info', { operazione: OPERAZIONE, esito: 'pranzo-prenotato', scuola_id: sedeId, entita_id: alunnoId })
  return { esito: 'prenotato', saldo: esito.saldo }
}
