import { CONTENUTI } from '@/lib/landing/contenuti'
import { paginaInformativa } from '@/lib/landing/informativa'
import { INTESTAZIONI_PAGINA } from '@/lib/landing/pagina'
import { withRoute } from '@/lib/logging/with-route'

/**
 * `/visita/privacy` · l'informativa della pagina delle visite (spec dei tracciamenti del 10/12/2026). Statica come
 * `/visita`: HTML puro, uguale per tutti, mai indicizzato. Il testo è in `src/lib/landing/informativa.ts`.
 */
export const dynamic = 'force-static'

const HTML = paginaInformativa(CONTENUTI)

export const GET = withRoute('visita/privacy:GET', async () => new Response(HTML, { headers: INTESTAZIONI_PAGINA }))
