'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { formattaIstante } from '@/i18n/config'
import { formatEuro } from '@/lib/format/valuta'
import { logClient } from '@/lib/logging/client'

/**
 * I PAGAMENTI DI CHI HA RITIRATO IL BAMBINO MA PAGA FINO A FINE ANNO.
 *
 * Sta sotto «Nessuna iscrizione attiva», nella home di una famiglia il cui unico figlio è ritirato: il resto dell'app è chiuso, ma
 * le rette continuano, e senza questo riquadro la famiglia riceverebbe un sollecito senza trovare dove guardare. Il link c'è sempre,
 * anche se il riepilogo non si legge.
 */
type Voce = {
  residuo?: number | null; importo?: number | null; sconto?: number | null; stato?: string | null; scadenza?: string | null; tipo?: string | null
}

/**
 * Quanto resta da pagare a CHI GUARDA. Su una voce divisa fra genitori separati `importo` è la sua quota ma l'incassato è di tutta
 * la voce: il `residuo` del server gli toglierebbe quello che ha pagato l'altro. Stessa regola della pagina Pagamenti.
 */
function daPagare(v: Voce): number {
  if (v.stato === 'pagato') return 0
  if (v.tipo === 'split') return Math.max(0, Number(v.importo ?? 0) - Number(v.sconto ?? 0))
  return Number(v.residuo ?? 0)
}

export function PagamentiRitiratoCard({ parentId }: { parentId: string | null }) {
  const t = useTranslations('parentServizi')
  const locale = useLocale()
  const [voci, setVoci] = useState<Voce[] | null>(null)

  useEffect(() => {
    if (!parentId) return
    const stop = new AbortController()
    fetch(`/api/pagamenti?userId=${encodeURIComponent(parentId)}`, { headers: { 'x-user-id': parentId }, signal: stop.signal })
      .then(async (res) => {
        const corpo = await res.json().catch(() => null)
        if (res.ok && Array.isArray(corpo?.data)) setVoci(corpo.data)
        else logClient({ livello: 'warn', evento: 'fetch', messaggio: `home-ritirato-pagamenti-non-letti: ${res.status}` })
      })
      .catch(() => { if (!stop.signal.aborted) logClient({ livello: 'warn', evento: 'fetch', messaggio: 'home-ritirato-pagamenti-non-letti: rete' }) })
    return () => stop.abort()
  }, [parentId])

  const aperte = (voci ?? []).filter((v) => v.tipo !== 'padre' && daPagare(v) > 0)
  const totale = aperte.reduce((somma, v) => somma + daPagare(v), 0)
  const prossima = aperte.map((v) => v.scadenza).filter((s): s is string => !!s).sort()[0]

  return (
    <section className="mt-4 rounded-[22px] bg-white px-5 py-6 text-center" style={{ boxShadow: '0 4px 12px -8px rgba(0,0,0,0.18)' }}>
      <h2 className="font-barlow text-[17px] font-bold uppercase tracking-[0.02em] text-kidville-green">{t('ritiratoPagamentiTitolo')}</h2>
      <p className="pt-2 font-maven text-[13.5px] leading-[1.5] text-kidville-sub">{t('ritiratoPagamentiTesto')}</p>
      {voci && (
        <p className="pt-3 font-maven text-[15px] font-bold text-kidville-ink">
          {aperte.length === 0 ? t('ritiratoPagamentiNessuno') : t('ritiratoPagamentiDaPagare', { importo: formatEuro(totale) })}
        </p>
      )}
      {prossima && (
        <p className="pt-1 font-maven text-[13.5px] text-kidville-sub">
          {t('ritiratoPagamentiScadenza', { data: formattaIstante(`${prossima.slice(0, 10)}T12:00:00Z`, locale, { day: 'numeric', month: 'long', year: 'numeric' }) })}
        </p>
      )}
      <Link href="/parent/pagamenti" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-pill bg-kidville-green px-6 font-barlow text-sm font-bold uppercase tracking-wide text-white">
        {t('ritiratoPagamentiVai')}
      </Link>
    </section>
  )
}
