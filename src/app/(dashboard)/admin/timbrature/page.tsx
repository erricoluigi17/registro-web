'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Clock } from 'lucide-react'
import { CockpitPage, PageHeader } from '@/components/ui/cockpit'
import { SedeRequired, useSediAttive } from '@/lib/context/sede-context'
import { giornoValido } from '@/components/features/admin/timbrature/date'
import { TimbratureShell } from '@/components/features/admin/timbrature/TimbratureShell'

/**
 * Le timbrature delle insegnanti (`/admin/timbrature`). Piano: `docs/superpowers/plans/2026-12-16-timbrature-insegnanti.md` (Compito 6).
 *
 * La sede è OBBLIGATORIA e UNA sola, come nelle altre pagine admin: `SedeRequired` chiede di sceglierla a chi ne ha più d'una.
 * La notifica del mattino porta `?sede=&giorno=`. Il link si applica UNA volta e poi si toglie dall'indirizzo (`replaceState`):
 * se l'utente sceglie un'altra sede non viene riportato indietro. Il giorno del link resta in `link` e lo applica la pagina,
 * anche quando è già aperta (un link nuovo = `n` nuovo). Una sede del link che non è fra quelle dell'utente non si sceglie.
 * ⚠️ L'unico modo che il repo offre per scegliere la sede è `soloSede`, che scrive il cookie `sedi_attive`: aprire una
 * notifica cambia quindi la sede anche per le altre pagine admin. Non esiste una scelta «solo per questa pagina».
 */
function LinkDaIndirizzo() {
  const params = useSearchParams()
  const { sedi, sedeCorrente, soloSede } = useSediAttive()
  const voluta = params.get('sede')
  const chiaveLink = `${voluta ?? ''}|${params.get('giorno') ?? ''}`
  useEffect(() => {
    if (!voluta && !params.get('giorno')) return
    if (voluta && voluta !== sedeCorrente && sedi.some((s) => s.id === voluta)) soloSede(voluta)
    // Applicato: si toglie dall'indirizzo, così una scelta successiva di sede non viene annullata dal link.
    const q = new URLSearchParams(window.location.search)
    q.delete('sede')
    q.delete('giorno')
    const resto = q.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${resto ? `?${resto}` : ''}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- si applica solo quando il link cambia, non a ogni cambio di sede
  }, [chiaveLink])
  return null
}

function TimbratureInner() {
  const t = useTranslations('timbrature')
  const params = useSearchParams()
  const chiave = `${params.get('sede') ?? ''}|${params.get('giorno') ?? ''}`
  const [link, setLink] = useState(() => ({ giorno: giornoValido(params.get('giorno')), n: 0 }))
  const [vista, setVista] = useState(chiave)
  // Un indirizzo nuovo con sede o giorno = un link nuovo (stato adattato durante il render, non in un effetto).
  if (chiave !== vista) {
    setVista(chiave)
    if (chiave !== '|') setLink((l) => ({ giorno: giornoValido(params.get('giorno')), n: l.n + 1 }))
  }
  return (
    <CockpitPage>
      <PageHeader icon={Clock} title={t('adminTitolo')} subtitle={t('adminSottotitolo')} />
      <LinkDaIndirizzo />
      <SedeRequired cosa={t('adminSedeCosa')}>{(scuolaId) => <TimbratureShell key={scuolaId} scuolaId={scuolaId} link={link} />}</SedeRequired>
    </CockpitPage>
  )
}

export default function AdminTimbraturePage() {
  return (
    <Suspense fallback={null}>
      <TimbratureInner />
    </Suspense>
  )
}
