import { z } from 'zod'
import { COSTO_MASSIMO, PEZZI_MASSIMI } from '@/lib/pagamenti/listino-ticket'

/**
 * Il listino dei ticket mensa di una sede (`admin_settings.ticket_pacchetti`), in SCRITTURA.
 *
 * Fino al 15/12/2026 passava come `z.unknown()`. Da quando questi numeri propongono l'importo a
 * chi incassa, un pacchetto senza costo o due prezzi per lo stesso ticket singolo non sono più
 * una riga brutta nelle impostazioni: sono una cifra sbagliata chiesta a una famiglia.
 *
 * `costo` è il prezzo dell'intera voce; `pezzi = 1` è il ticket singolo. Il server controlla la
 * FORMA del listino e non l'importo delle vendite, che resta correggibile.
 */
const zVoceListino = z.object({
  label: z.string().trim().max(80),
  pezzi: z.number().int().min(1).max(PEZZI_MASSIMI),
  // Al massimo due decimali, con la tolleranza della virgola mobile (4,10 × 100 = 409,99…).
  costo: z.number().min(0).max(COSTO_MASSIMO).refine((c) => Math.abs(c * 100 - Math.round(c * 100)) < 1e-6, 'Al massimo due decimali'),
})

export const zListinoTicket = z
  .array(zVoceListino)
  .max(50)
  .refine((voci) => voci.filter((v) => v.pezzi === 1).length <= 1, 'Il ticket singolo ha un prezzo solo')
