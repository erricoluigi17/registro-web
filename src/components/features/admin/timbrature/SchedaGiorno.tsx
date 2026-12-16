'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { oraCivile } from '@/lib/format/confini-giorno'
import { Bottone } from './Bottone'
import { url } from './chiamate'
import { dataLunga, giornoDi, oggiRoma, sommaGiorniCivili } from './date'
import { useLettura } from './useLettura'
import { pesoStato, RigaPersona } from './RigaPersona'
import type { RispostaGiorno } from './tipi'

/**
 * Il giorno: in alto i numeri che servono alle 8:15, poi chi richiede un'azione, in fondo chi è puntuale.
 * L'ordine si fissa alla prima lettura del giorno (e a ogni apertura da notifica): una rilettura di sfondo o una decisione
 * appena presa non sposta le righe sotto le dita di chi le sta usando.
 */
export function SchedaGiorno({
  scuolaId,
  giorno,
  onGiorno,
  giro,
  apertura,
  eraAccesa,
}: {
  scuolaId: string
  giorno: string
  onGiorno: (g: string) => void
  /** Cambia quando la pagina chiede una rilettura (ritorno in primo piano, notifica). */
  giro: number
  /** Cambia a ogni apertura da notifica: riparte l'ordine. */
  apertura: number
  /** La sede è stata accesa almeno una volta: se ora è spenta lo si dice diversamente da «mai accese». */
  eraAccesa: boolean
}) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const oggi = oggiRoma()
  const { esito, ricarica } = useLettura<RispostaGiorno>(url('giorno', scuolaId, { giorno }), giro)
  const chiave = `${scuolaId}|${giorno}|${apertura}`
  const [fissi, setFissi] = useState<{ chiave: string; pesi: Record<string, number> }>({ chiave, pesi: {} })

  // Si fissa il peso di ciascuna persona la prima volta che la si vede in questo giorno (stato adattato durante il render).
  if (esito?.ok) {
    const base = fissi.chiave === chiave ? fissi.pesi : {}
    const nuovi = esito.dati.persone.filter((p) => base[p.utenteId] === undefined)
    if (fissi.chiave !== chiave || nuovi.length > 0) {
      const pesi = { ...base }
      for (const p of nuovi) pesi[p.utenteId] = pesoStato(p.stato)
      setFissi({ chiave, pesi })
    }
  }

  const navigazione = (
    <div className="flex flex-wrap items-center gap-3">
      <Bottone size="sm" variant="secondary" aria-label={t('adminGiornoPrima')} onClick={() => onGiorno(sommaGiorniCivili(giorno, -1))}><ChevronLeft aria-hidden className="h-5 w-5" /></Bottone>
      <input
        type="date"
        aria-label={t('adminGiornoData')}
        value={giorno}
        onChange={(e) => e.target.value && onGiorno(e.target.value)}
        className="min-h-[44px] rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px]"
      />
      <Bottone size="sm" variant="secondary" aria-label={t('adminGiornoDopo')} onClick={() => onGiorno(sommaGiorniCivili(giorno, 1))}><ChevronRight aria-hidden className="h-5 w-5" /></Bottone>
      {giorno !== oggi && <Bottone size="sm" onClick={() => onGiorno(oggi)}>{t('adminOggi')}</Bottone>}
    </div>
  )

  if (!esito) return <div className="grid gap-3">{navigazione}<p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p></div>
  if (!esito.ok) {
    return (
      <div className="grid gap-3">
        {navigazione}
        <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{esito.testo}</p>
        <Bottone size="sm" onClick={() => void ricarica()}>{t('adminRiprova')}</Bottone>
      </div>
    )
  }
  const d = esito.dati
  // Una sede spenta mostra ancora i giorni fino allo spegnimento: il messaggio compare solo se non c'è niente da vedere.
  if (!d.attiva && d.persone.length === 0) {
    return <div className="grid gap-3">{navigazione}<p className="font-maven text-[15px]">{t(eraAccesa ? 'adminSedeSpentaDopoAccesa' : 'adminSedeSpenta')}</p></div>
  }

  const pesi = fissi.chiave === chiave ? fissi.pesi : {}
  const nonTimbrato = d.persone.filter((p) => p.stato === 'non_timbrato').length
  const ordinate = [...d.persone].sort((a, b) => (pesi[a.utenteId] ?? pesoStato(a.stato)) - (pesi[b.utenteId] ?? pesoStato(b.stato)) || a.cognome.localeCompare(b.cognome, 'it'))
  const visto = d.schermo.vistoIl
  const lineaSchermo = !d.schermo.abbinato
    ? t('adminGiornoSchermoNessuno')
    : visto
      ? t('adminGiornoSchermoVisto', { quando: giornoDi(visto) === oggi ? t('adminAlleOre', { ora: oraCivile(visto) }) : t('adminIlGiornoAlleOre', { data: dataLunga(giornoDi(visto), locale), ora: oraCivile(visto) }) })
      : t('adminSchermoAbbinatoMaiVisto')

  return (
    <div className="grid gap-3">
      {navigazione}
      {!d.attiva && <p role="note" className="rounded-xl bg-kidville-neutral-soft px-3 py-2 font-maven text-[14px]">{t('adminGiorniFinoSpegnimento')}</p>}
      {d.inProva && <p role="note" className="rounded-xl bg-kidville-yellow-soft px-3 py-2 font-maven text-[14px] text-kidville-ink">{t('adminProvaAvviso')}</p>}
      {d.chiusura && <p role="note" className="rounded-xl bg-kidville-neutral-soft px-3 py-2 font-maven text-[14px]">{t('adminChiusuraAvviso', { dal: dataLunga(d.chiusura.dal, locale), al: dataLunga(d.chiusura.al, locale) })}</p>}
      <div className="grid grid-cols-2 gap-3" aria-live="polite">
        <div className="rounded-card bg-kidville-white px-4 py-3">
          <div className="font-barlow text-[30px] font-black leading-none">{nonTimbrato}</div>
          <div className="mt-1 font-maven text-[13px]">{t(giorno === oggi ? 'adminContaNonTimbrate' : 'adminContaNonTimbratePassato', { n: nonTimbrato })}</div>
        </div>
        <div className="rounded-card bg-kidville-white px-4 py-3">
          <div className="font-barlow text-[30px] font-black leading-none">{d.daDecidere}</div>
          <div className="mt-1 font-maven text-[13px]">{t('adminContaDaDecidere', { n: d.daDecidere })}</div>
        </div>
      </div>
      <p className="font-maven text-[13px] text-kidville-sub">{lineaSchermo}</p>
      {ordinate.length === 0 ? (
        <p className="font-maven text-[15px]">{t('adminGiornoVuoto')}</p>
      ) : (
        <ul className="grid gap-2">
          {ordinate.map((p) => (
            <RigaPersona key={p.utenteId} persona={p} giorno={giorno} oggi={oggi} scuolaId={scuolaId} onAggiorna={ricarica} />
          ))}
        </ul>
      )}
    </div>
  )
}
