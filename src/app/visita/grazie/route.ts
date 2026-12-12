import { CONTENUTI } from '@/lib/landing/contenuti'
import { INTESTAZIONI_PAGINA, paginaGrazie } from '@/lib/landing/pagina'
import { withRoute } from '@/lib/logging/with-route'

/**
 * `/visita/grazie` · dopo l'invio del modulo. Statica come `/visita`: dal link legge solo sede, età e l'identificativo
 * casuale dell'invio (lo script del browser), mai nome o numero. Con `#non-riuscito` mostra WhatsApp e il numero.
 */
export const dynamic = 'force-static'

const HTML = paginaGrazie(CONTENUTI)

export const GET = withRoute('visita/grazie:GET', async () => new Response(HTML, { headers: INTESTAZIONI_PAGINA }))
