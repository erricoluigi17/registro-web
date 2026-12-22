'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Toggle } from '@/components/ui/cockpit'
import { formattaIstante } from '@/i18n/config'
import { messaggioDaCorpo } from '@/lib/ui/esito-fetch'
import type { StatoRettaDopoRitiro } from '@/lib/anno/retta-dopo-ritiro'

/**
 * «CONTINUA A PAGARE LA RETTA FINO A FINE ANNO», nella scheda del bambino.
 *
 * Due momenti, un interruttore: `SceltaRettaAlRitiro` sta nel riquadro «Sposta fra i non iscritti» e non scrive niente (la scelta
 * parte col ritiro); `RettaDopoRitiro` sta nella scheda del ritirato e scrive subito. Chi può cambiarlo lo decide il server
 * (`puo_cambiare`): qui si mostra, non si protegge. Dove la funzione non c'è (la CI, un anno chiuso) non compare niente.
 */

const ROTTA = '/api/admin/students/retta-dopo-ritiro'
type Disponibile = Extract<StatoRettaDopoRitiro, { disponibile: true }>
type Lettura = { stato: StatoRettaDopoRitiro; puo_cambiare: boolean }
type Letto = { fase: 'attesa' } | { fase: 'errore' } | ({ fase: 'letto' } & Lettura)

function useRettaDopoRitiro(alunnoId: string) {
  const [letto, setLetto] = useState<Letto>({ fase: 'attesa' })
  const [giro, setGiro] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    fetch(`${ROTTA}?alunno_id=${encodeURIComponent(alunnoId)}`, { signal: stop.signal })
      .then(async (res) => {
        const corpo = (await res.json().catch(() => null)) as Lettura | null
        // Il corpo si guarda: un 200 senza `stato` non è una risposta di questa rotta.
        setLetto(res.ok && corpo?.stato ? { fase: 'letto', stato: corpo.stato, puo_cambiare: corpo.puo_cambiare === true } : { fase: 'errore' })
      })
      .catch(() => { if (!stop.signal.aborted) setLetto({ fase: 'errore' }) })
    return () => stop.abort()
  }, [alunnoId, giro])
  const rileggi = useCallback(() => { setLetto({ fase: 'attesa' }); setGiro((g) => g + 1) }, [])
  return { letto, setLetto, rileggi }
}

function NonLetta({ onRiprova }: { onRiprova: () => void }) {
  const t = useTranslations('adminStudents')
  return (
    <p className="mt-2 font-maven text-xs text-kidville-warn-strong">
      {t('rettaRitiroNonLetta')}{' '}
      <button type="button" onClick={onRiprova} className="font-bold underline">{t('rettaRitiroRiprova')}</button>
    </p>
  )
}

/** Perché l'interruttore non si può accendere, detto a parole; `null` = si può. */
function useMotivoFermo() {
  const t = useTranslations('adminStudents')
  return (stato: Disponibile, puoCambiare: boolean): string | null =>
    stato.impedimento === 'esente' ? t('rettaRitiroEsente')
      : stato.impedimento === 'a_carico' ? t('rettaRitiroACarico')
        : puoCambiare ? null : t('rettaRitiroSoloSegreteria')
}

/** Nel riquadro del ritiro: spento finché qualcuno non lo accende, e la scelta parte insieme al ritiro. */
export function SceltaRettaAlRitiro({ alunnoId, valore, onChange, disabled }: {
  alunnoId: string; valore: boolean; onChange: (v: boolean) => void; disabled?: boolean
}) {
  const t = useTranslations('adminStudents')
  const { letto, rileggi } = useRettaDopoRitiro(alunnoId)
  const motivoFermo = useMotivoFermo()
  if (letto.fase === 'attesa') return null
  if (letto.fase === 'errore') return <NonLetta onRiprova={rileggi} />
  if (!letto.stato.disponibile) return null
  const fermo = motivoFermo(letto.stato, letto.puo_cambiare)
  return (
    <div className="mt-3 rounded-xl border border-kidville-line bg-kidville-white p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="font-maven text-sm font-bold text-kidville-ink">{t('rettaRitiroTitolo')}</p>
        <Toggle on={valore && !fermo} onClick={() => onChange(!valore)} disabled={disabled || fermo !== null} label={t('rettaRitiroTitolo')} />
      </div>
      <p className="mt-1 font-maven text-xs text-kidville-sub">
        {fermo ?? (valore ? t('rettaRitiroAccesaSpiega', { anno: letto.stato.anno }) : t('rettaRitiroSpentaSpiega'))}
      </p>
    </div>
  )
}

/** Nella scheda di chi è già ritirato: com'è, chi l'ha cambiato e quando, e i mesi rimasti indietro. */
export function RettaDopoRitiro({ alunnoId }: { alunnoId: string }) {
  const t = useTranslations('adminStudents')
  const locale = useLocale()
  const { letto, setLetto, rileggi } = useRettaDopoRitiro(alunnoId)
  const motivoFermo = useMotivoFermo()
  const [salvo, setSalvo] = useState(false)
  const [errore, setErrore] = useState<string | null>(null)

  if (letto.fase === 'attesa') return null
  if (letto.fase === 'errore') return <NonLetta onRiprova={rileggi} />
  if (!letto.stato.disponibile || !letto.stato.ritirato) return null
  const { stato, puo_cambiare: puoCambiare } = letto

  const cambia = async () => {
    setSalvo(true)
    setErrore(null)
    const res = await fetch(ROTTA, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alunno_id: alunnoId, attivo: !stato.attivo }),
    }).catch(() => null)
    const corpo = res ? await res.json().catch(() => null) : null
    if (res?.ok && corpo?.stato) setLetto({ fase: 'letto', stato: corpo.stato, puo_cambiare: puoCambiare })
    else setErrore(messaggioDaCorpo(corpo, t('rettaRitiroErrore')))
    setSalvo(false)
  }

  // Un interruttore già acceso si può sempre spegnere, anche se nel frattempo è comparso un impedimento.
  const fermo = stato.attivo && puoCambiare ? null : motivoFermo(stato, puoCambiare)
  const mese = (m: string) => formattaIstante(`${m}T12:00:00Z`, locale, { month: 'long', year: 'numeric' })
  return (
    <div className="mt-3 rounded-xl border border-kidville-line bg-kidville-white p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="font-maven text-sm font-bold text-kidville-ink">{t('rettaRitiroTitolo')}</p>
        <Toggle on={stato.attivo} onClick={cambia} disabled={salvo || fermo !== null} label={t('rettaRitiroTitolo')} />
      </div>
      <p className="mt-1 font-maven text-xs text-kidville-sub">
        {stato.attivo ? t('rettaRitiroAccesaSpiega', { anno: stato.anno }) : t('rettaRitiroSpentaSpiega')}
      </p>
      {fermo && <p className="mt-1 font-maven text-xs text-kidville-ink">{fermo}</p>}
      {stato.cambiato_il && (
        <p className="mt-1 font-maven text-xs text-kidville-sub">
          {t(stato.cambiato_da ? 'rettaRitiroCambiata' : 'rettaRitiroCambiataSenzaNome', {
            nome: stato.cambiato_da ?? '',
            quando: formattaIstante(stato.cambiato_il, locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
          })}
        </p>
      )}
      {stato.attivo && stato.mesi_da_generare.length > 0 && (
        <p className="mt-2 font-maven text-xs font-bold text-kidville-warn-strong">
          {t('rettaRitiroMesiMancanti', { mesi: stato.mesi_da_generare.map(mese).join(', ') })}
        </p>
      )}
      {stato.attivo && stato.senza_importo && (
        <p className="mt-2 font-maven text-xs font-bold text-kidville-warn-strong">{t('rettaRitiroSenzaImporto')}</p>
      )}
      {errore && <p role="alert" className="mt-2 font-maven text-xs font-bold text-kidville-error-strong">{errore}</p>}
    </div>
  )
}
