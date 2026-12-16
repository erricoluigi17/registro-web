'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { meseCivile } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { fileConsegnato, scaricaDocumento } from '@/lib/native/scarica'
import { Bottone } from './Bottone'
import { url } from './chiamate'
import { dataCorta, sommaMesi } from './date'
import { useLettura } from './useLettura'
import type { PersonaMese, RispostaMese } from './tipi'

const TOTALI: Array<[keyof PersonaMese['riepilogo'], string]> = [
  ['ritardiNonComunicati', 'adminTotRitardiNonComunicati'],
  ['minutiNonComunicati', 'adminTotMinutiNonComunicati'],
  ['ritardiComunicati', 'adminTotRitardiComunicati'],
  ['minutiComunicati', 'adminTotMinutiComunicati'],
  ['daDecidere', 'adminTotDaDecidere'],
  ['assenze', 'adminTotAssenze'],
  ['nonTimbrate', 'adminTotNonTimbrate'],
]

/** Il quadro del mese, solo per il responsabile: una scheda per persona su telefono, righe di tabella su schermo largo. */
export function SchedaQuadro({ scuolaId, eraAccesa = false }: { scuolaId: string; eraAccesa?: boolean }) {
  const t = useTranslations('timbrature')
  const [mese, setMese] = useState(meseCivile())
  const [erroreExcel, setErroreExcel] = useState<string | null>(null)
  const [scarico, setScarico] = useState(false)
  const [aperta, setAperta] = useState<string | null>(null)
  const { esito, ricarica } = useLettura<RispostaMese>(url('mese', scuolaId, { mese }))
  const excel = url('esporta', scuolaId, { mese })

  // Il file passa dall'helper unico (come gli altri export della segreteria): sul telefono nativo un'ancora su un blob non scarica niente.
  const scarica = async () => {
    if (scarico) return
    setScarico(true)
    setErroreExcel(null)
    try {
      const esito = await scaricaDocumento({
        sorgente: excel,
        nomeFile: `timbrature-${mese}.xlsx`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        etichetta: 'timbrature-mese',
      })
      if (!fileConsegnato(esito)) setErroreExcel(t('adminExcelErrore'))
    } catch (err) {
      logClient({ livello: 'error', evento: 'js', messaggio: 'admin-timbrature-excel', campi: { tipo: nomeErrore(err) } })
      setErroreExcel(t('adminExcelErrore'))
    } finally {
      setScarico(false)
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Bottone size="sm" variant="secondary" aria-label={t('adminMesePrima')} onClick={() => setMese(sommaMesi(mese, -1))}><ChevronLeft aria-hidden className="h-5 w-5" /></Bottone>
        <input type="month" aria-label={t('adminMese')} value={mese} onChange={(e) => e.target.value && setMese(e.target.value)}
          className="min-h-[44px] rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px]" />
        <Bottone size="sm" variant="secondary" aria-label={t('adminMeseDopo')} onClick={() => setMese(sommaMesi(mese, 1))}><ChevronRight aria-hidden className="h-5 w-5" /></Bottone>
        <Bottone aria-disabled={scarico} onClick={() => void scarica()}>{scarico ? t('adminAttendi') : t('adminScaricaExcel')}</Bottone>
      </div>
      {erroreExcel && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{erroreExcel}</p>}
      {!esito && <p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p>}
      {esito && !esito.ok && (
        <div className="grid gap-2"><p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{esito.testo}</p><Bottone size="sm" onClick={() => void ricarica()}>{t('adminRiprova')}</Bottone></div>
      )}
      {esito?.ok && !esito.dati.attiva && <p className="font-maven text-[15px]">{t(eraAccesa ? 'adminSedeSpentaDopoAccesa' : 'adminSedeSpenta')}</p>}
      {esito?.ok && esito.dati.attiva && esito.dati.persone.length === 0 && <p className="font-maven text-[15px]">{t('adminQuadroVuoto')}</p>}
      {esito?.ok && esito.dati.persone.length > 0 && (
        <table className="block w-full border-separate border-spacing-y-2 md:table">
          <thead className="sr-only md:not-sr-only md:table-header-group">
            <tr className="md:table-row">
              <th scope="col" className="px-2 text-left font-barlow text-[12px] uppercase">{t('adminPersona')}</th>
              {TOTALI.map(([k, c]) => <th key={k} scope="col" className="px-2 text-right font-barlow text-[12px] uppercase">{t(c)}</th>)}
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {esito.dati.persone.map((p) => (
              <PersonaRiga key={p.utenteId} p={p} aperta={aperta === p.utenteId} onApri={() => setAperta(aperta === p.utenteId ? null : p.utenteId)} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function PersonaRiga({ p, aperta, onApri }: { p: PersonaMese; aperta: boolean; onApri: () => void }) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  return (
    <>
      <tr className="mb-2 block rounded-card bg-kidville-white p-3 md:table-row">
        <th scope="row" className="block text-left md:table-cell md:px-2">
          <button type="button" aria-expanded={aperta} onClick={onApri} className="min-h-[44px] text-left font-barlow text-[16px] font-extrabold text-kidville-ink">
            {p.cognome} {p.nome}
          </button>
        </th>
        {TOTALI.map(([k, c]) => (
          <td key={k} className="flex justify-between font-maven text-[14px] md:table-cell md:px-2 md:text-right">
            <span className="md:hidden">{t(c)}</span>
            <span>{p.riepilogo[k]}</span>
          </td>
        ))}
      </tr>
      {aperta && (
        <tr className="block md:table-row">
          <td colSpan={TOTALI.length + 1} className="block rounded-card bg-kidville-white p-3 md:table-cell">
            <ul className="grid gap-1 font-maven text-[13.5px]">
              {p.giornate.map((g) => (
                <li key={g.giorno}>
                  {dataCorta(g.giorno, locale)} · {t(`adminStato_${g.stato}`, { minuti: g.minutiRitardo })}
                  {g.inProva ? ` · ${t('adminProvaNonConta')}` : ''}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  )
}
