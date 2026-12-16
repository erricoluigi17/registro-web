'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Btn } from '@/components/ui/Btn'
import { dataCivile } from '@/i18n/config'
import { api, chiama, url } from './chiamate'
import { sommaGiorniCivili } from './date'
import { useAzione } from './useAzione'
import { useLettura } from './useLettura'
import type { Chiusura, RispostaRegole, TurnoEccezione } from './tipi'

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'
const GIORNI = [1, 2, 3, 4, 5, 6] as const

function Titolo({ children }: { children: React.ReactNode }) {
  return <h3 className="font-barlow text-[15px] font-extrabold uppercase tracking-[0.06em] text-kidville-ink">{children}</h3>
}

/** Orari di sede, eccezioni per persona e chiusure. Le eccezioni si chiudono, non si cancellano: il passato resta com'era. */
export function SchedaOrari({ scuolaId }: { scuolaId: string }) {
  const t = useTranslations('timbrature')
  const oggi = dataCivile()
  const domani = sommaGiorniCivili(oggi, 1)
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))
  const turni = useLettura<{ turni: TurnoEccezione[]; persone: Array<{ utenteId: string; nome: string; cognome: string }> }>(url('turni', scuolaId))
  const chiusure = useLettura<{ chiusure: Chiusura[] }>(url('chiusure', scuolaId))
  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const nomeGiorno = (n: number) => t(`adminGiornoSettimana_${n}`)

  // Orario di sede: nuovo orario e turni personali valgono da domani, da oggi solo se la sede non è mai stata accesa.
  const [dal, setDal] = useState(domani)
  const [inizio, setInizio] = useState('08:00')
  const [fine, setFine] = useState('16:00')
  const [tolleranza, setTolleranza] = useState(10)
  const [giorni, setGiorni] = useState<number[]>([1, 2, 3, 4, 5])
  const orario = useAzione(regole.ricarica)

  // Eccezione
  const [utente, setUtente] = useState('')
  const [giornoSett, setGiornoSett] = useState(1)
  const [nonLavora, setNonLavora] = useState(false)
  const [eInizio, setEInizio] = useState('08:00')
  const [eFine, setEFine] = useState('16:00')
  const [eDal, setEDal] = useState(domani)
  const eccezione = useAzione(turni.ricarica)
  const chiudiEcc = useAzione(turni.ricarica)

  // Chiusure
  const [cDal, setCDal] = useState(oggi)
  const [cAl, setCAl] = useState(oggi)
  const chiusura = useAzione(chiusure.ricarica)

  const primoGiorno = regole.esito?.ok && !regole.esito.dati.regole.attivaDal ? oggi : domani
  const primoChiusura = sommaGiorniCivili(oggi, -60)
  const elencoPersone = turni.esito?.ok ? turni.esito.dati.persone ?? [] : []
  const soloLettura = regole.esito?.ok === true && regole.esito.dati.puoModificare === false
  const personaScelta = utente || elencoPersone[0]?.utenteId || ''

  return (
    <div className="grid gap-6">
      <section className="grid gap-2" aria-labelledby="t-orario">
        <Titolo><span id="t-orario">{t('adminOrarioSede')}</span></Titolo>
        {regole.esito && !regole.esito.ok && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{regole.esito.testo}</p>}
        <ul className="grid gap-1 font-maven text-[14px]">
          {regole.esito?.ok && regole.esito.dati.orari.map((o) => (
            <li key={o.id}>{t('adminOrarioRiga', { dal: o.dal, inizio: o.inizio.slice(0, 5), fine: o.fine.slice(0, 5), giorni: o.giorni.map(nomeGiorno).join(', '), minuti: o.tolleranzaMin })}</li>
          ))}
        </ul>
        {soloLettura ? <p className="font-maven text-[13px] text-kidville-sub">{t('adminSoloLettura')}</p> : (
          <>
        <p className="font-maven text-[13px] text-kidville-sub">{t('adminOrarioAiuto')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={primoGiorno} className={CAMPO} value={dal} onChange={(e) => setDal(e.target.value)} /></label>
          <label className="font-maven text-[14px]">{t('adminTolleranza')}<input type="number" min={1} max={60} className={CAMPO} value={tolleranza} onChange={(e) => setTolleranza(Number(e.target.value))} /></label>
          <label className="font-maven text-[14px]">{t('adminInizio')}<input type="time" className={CAMPO} value={inizio} onChange={(e) => setInizio(e.target.value)} /></label>
          <label className="font-maven text-[14px]">{t('adminFine')}<input type="time" className={CAMPO} value={fine} onChange={(e) => setFine(e.target.value)} /></label>
        </div>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="font-maven text-[14px]">{t('adminGiorniLavoro')}</legend>
          {GIORNI.map((g) => (
            <label key={g} className="flex min-h-[44px] items-center gap-2 font-maven text-[14px]">
              <input type="checkbox" checked={giorni.includes(g)} onChange={(e) => setGiorni(e.target.checked ? [...giorni, g].sort() : giorni.filter((x) => x !== g))} />
              {nomeGiorno(g)}
            </label>
          ))}
        </fieldset>
        <Btn aria-disabled={orario.inVolo || giorni.length === 0} onClick={() => {
          if (giorni.length === 0) return
          void orario.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, orario: { dal, inizio, fine, giorni, tolleranza_min: tolleranza } } }))
        }}>{t('adminSalva')}</Btn>
        {orario.errore && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{orario.errore}</p>}
          </>
        )}
      </section>

      <section className="grid gap-2" aria-labelledby="t-ecc">
        <Titolo><span id="t-ecc">{t('adminEccezioni')}</span></Titolo>
        {turni.esito && !turni.esito.ok && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{turni.esito.testo}</p>}
        <ul className="grid gap-2">
          {turni.esito?.ok && turni.esito.dati.turni.filter((x) => !x.al || x.al >= oggi).map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-kidville-white px-4 py-2 font-maven text-[14px]">
              <span>{x.cognome} {x.nome} · {nomeGiorno(x.giornoSettimana)} · {x.inizio ? `${x.inizio.slice(0, 5)}–${(x.fine ?? '').slice(0, 5)}` : t('adminNonLavora')} · {t('adminDalData', { dal: x.dal })}</span>
              <Btn size="sm" variant="secondary" aria-disabled={chiudiEcc.inVolo} onClick={() => void chiudiEcc.esegui(() => chiama(api('turni'), { ...opz, metodo: 'PATCH', corpo: { scuola_id: scuolaId, id: x.id, al: sommaGiorniCivili(oggi, -1) } }))}>{t('adminChiudiEccezione')}</Btn>
            </li>
          ))}
        </ul>
        {chiudiEcc.errore && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{chiudiEcc.errore}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="font-maven text-[14px]">{t('adminPersona')}
            <select className={CAMPO} value={personaScelta} onChange={(e) => setUtente(e.target.value)}>
              {elencoPersone.map((p) => <option key={p.utenteId} value={p.utenteId}>{p.cognome} {p.nome}</option>)}
            </select>
          </label>
          <label className="font-maven text-[14px]">{t('adminGiornoSettimana')}
            <select className={CAMPO} value={giornoSett} onChange={(e) => setGiornoSett(Number(e.target.value))}>
              {GIORNI.map((g) => <option key={g} value={g}>{nomeGiorno(g)}</option>)}
            </select>
          </label>
          <label className="flex min-h-[44px] items-center gap-2 font-maven text-[14px] sm:col-span-2"><input type="checkbox" checked={nonLavora} onChange={(e) => setNonLavora(e.target.checked)} />{t('adminNonLavora')}</label>
          {!nonLavora && (
            <>
              <label className="font-maven text-[14px]">{t('adminInizio')}<input type="time" className={CAMPO} value={eInizio} onChange={(e) => setEInizio(e.target.value)} /></label>
              <label className="font-maven text-[14px]">{t('adminFine')}<input type="time" className={CAMPO} value={eFine} onChange={(e) => setEFine(e.target.value)} /></label>
            </>
          )}
          <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={primoGiorno} className={CAMPO} value={eDal} onChange={(e) => setEDal(e.target.value)} /></label>
        </div>
        <Btn aria-disabled={eccezione.inVolo || !personaScelta} onClick={() => {
          if (!personaScelta) return
          void eccezione.esegui(() => chiama(api('turni'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: personaScelta, giorno_settimana: giornoSett, dal: eDal, ...(nonLavora ? {} : { inizio: eInizio, fine: eFine }) } }))
        }}>{t('adminAggiungiEccezione')}</Btn>
        {eccezione.errore && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{eccezione.errore}</p>}
      </section>

      <section className="grid gap-2" aria-labelledby="t-chiusure">
        <Titolo><span id="t-chiusure">{t('adminChiusure')}</span></Titolo>
        {chiusure.esito && !chiusure.esito.ok && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{chiusure.esito.testo}</p>}
        <ul className="grid gap-2">
          {chiusure.esito?.ok && chiusure.esito.dati.chiusure.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-kidville-white px-4 py-2 font-maven text-[14px]">
              <span>{t('adminChiusuraRiga', { dal: c.dal, al: c.al })}</span>
              <Btn size="sm" variant="secondary" aria-disabled={chiusura.inVolo} onClick={() => void chiusura.esegui(() => chiama(url('chiusure', scuolaId, { id: c.id }), { ...opz, metodo: 'DELETE' }))}>{t('adminAnnullaChiusura')}</Btn>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={primoChiusura} className={CAMPO} value={cDal} onChange={(e) => setCDal(e.target.value)} /></label>
          <label className="font-maven text-[14px]">{t('adminAl')}<input type="date" min={primoChiusura} className={CAMPO} value={cAl} onChange={(e) => setCAl(e.target.value)} /></label>
        </div>
        <Btn aria-disabled={chiusura.inVolo} onClick={() => void chiusura.esegui(() => chiama(api('chiusure'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId, dal: cDal, al: cAl } }))}>{t('adminAggiungiChiusura')}</Btn>
        {chiusura.errore && <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{chiusura.errore}</p>}
      </section>
    </div>
  )
}
