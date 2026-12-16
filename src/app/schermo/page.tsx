import type { Metadata } from 'next'
import { SchermoTimbrature } from './SchermoTimbrature'

/**
 * `/schermo` · la pagina che sta sul computer della segreteria, all'ingresso, e si legge da due metri.
 * Pubblica per il redirect (il gate è il cookie dell'abbinamento, sull'API): niente menu, niente barra del registro.
 */
export const metadata: Metadata = {
  title: 'Schermo all’ingresso',
  robots: { index: false, follow: false },
}

export default function PaginaSchermo() {
  return <SchermoTimbrature />
}
