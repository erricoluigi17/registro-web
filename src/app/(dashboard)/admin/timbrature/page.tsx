'use client'

import { Suspense, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Clock } from 'lucide-react'
import { CockpitPage, PageHeader } from '@/components/ui/cockpit'
import { SedeRequired, useSediAttive } from '@/lib/context/sede-context'
import { TimbratureShell } from '@/components/features/admin/timbrature/TimbratureShell'

/**
 * Le timbrature delle insegnanti (`/admin/timbrature`). Piano: `docs/superpowers/plans/2026-12-16-timbrature-insegnanti.md` (Compito 6).
 *
 * La sede è OBBLIGATORIA e UNA sola, come nelle altre pagine admin: `SedeRequired` chiede di sceglierla a chi ne ha più d'una,
 * e fino ad allora non parte nessuna richiesta. La notifica del mattino porta `?sede=&giorno=`: se la sede indicata è fra
 * quelle accessibili la si sceglie da sé (un indirizzo di una sede non propria non fa niente: la route direbbe 403 comunque).
 * `key={scuolaId}` rimonta le schede al cambio di sede: niente dati della sede di prima.
 */
function SedeDaLink() {
  const params = useSearchParams()
  const { sedi, sedeCorrente, soloSede } = useSediAttive()
  const voluta = params.get('sede')
  useEffect(() => {
    if (voluta && voluta !== sedeCorrente && sedi.some((s) => s.id === voluta)) soloSede(voluta)
  }, [voluta, sedeCorrente, sedi, soloSede])
  return null
}

function TimbratureInner() {
  const t = useTranslations('timbrature')
  return (
    <CockpitPage>
      <PageHeader icon={Clock} title={t('adminTitolo')} subtitle={t('adminSottotitolo')} />
      <SedeDaLink />
      <SedeRequired cosa={t('adminSedeCosa')}>{(scuolaId) => <TimbratureShell key={scuolaId} scuolaId={scuolaId} />}</SedeRequired>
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
