'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Tabs } from '@/components/ui/cockpit'
import { dataCivile } from '@/i18n/config'
import { url } from './chiamate'
import { SchedaGiorno } from './SchedaGiorno'
import { SchedaOrari } from './SchedaOrari'
import { SchedaQuadro } from './SchedaQuadro'
import { SchedaSchermo } from './SchedaSchermo'
import { useLettura } from './useLettura'
import type { RispostaRegole } from './tipi'

type Scheda = 'giorno' | 'orari' | 'schermo' | 'quadro'

/**
 * Le quattro schede della pagina. `?giorno=` apre il giorno della notifica (la sede la risolve la pagina).
 * «Quadro mensile» c'è solo se le regole dicono che chi guarda è il responsabile: per gli altri la route risponderebbe 403.
 */
export function TimbratureShell({ scuolaId }: { scuolaId: string }) {
  const t = useTranslations('timbrature')
  const params = useSearchParams()
  const daLink = params.get('giorno')
  const [giorno, setGiorno] = useState(daLink && /^\d{4}-\d{2}-\d{2}$/.test(daLink) ? daLink : dataCivile())
  const [scheda, setScheda] = useState<Scheda>('giorno')
  const { esito } = useLettura<RispostaRegole>(url('regole', scuolaId))
  const responsabile = esito?.ok === true && esito.dati.sonoResponsabile

  const opzioni = [
    { id: 'giorno', label: t('adminSchedaGiorno') },
    { id: 'orari', label: t('adminSchedaOrari') },
    { id: 'schermo', label: t('adminSchedaSchermo') },
    ...(responsabile ? [{ id: 'quadro', label: t('adminSchedaQuadro') }] : []),
  ]
  const attiva = scheda === 'quadro' && !responsabile ? 'giorno' : scheda

  return (
    <div className="grid gap-4">
      <Tabs value={attiva} options={opzioni} onChange={(id) => setScheda(id as Scheda)} />
      {attiva === 'giorno' && <SchedaGiorno scuolaId={scuolaId} giorno={giorno} onGiorno={setGiorno} />}
      {attiva === 'orari' && <SchedaOrari scuolaId={scuolaId} />}
      {attiva === 'schermo' && <SchedaSchermo scuolaId={scuolaId} />}
      {attiva === 'quadro' && <SchedaQuadro scuolaId={scuolaId} />}
    </div>
  )
}
