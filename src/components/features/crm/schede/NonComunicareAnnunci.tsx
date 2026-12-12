'use client'

import { useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Btn } from '@/components/ui/Btn'
import type { SchedaRow } from '@/lib/crm/tipi'
import { useDateFormat } from '@/lib/i18n/date'
import { messaggioErrore } from '@/lib/ui/esito-fetch'
import { chiama, scrittura } from './rete'
import { MESSAGGIO_ERRORE, RIQUADRO, TESTO_SECONDARIO, TITOLO_SEZIONE } from './stile'

/**
 * CRM della segreteria · LA SPUNTA «NON COMUNICARE A META E GOOGLE» (regia, 11/12/2026).
 *
 * Quando una famiglia fissa la prima visita, il server la comunica a Meta e a Google secondo la sua scelta sui cookie
 * (`src/lib/crm/visita-fissata.ts`). La famiglia che chiede di no (al telefono, su WhatsApp, per email: l'informativa
 * dice «scriveteci») la segreteria la spunta qui: da lì non parte più niente, qualunque fosse la scelta. Una visita già
 * comunicata non si richiama.
 *
 * Spuntare salva subito: fa mandare meno dati, e si può sempre togliere. Togliere chiede prima una conferma, perché le
 * visite dopo tornerebbero a partire. Chi l'ha messa o tolta, e quando, lo dice la storia della scheda.
 *
 * Prima della migrazione la colonna non arriva dalla route: il riquadro non si disegna.
 */

const urlScheda = (schedaId: string) => `/api/admin/crm/schede/${encodeURIComponent(schedaId)}`

export function NonComunicareAnnunci({ scheda, onCambiato }: { scheda: SchedaRow; onCambiato: () => void }) {
  const t = useTranslations('crmSchede')
  const date = useDateFormat()
  const id = useId()
  const [conferma, setConferma] = useState(false)
  const [inCorso, setInCorso] = useState(false)
  const [errore, setErrore] = useState<string | null>(null)
  // Un secondo tocco mentre il primo è in volo non deve far partire un secondo salvataggio.
  const inVolo = useRef(false)

  if (typeof scheda.non_comunicare_annunci !== 'boolean') return null
  const acceso = scheda.non_comunicare_annunci

  const salva = async (valore: boolean) => {
    if (inVolo.current) return
    inVolo.current = true
    setInCorso(true)
    setErrore(null)
    const res = await chiama('non-comunicare-annunci', urlScheda(scheda.id), scrittura('PATCH', { nonComunicareAnnunci: valore }))
    let rilettura = false
    if (res === null) setErrore(t('annunciErrore'))
    else if (!res.ok) setErrore(await messaggioErrore(res, t('annunciErrore')))
    else rilettura = true
    inVolo.current = false
    setInCorso(false)
    if (rilettura) {
      setConferma(false)
      onCambiato()
    }
  }

  return (
    <section aria-labelledby={id} className={`${RIQUADRO} space-y-2`}>
      <h3 id={id} className={TITOLO_SEZIONE}>
        {t('annunciTitolo')}
      </h3>
      <label className="flex min-h-11 items-center gap-3 font-maven text-sm font-bold text-kidville-ink">
        <input
          type="checkbox"
          className="h-5 w-5 accent-kidville-green"
          checked={acceso}
          disabled={inCorso}
          onChange={() => {
            setErrore(null)
            if (acceso) setConferma(true)
            else void salva(true)
          }}
        />
        {t('annunciSpunta')}
      </label>
      <p className={TESTO_SECONDARIO}>
        {acceso ? t('annunciAccesaAiuto') : t('annunciSpentaAiuto')}
        {acceso && typeof scheda.non_comunicare_annunci_il === 'string' && (
          <> {t('annunciDal', { data: date.dataLunga(scheda.non_comunicare_annunci_il) })}</>
        )}
      </p>
      {conferma && (
        <div role="group" aria-label={t('annunciTogliDomanda')} className="flex flex-col gap-2 rounded-card border border-kidville-line bg-kidville-white p-3">
          <p className="font-maven text-sm font-bold text-kidville-ink">{t('annunciTogliDomanda')}</p>
          <p className="font-maven text-xs text-kidville-sub">{t('annunciTogliDettaglio')}</p>
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" size="sm" disabled={inCorso} onClick={() => void salva(false)}>
              {t('annunciTogliConferma')}
            </Btn>
            <Btn variant="ghost" size="sm" disabled={inCorso} onClick={() => setConferma(false)}>
              {t('annulla')}
            </Btn>
          </div>
        </div>
      )}
      {errore !== null && (
        <p role="alert" className={MESSAGGIO_ERRORE}>
          {errore}
        </p>
      )}
    </section>
  )
}
