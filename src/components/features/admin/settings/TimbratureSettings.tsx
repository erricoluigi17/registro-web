'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { url } from '@/components/features/admin/timbrature/chiamate'
import { Bottone } from '@/components/features/admin/timbrature/Bottone'
import { oggiRoma } from '@/components/features/admin/timbrature/date'
import { InterruttoreTimbrature } from '@/components/features/admin/timbrature/InterruttoreTimbrature'
import { useLettura } from '@/components/features/admin/timbrature/useLettura'
import type { RispostaGiorno, RispostaRegole } from '@/components/features/admin/timbrature/tipi'

/** Impostazioni → Timbrature insegnanti: l'interruttore della sede scelta, con le stesse regole della pagina Timbrature. */
export function TimbratureSettings({ scuolaId }: { scuolaId: string }) {
  const t = useTranslations('timbrature')
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))
  const giorno = useLettura<RispostaGiorno>(url('giorno', scuolaId, { giorno: oggiRoma() }))
  const rinfresca = async () => { await Promise.all([regole.ricarica(), giorno.ricarica()]) }

  if (!regole.esito) return <p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p>
  if (!regole.esito.ok) {
    return (
      <div className="grid gap-2">
        <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error-strong">{regole.esito.testo}</p>
        <Bottone size="sm" onClick={() => void regole.ricarica()}>{t('adminRiprova')}</Bottone>
      </div>
    )
  }
  const schermo = giorno.esito?.ok ? giorno.esito.dati.schermo : null

  return (
    <div className="grid gap-4">
      <p className="font-maven text-[14px]">{t('impostazioniSpiega')}</p>
      <InterruttoreTimbrature key={scuolaId} scuolaId={scuolaId} regole={regole.esito.dati} schermo={schermo} rinfresca={rinfresca} />
      <Link href="/admin/timbrature" className="inline-flex min-h-[44px] items-center font-maven text-[14px] font-bold underline">{t('impostazioniVaiAllaPagina')}</Link>
    </div>
  )
}
