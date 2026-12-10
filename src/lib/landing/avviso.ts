/**
 * PAGINA DELLE VISITE · la mail alla segreteria per ogni richiesta.
 *
 * Non fa partire niente: gli agenti di vendita leggono la scheda dal CRM. È l'avviso alle persone, e il ripiego quando
 * il CRM non ha registrato la richiesta («da inserire a mano»). Il mittente è quello di `src/lib/email/send.ts`
 * (`OTP_FROM_EMAIL`), diverso da quello dei moduli del sito WordPress che il motore della vendita legge: così la
 * stessa richiesta non viene letta due volte.
 */
import { NOME_ETA, type Eta } from './contenuti'

export const DESTINATARIO_AVVISO = 'info@kidville.it'

export type EsitoCrm = 'nuova' | 'esistente' | 'non-registrata'

const RIGA_CRM: Record<EsitoCrm, string> = {
  nuova: 'Nel CRM: scheda nuova, con origine «sito». L’assistente le scrive su WhatsApp.',
  esistente: 'Nel CRM: la famiglia era già nel CRM. La richiesta è nella storia della sua scheda.',
  'non-registrata': 'Nel CRM: NON registrata. Va da inserire a mano, e va richiamata dalla segreteria.',
}

const ORA = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' })

export interface DatiAvviso {
  sede: string
  eta: Eta
  nome: string
  cellulare: string
  crm: EsitoCrm
  quando: Date
  campagna?: string
}

export function testoAvviso(a: DatiAvviso): { subject: string; text: string } {
  const righe = [
    'Una famiglia ha chiesto una visita dalla pagina app.kidville.it/visita.',
    '',
    `Sede: ${a.sede}`,
    `Età: ${NOME_ETA[a.eta]}`,
    `Nome: ${a.nome}`,
    `Cellulare: ${a.cellulare}`,
    `Arrivata: ${ORA.format(a.quando)}`,
    ...(a.campagna ? [`Annuncio: ${a.campagna}`] : []),
    '',
    RIGA_CRM[a.crm],
  ]
  return { subject: `Richiesta di visita dal sito · ${a.sede} · ${NOME_ETA[a.eta]}`, text: righe.join('\n') }
}
