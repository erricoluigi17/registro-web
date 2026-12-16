'use client'

import { useTranslations } from 'next-intl'
import { Btn } from '@/components/ui/Btn'
import { sommaGiorniCivili } from './date'
import { url } from './chiamate'
import { usaLettura } from './usaLettura'
import { pesoStato, RigaPersona } from './RigaPersona'
import type { RispostaGiorno } from './tipi'

/** Il giorno: in alto i numeri che servono alle 8:15, poi chi richiede un'azione, in fondo chi è puntuale. */
export function SchedaGiorno({ scuolaId, giorno, onGiorno }: { scuolaId: string; giorno: string; onGiorno: (g: string) => void }) {
  const t = useTranslations('timbrature')
  const { esito, ricarica } = usaLettura<RispostaGiorno>(url('giorno', scuolaId, { giorno }))

  const navigazione = (
    <div className="flex flex-wrap items-center gap-2">
      <Btn size="sm" variant="secondary" onClick={() => onGiorno(sommaGiorniCivili(giorno, -1))}>{t('adminGiornoPrima')}</Btn>
      <input
        type="date"
        aria-label={t('adminGiornoData')}
        value={giorno}
        onChange={(e) => e.target.value && onGiorno(e.target.value)}
        className="min-h-[44px] rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px]"
      />
      <Btn size="sm" variant="secondary" onClick={() => onGiorno(sommaGiorniCivili(giorno, 1))}>{t('adminGiornoDopo')}</Btn>
    </div>
  )

  if (!esito) return <div className="grid gap-3">{navigazione}<p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p></div>
  if (!esito.ok) {
    return (
      <div className="grid gap-3">
        {navigazione}
        <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{esito.testo}</p>
        <Btn size="sm" onClick={ricarica}>{t('adminRiprova')}</Btn>
      </div>
    )
  }
  const d = esito.dati
  if (!d.attiva) return <div className="grid gap-3">{navigazione}<p className="font-maven text-[15px]">{t('adminSedeSpenta')}</p></div>

  const nonTimbrato = d.persone.filter((p) => p.stato === 'non_timbrato' || p.stato === 'in_attesa').length
  const ordinate = [...d.persone].sort((a, b) => pesoStato(a.stato) - pesoStato(b.stato) || a.cognome.localeCompare(b.cognome, 'it'))

  return (
    <div className="grid gap-3">
      {navigazione}
      {d.inProva && <p role="note" className="rounded-xl bg-kidville-yellow-soft px-3 py-2 font-maven text-[14px] text-kidville-ink">{t('adminProvaAvviso')}</p>}
      {d.chiusura && <p role="note" className="rounded-xl bg-kidville-neutral-soft px-3 py-2 font-maven text-[14px]">{t('adminChiusuraAvviso', { dal: d.chiusura.dal, al: d.chiusura.al })}</p>}
      <div className="grid grid-cols-2 gap-3" aria-live="polite">
        <div className="rounded-card bg-kidville-white px-4 py-3">
          <div className="font-barlow text-[30px] font-black leading-none">{nonTimbrato}</div>
          <div className="mt-1 font-maven text-[13px]">{t('adminContaNonTimbrate', { n: nonTimbrato })}</div>
        </div>
        <div className="rounded-card bg-kidville-white px-4 py-3">
          <div className="font-barlow text-[30px] font-black leading-none">{d.daDecidere}</div>
          <div className="mt-1 font-maven text-[13px]">{t('adminContaDaDecidere', { n: d.daDecidere })}</div>
        </div>
      </div>
      {ordinate.length === 0 ? (
        <p className="font-maven text-[15px]">{t('adminGiornoVuoto')}</p>
      ) : (
        <ul className="grid gap-2">
          {ordinate.map((p) => (
            <RigaPersona key={p.utenteId} persona={p} giorno={giorno} scuolaId={scuolaId} onAggiorna={ricarica} />
          ))}
        </ul>
      )}
    </div>
  )
}
