'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Clock } from 'lucide-react'
import { CockpitPage, PageHeader } from '@/components/ui/cockpit'
import { SedeRequired, useSediAttive } from '@/lib/context/sede-context'
import { Bottone } from '@/components/features/admin/timbrature/Bottone'
import { giornoValido } from '@/components/features/admin/timbrature/date'
import { TimbratureShell } from '@/components/features/admin/timbrature/TimbratureShell'

/**
 * Le timbrature delle insegnanti (`/admin/timbrature`). Piano: `docs/superpowers/plans/2026-12-16-timbrature-insegnanti.md` (Compito 6).
 *
 * La sede è OBBLIGATORIA e UNA sola, come nelle altre pagine admin: `SedeRequired` chiede di sceglierla a chi ne ha più d'una.
 * La notifica del mattino porta `?sede=&giorno=`. Il link si applica UNA volta, ma solo quando l'elenco delle sedi è arrivato
 * (prima `sedi` è vuoto e non c'è niente da scegliere): finché la sede del link non è applicata la pagina NON mostra né chiede
 * i dati di un'altra sede, nemmeno per un istante. Se la sede non è fra quelle dell'utente lo si dice con una riga; se l'elenco
 * non si carica il link resta in attesa e vale al «Riprova». Applicato, `sede` e `giorno` si tolgono dall'indirizzo.
 * ⚠️ L'unico modo che il repo offre per scegliere la sede è `soloSede`, che scrive il cookie `sedi_attive`: aprire una
 * notifica cambia quindi la sede anche per le altre pagine admin. Non esiste una scelta «solo per questa pagina».
 */
interface Link {
  sede: string | null
  giorno: string | null
  n: number
  /** La sede del link non è ancora stata applicata. */
  inAttesa: boolean
}

function daParametri(params: URLSearchParams, n: number): Link {
  const sede = params.get('sede')
  return { sede, giorno: giornoValido(params.get('giorno')), n, inAttesa: !!sede }
}

/** Applica la sede del link appena l'elenco c'è; mostra l'attesa, l'errore con «Riprova» o la riga «non è fra le tue». */
function ApplicaLink({ link, onApplicato }: { link: Link; onApplicato: (trovata: boolean) => void }) {
  const t = useTranslations('timbrature')
  const { sedi, sedeCorrente, soloSede, loading, errore, ricarica } = useSediAttive()
  useEffect(() => {
    if (!link.inAttesa || loading || errore) return
    const trovata = sedi.some((s) => s.id === link.sede)
    if (trovata && link.sede !== sedeCorrente) soloSede(link.sede as string)
    onApplicato(trovata)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- si applica una volta per link, appena l'elenco è pronto
  }, [link.n, link.inAttesa, loading, errore, sedi])
  if (loading || !errore) return <p className="p-8 font-maven text-kidville-muted">{t('adminCaricamento')}</p>
  return (
    <div className="grid gap-3 p-4">
      <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{t('adminSedeLinkErrore')}</p>
      <div><Bottone onClick={ricarica}>{t('adminRiprova')}</Bottone></div>
    </div>
  )
}

function TimbratureInner() {
  const t = useTranslations('timbrature')
  const params = useSearchParams()
  const chiave = `${params.get('sede') ?? ''}|${params.get('giorno') ?? ''}`
  const [link, setLink] = useState<Link>(() => daParametri(params, 0))
  const [vista, setVista] = useState(chiave)
  const [nonTua, setNonTua] = useState(false)
  // Un indirizzo nuovo con sede o giorno = un link nuovo (stato adattato durante il render: il vecchio non ha il tempo di mostrarsi).
  if (chiave !== vista) {
    setVista(chiave)
    if (chiave !== '|') {
      setLink((l) => daParametri(params, l.n + 1))
      setNonTua(false)
    }
  }
  // Applicato (o senza sede): si toglie dall'indirizzo, così una scelta successiva di sede non viene annullata dal link.
  useEffect(() => {
    if (link.inAttesa) return
    const q = new URLSearchParams(window.location.search)
    if (!q.has('sede') && !q.has('giorno')) return
    q.delete('sede')
    q.delete('giorno')
    const resto = q.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${resto ? `?${resto}` : ''}`)
  }, [link.inAttesa, link.n])
  return (
    <CockpitPage>
      <PageHeader icon={Clock} title={t('adminTitolo')} subtitle={t('adminSottotitolo')} />
      {link.inAttesa ? (
        <ApplicaLink
          link={link}
          onApplicato={(trovata) => {
            setNonTua(!trovata)
            setLink((l) => ({ ...l, inAttesa: false }))
          }}
        />
      ) : (
        <>
          {nonTua && <p role="status" className="font-maven text-[14px] font-bold text-kidville-warn-strong">{t('adminSedeLinkNonTua')}</p>}
          <SedeRequired cosa={t('adminSedeCosa')}>
            {(scuolaId) => <TimbratureShell key={scuolaId} scuolaId={scuolaId} link={{ giorno: link.giorno, n: link.n }} />}
          </SedeRequired>
        </>
      )}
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
