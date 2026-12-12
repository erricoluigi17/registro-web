import { CONTENUTI } from '@/lib/landing/contenuti'
import { INTESTAZIONI_PAGINA, paginaVisita } from '@/lib/landing/pagina'
import { withRoute } from '@/lib/logging/with-route'

/**
 * `/visita` · la pagina delle visite per le iscrizioni, uguale per tutte le sedi (piano del 09/12/2026).
 *
 * HTML puro e statico, fuori dal layout radice: niente React, niente catalogo delle lingue, niente provider dell'app
 * sul telefono di chi arriva da un annuncio. Sede ed età del link le legge lo script del browser, quindi la risposta
 * è la stessa per tutti e Next la rende una volta sola, alla build. Il rendering è in `src/lib/landing/pagina.ts`.
 */
export const dynamic = 'force-static'

const HTML = paginaVisita(CONTENUTI)

export const GET = withRoute('visita:GET', async () => new Response(HTML, { headers: INTESTAZIONI_PAGINA }))
