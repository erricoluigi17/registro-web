'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { api, chiama, url } from './chiamate'
import { Bottone } from './Bottone'
import { Conferma, Riuscito } from './Conferma'
import { dataLunga, oggiRoma, sommaGiorniCivili } from './date'
import { useAzione } from './useAzione'
import { useLettura } from './useLettura'
import type { Chiusura, RispostaRegole, TurnoEccezione } from './tipi'

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'
const GIORNI = [1, 2, 3, 4, 5, 6] as const

function Titolo({ id, children }: { id: string; children: React.ReactNode }) {
  return <h3 id={id} className="font-barlow text-[15px] font-extrabold uppercase tracking-[0.06em] text-kidville-ink">{children}</h3>
}
const Errore = ({ testo }: { testo: string | null }) => (testo ? <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{testo}</p> : null)

/**
 * Orari di sede, eccezioni per persona e chiusure. Le date di partenza si calcolano a ogni disegno (una pagina rimasta
 * aperta la notte non resta a ieri): il campo tiene solo ciò che l'utente ha scelto.
 */
export function SchedaOrari({ scuolaId }: { scuolaId: string }) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const oggi = oggiRoma()
  const domani = sommaGiorniCivili(oggi, 1)
  const indietro60 = sommaGiorniCivili(oggi, -60)
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))
  const turni = useLettura<{ turni: TurnoEccezione[]; persone: Array<{ utenteId: string; nome: string; cognome: string }> }>(url('turni', scuolaId))
  const chiusure = useLettura<{ chiusure: Chiusura[] }>(url('chiusure', scuolaId))
  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const nomeGiorno = (n: number) => t(`adminGiornoSettimana_${n}`)

  // Nuovo orario e turni personali valgono da domani; da oggi solo finché la sede non è mai stata accesa.
  const primoGiorno = regole.esito?.ok && !regole.esito.dati.regole.attivaDal ? oggi : domani
  const soloLettura = regole.esito?.ok === true && regole.esito.dati.puoModificare === false

  const [dal, setDal] = useState('')
  const [inizio, setInizio] = useState('08:00')
  const [fine, setFine] = useState('16:00')
  const [tolleranza, setTolleranza] = useState(10)
  const [giorni, setGiorni] = useState<number[]>([1, 2, 3, 4, 5])
  const orario = useAzione(regole.ricarica)

  const [utente, setUtente] = useState('')
  const [giornoSett, setGiornoSett] = useState(1)
  const [nonLavora, setNonLavora] = useState(false)
  const [eInizio, setEInizio] = useState('08:00')
  const [eFine, setEFine] = useState('16:00')
  const [eDal, setEDal] = useState('')
  const eccezione = useAzione(turni.ricarica)
  const [eliminaId, setEliminaId] = useState<string | null>(null)
  const sulleEcc = useAzione(async () => {
    setEliminaId(null)
    await turni.ricarica()
  })

  const [cDal, setCDal] = useState('')
  const [cAl, setCAl] = useState('')
  const [chiediChiusura, setChiediChiusura] = useState(false)
  const [togliId, setTogliId] = useState<string | null>(null)
  const chiusura = useAzione(async () => {
    setChiediChiusura(false)
    setTogliId(null)
    await chiusure.ricarica()
  })

  const elencoPersone = turni.esito?.ok ? turni.esito.dati.persone ?? [] : []
  const personaScelta = utente || elencoPersone[0]?.utenteId || ''
  const dalValore = dal || primoGiorno
  const eDalValore = eDal || primoGiorno
  const cDalValore = cDal || oggi
  const cAlValore = cAl || cDalValore
  const salvaChiusura = () => chiusura.esegui(() => chiama(api('chiusure'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId, dal: cDalValore, al: cAlValore } }))

  return (
    <div className="grid gap-6">
      <section className="grid gap-2" aria-labelledby="t-orario" onChange={orario.azzeraErrore}>
        <Titolo id="t-orario">{t('adminOrarioSede')}</Titolo>
        {regole.esito && !regole.esito.ok && <Errore testo={regole.esito.testo} />}
        <ul className="grid gap-1 font-maven text-[14px]">
          {regole.esito?.ok && regole.esito.dati.orari.map((o) => (
            <li key={o.id}>{t('adminOrarioRiga', { dal: dataLunga(o.dal, locale), inizio: o.inizio.slice(0, 5), fine: o.fine.slice(0, 5), giorni: o.giorni.map(nomeGiorno).join(', '), minuti: o.tolleranzaMin })}</li>
          ))}
        </ul>
        {soloLettura ? (
          <p className="font-maven text-[13px] text-kidville-sub">{t('adminSoloLettura')}</p>
        ) : (
          <>
            <p className="font-maven text-[13px] text-kidville-sub">{t('adminOrarioAiuto')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={primoGiorno} className={CAMPO} value={dalValore} onChange={(e) => setDal(e.target.value)} /></label>
              <label className="font-maven text-[14px]">{t('adminTolleranza')}<input type="number" min={1} max={60} className={CAMPO} value={tolleranza} onChange={(e) => setTolleranza(Number(e.target.value))} /></label>
              <label className="font-maven text-[14px]">{t('adminInizio')}<input type="time" className={CAMPO} value={inizio} onChange={(e) => setInizio(e.target.value)} /></label>
              <label className="font-maven text-[14px]">{t('adminFine')}<input type="time" className={CAMPO} value={fine} onChange={(e) => setFine(e.target.value)} /></label>
            </div>
            <fieldset className="flex flex-wrap gap-3">
              <legend className="font-maven text-[14px]">{t('adminGiorniLavoro')}</legend>
              {GIORNI.map((g) => (
                <label key={g} className="flex min-h-[44px] items-center gap-2 font-maven text-[14px]">
                  <input type="checkbox" className="h-5 w-5" checked={giorni.includes(g)} onChange={(e) => setGiorni(e.target.checked ? [...giorni, g].sort() : giorni.filter((x) => x !== g))} />
                  {nomeGiorno(g)}
                </label>
              ))}
            </fieldset>
            <Bottone aria-disabled={orario.inVolo || giorni.length === 0} onClick={() => {
              if (giorni.length === 0) return
              void orario.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, orario: { dal: dalValore, inizio, fine, giorni, tolleranza_min: tolleranza } } }))
            }}>{orario.fase === 'invio' ? t('adminInvio') : t('adminSalva')}</Bottone>
            <Errore testo={orario.errore} />
            <Riuscito vero={orario.riuscita} testo={t('adminSalvato')} />
          </>
        )}
      </section>

      <section className="grid gap-2" aria-labelledby="t-ecc" onChange={() => { eccezione.azzeraErrore(); sulleEcc.azzeraErrore() }}>
        <Titolo id="t-ecc">{t('adminEccezioni')}</Titolo>
        {turni.esito && !turni.esito.ok && <Errore testo={turni.esito.testo} />}
        <ul className="grid gap-2">
          {turni.esito?.ok && turni.esito.dati.turni.filter((x) => !x.al || x.al >= oggi).map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-kidville-white px-4 py-2 font-maven text-[14px]">
              <span>{x.cognome} {x.nome} · {nomeGiorno(x.giornoSettimana)} · {x.inizio ? `${x.inizio.slice(0, 5)}–${(x.fine ?? '').slice(0, 5)}` : t('adminNonLavora')} · {t('adminDalData', { dal: dataLunga(x.dal, locale) })}</span>
              {x.al ? (
                <span className="font-maven text-[13px] text-kidville-sub">{t('adminEccezioneFinoAl', { al: dataLunga(x.al, locale) })}</span>
              ) : x.dal > oggi ? (
                eliminaId !== x.id && <Bottone size="sm" variant="secondary" aria-disabled={sulleEcc.inVolo} onClick={() => setEliminaId(x.id)}>{t('adminEliminaEccezione')}</Bottone>
              ) : (
                <Bottone size="sm" variant="secondary" aria-disabled={sulleEcc.inVolo} onClick={() => void sulleEcc.esegui(() => chiama(api('turni'), { ...opz, metodo: 'PATCH', corpo: { scuola_id: scuolaId, id: x.id, al: oggi } }))}>{t('adminChiudiEccezione')}</Bottone>
              )}
              {eliminaId === x.id && (
                <div className="basis-full">
                  <Conferma testo={t('adminEliminaEccezioneAvviso')} si={sulleEcc.fase === 'invio' ? t('adminInvio') : t('adminEliminaConferma')} no={t('adminIndietro')} pericolo inVolo={sulleEcc.inVolo}
                    onNo={() => setEliminaId(null)} onSi={() => void sulleEcc.esegui(() => chiama(url('turni', scuolaId, { id: x.id }), { ...opz, metodo: 'DELETE' }))} />
                </div>
              )}
            </li>
          ))}
        </ul>
        <Errore testo={sulleEcc.errore} />
        <Riuscito vero={sulleEcc.riuscita} testo={t('adminSalvato')} />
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
          <label className="flex min-h-[44px] items-center gap-2 font-maven text-[14px] sm:col-span-2"><input type="checkbox" className="h-5 w-5" checked={nonLavora} onChange={(e) => setNonLavora(e.target.checked)} />{t('adminNonLavora')}</label>
          {!nonLavora && (
            <>
              <label className="font-maven text-[14px]">{t('adminInizio')}<input type="time" className={CAMPO} value={eInizio} onChange={(e) => setEInizio(e.target.value)} /></label>
              <label className="font-maven text-[14px]">{t('adminFine')}<input type="time" className={CAMPO} value={eFine} onChange={(e) => setEFine(e.target.value)} /></label>
            </>
          )}
          <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={primoGiorno} className={CAMPO} value={eDalValore} onChange={(e) => setEDal(e.target.value)} /></label>
        </div>
        <Bottone aria-disabled={eccezione.inVolo || !personaScelta} onClick={() => {
          if (!personaScelta) return
          void eccezione.esegui(() => chiama(api('turni'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: personaScelta, giorno_settimana: giornoSett, dal: eDalValore, ...(nonLavora ? {} : { inizio: eInizio, fine: eFine }) } }))
        }}>{eccezione.fase === 'invio' ? t('adminInvio') : t('adminAggiungiEccezione')}</Bottone>
        <Errore testo={eccezione.errore} />
        <Riuscito vero={eccezione.riuscita} testo={t('adminSalvato')} />
      </section>

      <section className="grid gap-2" aria-labelledby="t-chiusure" onChange={chiusura.azzeraErrore}>
        <Titolo id="t-chiusure">{t('adminChiusure')}</Titolo>
        {chiusure.esito && !chiusure.esito.ok && <Errore testo={chiusure.esito.testo} />}
        <ul className="grid gap-2">
          {chiusure.esito?.ok && chiusure.esito.dati.chiusure.map((c) => (
            <li key={c.id} className="grid gap-2 rounded-card bg-kidville-white px-4 py-2 font-maven text-[14px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{t('adminChiusuraRiga', { dal: dataLunga(c.dal, locale), al: dataLunga(c.al, locale) })}</span>
                {c.dal >= indietro60 && togliId !== c.id && (
                  <Bottone size="sm" variant="secondary" onClick={() => setTogliId(c.id)}>{t('adminAnnullaChiusura')}</Bottone>
                )}
              </div>
              {togliId === c.id && (
                <Conferma testo={t('adminAnnullaChiusuraAvviso')} si={chiusura.fase === 'invio' ? t('adminInvio') : t('adminAnnullaChiusuraConferma')} no={t('adminIndietro')} pericolo inVolo={chiusura.inVolo}
                  onNo={() => setTogliId(null)} onSi={() => void chiusura.esegui(() => chiama(url('chiusure', scuolaId, { id: c.id }), { ...opz, metodo: 'DELETE' }))} />
              )}
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="font-maven text-[14px]">{t('adminDal')}<input type="date" min={indietro60} className={CAMPO} value={cDalValore} onChange={(e) => setCDal(e.target.value)} /></label>
          <label className="font-maven text-[14px]">{t('adminAl')}<input type="date" min={indietro60} className={CAMPO} value={cAlValore} onChange={(e) => setCAl(e.target.value)} /></label>
        </div>
        {chiediChiusura ? (
          <Conferma testo={t('adminChiusuraPassataAvviso')} si={chiusura.fase === 'invio' ? t('adminInvio') : t('adminAggiungiChiusura')} no={t('adminIndietro')} inVolo={chiusura.inVolo} onNo={() => setChiediChiusura(false)} onSi={() => void salvaChiusura()} />
        ) : (
          <Bottone aria-disabled={chiusura.inVolo} onClick={() => (cDalValore < oggi ? setChiediChiusura(true) : void salvaChiusura())}>{chiusura.fase === 'invio' ? t('adminInvio') : t('adminAggiungiChiusura')}</Bottone>
        )}
        <Errore testo={chiusura.errore} />
        <Riuscito vero={chiusura.riuscita} testo={t('adminSalvato')} />
      </section>
    </div>
  )
}
