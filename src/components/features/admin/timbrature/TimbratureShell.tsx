'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Tabs } from '@/components/ui/cockpit'
import { usePollingVisibile } from '@/lib/hooks/use-polling-visibile'
import { ascoltaNotificaAperta } from '@/lib/notifiche/pagina-aperta-da-notifica'
import { url } from './chiamate'
import { oggiRoma } from './date'
import { SchedaGiorno } from './SchedaGiorno'
import { SchedaOrari } from './SchedaOrari'
import { SchedaQuadro } from './SchedaQuadro'
import { SchedaSchermo } from './SchedaSchermo'
import { useLettura } from './useLettura'
import type { RispostaRegole } from './tipi'

type Scheda = 'giorno' | 'orari' | 'schermo' | 'quadro'

/** Il giorno chiesto dal link della notifica; `n` cambia a ogni link nuovo (anche uguale al precedente). */
export interface LinkNotifica {
  giorno: string | null
  n: number
}

/**
 * Le quattro schede della pagina, pensate per chi la apre dal telefono toccando la notifica delle 8:15:
 *  · un link nuovo (`link.n`) porta al giorno indicato e rilegge, anche a pagina già aperta; il giorno scelto a mano da chi
 *    sta lavorando non cambia mai da solo, salvo il passaggio di mezzanotte se stava guardando «oggi»;
 *  · al ritorno in primo piano (`usePollingVisibile`, senza orologio) e al tocco di una notifica si rilegge dal server;
 *  · «Quadro mensile» c'è solo se le regole dicono che chi guarda è il responsabile, e compare appena lo si diventa.
 */
export function TimbratureShell({ scuolaId, link }: { scuolaId: string; link: LinkNotifica }) {
  const t = useTranslations('timbrature')
  const [giorno, setGiorno] = useState(link.giorno ?? oggiRoma())
  const [scheda, setScheda] = useState<Scheda>('giorno')
  const [nLink, setNLink] = useState(link.n)
  const [giro, setGiro] = useState(0)
  const [apertura, setApertura] = useState(0)
  const oggiVisto = useRef(oggiRoma())
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))

  // Un link nuovo: giorno del link (o oggi), scheda Giorno, ordine ricalcolato e lettura fresca.
  if (link.n !== nLink) {
    setNLink(link.n)
    setGiorno(link.giorno ?? oggiRoma())
    setScheda('giorno')
    setApertura((a) => a + 1)
    setGiro((g) => g + 1)
  }

  usePollingVisibile(() => {
    const oggi = oggiRoma()
    if (oggi !== oggiVisto.current) {
      const mostravaOggi = giorno === oggiVisto.current
      oggiVisto.current = oggi
      if (mostravaOggi) {
        setGiorno(oggi)
        return
      }
    }
    setGiro((g) => g + 1)
  }, null)

  // Il tocco su una notifica con la pagina già aperta: il giorno lo porta il link, qui si rilegge e riparte l'ordine.
  useEffect(
    () =>
      ascoltaNotificaAperta('/admin/timbrature', () => {
        setGiro((g) => g + 1)
        setApertura((a) => a + 1)
      }),
    [],
  )

  const dati = regole.esito?.ok ? regole.esito.dati : null
  const responsabile = dati?.sonoResponsabile === true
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
      {attiva === 'giorno' && (
        <SchedaGiorno scuolaId={scuolaId} giorno={giorno} onGiorno={setGiorno} giro={giro} apertura={apertura} eraAccesa={!!dati?.regole.attivaDal} />
      )}
      {attiva === 'orari' && <SchedaOrari scuolaId={scuolaId} />}
      {attiva === 'schermo' && <SchedaSchermo scuolaId={scuolaId} onCambio={() => void regole.ricarica()} />}
      {attiva === 'quadro' && <SchedaQuadro scuolaId={scuolaId} eraAccesa={!!dati?.regole.attivaDal} />}
    </div>
  )
}
