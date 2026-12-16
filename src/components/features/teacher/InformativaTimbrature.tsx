'use client'

import { useTranslations } from 'next-intl'
import { VOCI_INFORMATIVA } from '@/lib/timbrature/informativa-testi'

/** Il testo dell'informativa sulle timbrature: lo stesso nella scheda (prima presa visione) e nel mese (da rileggere). */
export function InformativaTimbrature({ className = '' }: { className?: string }) {
  const t = useTranslations('timbrature')
  return (
    <ul className={`font-maven space-y-2 text-[15px] text-kidville-ink ${className}`}>
      {VOCI_INFORMATIVA.map((k) => (
        <li key={k}>{t(`insegnanteInformativa${k}`)}</li>
      ))}
    </ul>
  )
}
