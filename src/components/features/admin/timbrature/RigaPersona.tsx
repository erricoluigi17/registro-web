'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { oraCivile } from '@/lib/format/confini-giorno'
import { api, chiama, url } from './chiamate'
import { Bottone } from './Bottone'
import { Conferma } from './Conferma'
import { dataLunga, giornoDi, sommaGiorniCivili } from './date'
import { useAzione } from './useAzione'
import type { PersonaGiorno } from './tipi'

const MOTIVI = ['dimenticata', 'telefono_non_disponibile', 'senza_rete', 'schermo_spento', 'errore_di_timbratura'] as const
type Motivo = (typeof MOTIVI)[number]
type Pannello = 'menu' | 'manuale' | 'concordata' | 'annulla' | 'correggi' | 'assente' | 'togli' | 'rientrata' | null

/** Chi richiede un'azione sta in alto: ritardo da decidere, poi non timbrato; chi è puntuale sta in fondo. */
export function pesoStato(s: PersonaGiorno['stato']): number {
  switch (s) {
    case 'ritardo_da_decidere': return 0
    case 'non_timbrato': return 1
    case 'in_attesa': return 2
    case 'ritardo_non_comunicato': return 3
    case 'ritardo_comunicato': return 4
    case 'assente': return 5
    case 'riposo': return 6
    default: return 7
  }
}

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'

export function RigaPersona({
  persona: p,
  giorno,
  oggi,
  scuolaId,
  onAggiorna,
}: {
  persona: PersonaGiorno
  giorno: string
  oggi: string
  scuolaId: string
  /** Rilegge il giorno dal server; si compie quando la risposta è arrivata. */
  onAggiorna: () => Promise<void>
}) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const [pannello, setPannello] = useState<Pannello>(null)
  const [dettagli, setDettagli] = useState(false)
  const [ora, setOra] = useState('')
  const [verso, setVerso] = useState<'entrata' | 'uscita'>('entrata')
  const [motivo, setMotivo] = useState<Motivo>('dimenticata')
  const [scelta, setScelta] = useState('')
  const [cosa, setCosa] = useState('')
  const [annuncio, setAnnuncio] = useState('')
  const pannelloRef = useRef<HTMLDivElement>(null)
  const altreRef = useRef<HTMLDivElement>(null)
  const rigaRef = useRef<HTMLLIElement>(null)
  // Il fuoco va restituito dopo un'azione: finché la riga si rilegge i pulsanti non ci sono, quindi si aspetta il riposo.
  const eraAperto = useRef(false)
  const [restituisci, setRestituisci] = useState(0)
  const { esegui, fase, inVolo, errore, codice, azzeraErrore } = useAzione(
    async () => {
      setPannello(null)
      await onAggiorna()
    },
    onAggiorna,
  )

  // Il fuoco entra nel pannello che si apre e, alla chiusura, torna al pulsante «Altre azioni».
  // Il fuoco entra nel pannello SOLO quando si apre (o cambia): un errore o il tocco su «Salva» non lo sposta.
  useEffect(() => {
    if (!pannello) return
    eraAperto.current = true
    pannelloRef.current?.querySelector<HTMLElement>('input, select, button')?.focus()
  }, [pannello])
  // Una rilettura (anche dopo un 409) toglie i pulsanti: il fuoco, se era qui dentro, va restituito alla riga.
  const fuocoDentro = useRef(false)
  useEffect(() => {
    // Durante l'invio il pulsante c'è ancora e ha il fuoco: lo si ricorda; quando la rilettura lo toglie, si restituisce.
    if (fase === 'invio') fuocoDentro.current = !!rigaRef.current?.contains(document.activeElement)
    if (fase === 'rilettura' && fuocoDentro.current) eraAperto.current = true
  }, [fase])
  // Torna al pulsante solo dopo una chiusura del pannello o un'azione RIUSCITA; un rifiuto lascia il fuoco dov'era.
  useEffect(() => {
    if (pannello || !eraAperto.current || fase !== 'riposo') return
    eraAperto.current = false
    ;(altreRef.current?.querySelector('button') ?? rigaRef.current)?.focus()
  }, [pannello, fase, restituisci])

  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const passato = giorno < oggi
  const futuro = giorno > oggi
  const dentro60 = giorno >= sommaGiorniCivili(oggi, -60)
  const nome = `${p.cognome} ${p.nome}`.trim()
  const entrata = p.timbrature.find((x) => x.verso === 'entrata')
  const oraEntrata = entrata ? oraCivile(entrata.avvenutaIl) : ''
  const compatta = p.stato === 'puntuale'
  const assenzaSegnata = p.variazione?.tipo === 'assenza'
  // L'uscita a mano si offre solo se c'è un'entrata: senza, la route la rifiuta come fuori sequenza.
  const haEntrata = p.timbrature.some((x) => x.verso === 'entrata')
  const versoValido = haEntrata ? verso : 'entrata'
  const concordataSegnata = p.variazione?.tipo === 'entrata_concordata'

  const scrivi = (chiave: string, nomeRoute: string, corpo: Record<string, unknown>, annunciato?: string) => {
    setCosa(chiave)
    return esegui(() => chiama(api(nomeRoute), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId, ...corpo } })).then((ok) => {
      if (ok) {
        setAnnuncio(annunciato ?? t('adminFatto'))
        eraAperto.current = true
        setRestituisci((n) => n + 1)
      }
      return ok
    })
  }
  const decidi = (esito: 'comunicato' | 'non_comunicato') =>
    scrivi(esito, 'decisione', { utente_id: p.utenteId, giorno, esito }, t('adminDecisoAnnuncio', { esito: t(esito === 'comunicato' ? 'adminComunicato' : 'adminNonComunicato') }))
  const assente = () => scrivi('assente', 'variazioni', { utente_id: p.utenteId, tipo: 'assenza', dal: giorno, al: giorno })
  const concordata = () => scrivi('concordata', 'variazioni', { utente_id: p.utenteId, tipo: 'entrata_concordata', dal: giorno, al: giorno, ora })
  const manuale = () => scrivi('manuale', 'manuale', { utente_id: p.utenteId, giorno, ora, verso: versoValido, motivo })
  const originale = p.timbrature.find((x) => x.id === scelta) ?? p.timbrature[0]
  const correggi = () => scrivi('correggi', 'manuale', { utente_id: p.utenteId, giorno, ora, verso: originale?.verso ?? verso, motivo, sostituisce_id: originale?.id })
  const annulla = () => scrivi('annulla', 'manuale', { sostituisce_id: originale?.id, solo_annulla: true, motivo })
  const togliVariazione = () => {
    if (!p.variazione) return Promise.resolve(false)
    setCosa('togli')
    return esegui(() => chiama(url('variazioni', scuolaId, { id: p.variazione!.id }), { ...opz, metodo: 'DELETE' })).then((ok) => {
      if (ok) {
        setAnnuncio(t('adminFatto'))
        eraAperto.current = true
        setRestituisci((n) => n + 1)
      }
      return ok
    })
  }
  // Rientro anticipato: l'assenza finisce IERI, da oggi vale l'orario; i giorni passati restano assenti.
  const rientrata = () => {
    if (!p.variazione) return Promise.resolve(false)
    setCosa('rientrata')
    return esegui(() => chiama(api('variazioni'), { ...opz, metodo: 'PATCH', corpo: { scuola_id: scuolaId, id: p.variazione!.id, al: sommaGiorniCivili(giornoRientro, -1) } })).then((ok) => {
      if (ok) {
        setAnnuncio(t('adminFatto'))
        eraAperto.current = true
        setRestituisci((n) => n + 1)
      }
      return ok
    })
  }

  const stato = (() => {
    switch (p.stato) {
      case 'in_attesa': return t('adminStatoInAttesa', { ora: p.oraAttesa ?? '' })
      case 'non_timbrato':
        return `${t(passato ? 'adminStatoNonHaTimbrato' : 'adminStatoNonTimbrato')}${p.oraAttesa ? ` · ${t('adminAttesaAlle', { ora: p.oraAttesa })}` : ''}`
      case 'puntuale': return t('adminStatoPuntuale', { ora: oraEntrata })
      case 'assente': return t('adminStatoAssente')
      case 'riposo': return t('adminStatoRiposo')
      default: return t('adminStatoRitardo', { ora: oraEntrata, minuti: p.minutiRitardo })
    }
  })()
  const etichettaDecisione =
    p.stato === 'ritardo_da_decidere' ? t('adminDaDecidere')
    : p.stato === 'ritardo_comunicato' ? t('adminComunicato')
    : p.stato === 'ritardo_non_comunicato' ? t('adminNonComunicato')
    : null
  const firma = (() => {
    if (!p.decisione) return null
    const g = giornoDi(p.decisione.decisaIl)
    const quando = g === oggi ? t('adminAlleOre', { ora: oraCivile(p.decisione.decisaIl) }) : t('adminIlGiornoAlleOre', { data: dataLunga(g, locale), ora: oraCivile(p.decisione.decisaIl) })
    return p.decisione.decisaDaNome ? t('adminDecisaDa', { nome: p.decisione.decisaDaNome, quando }) : t('adminDecisaSenzaNome', { quando })
  })()

  const bordo =
    p.stato === 'ritardo_da_decidere' ? 'border-l-4 border-kidville-yellow'
    : p.stato === 'non_timbrato' ? 'border-l-4 border-kidville-error'
    : 'border-l-4 border-transparent'

  // Cosa propone «Altre azioni»: solo ciò che la route accetta in quel giorno e in quello stato.
  const puoConcordata = !passato && !entrata && !p.variazione && p.stato !== 'riposo' && p.stato !== 'assente'
  const puoAssente = dentro60 && !p.variazione && p.timbrature.length === 0 && p.stato !== 'riposo' && p.stato !== 'assente'
  const puoMano = !futuro && dentro60
  const puoCorreggere = p.timbrature.length > 0 && dentro60
  const decisa = p.stato === 'ritardo_comunicato' || p.stato === 'ritardo_non_comunicato'
  const altroEsito = p.stato === 'ritardo_comunicato' ? 'non_comunicato' : 'comunicato'
  // «Annulla assenza» e «Annulla entrata concordata» solo dove la route li accetta (inizio entro 60 giorni); «È rientrata» per un'assenza in corso.
  const puoTogliere = !!p.variazione && p.variazione.dal >= sommaGiorniCivili(oggi, -60)
  // Rientro: su oggi o sul passato l'assenza finisce ieri; su un giorno futuro dell'assenza finisce il giorno prima di quello guardato.
  const giornoRientro = giorno > oggi ? giorno : oggi
  const puoRientro = assenzaSegnata && !!p.variazione && p.variazione.dal < giornoRientro && p.variazione.al >= giornoRientro
  const haAzioni = puoConcordata || puoAssente || puoMano || puoCorreggere || puoTogliere || puoRientro || decisa

  const inRilettura = fase === 'rilettura'
  const etichetta = (chiave: string, normale: string) => (fase === 'invio' && cosa === chiave ? t('adminInvio') : normale)
  const apri = (x: Pannello) => { azzeraErrore(); setOra(''); setPannello(x) }
  const selettoreTimbratura = p.timbrature.length > 1 && (
    <label className="font-maven text-[14px]">{t('adminQualeTimbratura')}
      <select className={CAMPO} value={originale?.id ?? ''} onChange={(e) => setScelta(e.target.value)}>
        {p.timbrature.map((x) => <option key={x.id} value={x.id}>{t(x.verso === 'entrata' ? 'adminVersoEntrata' : 'adminVersoUscita')} {oraCivile(x.avvenutaIl)}</option>)}
      </select>
    </label>
  )
  const selettoreMotivo = (
    <label className="font-maven text-[14px]">{t('adminMotivo')}
      <select className={CAMPO} value={motivo} onChange={(e) => setMotivo(e.target.value as Motivo)}>
        {MOTIVI.map((m) => <option key={m} value={m}>{t(`adminMotivo_${m}`)}</option>)}
      </select>
    </label>
  )
  const elencoTimbrature = p.timbrature.length > 0 && (
    <ul className="mt-1 font-maven text-[13px] text-kidville-sub">
      {p.timbrature.map((x) => (
        <li key={x.id}>
          {t(x.verso === 'entrata' ? 'adminVersoEntrata' : 'adminVersoUscita')} {oraCivile(x.avvenutaIl)} · {t(`adminMetodo_${x.metodo}`)}
          {x.sedeNome ? ` · ${x.sedeNome}` : ''}
        </li>
      ))}
    </ul>
  )

  return (
    <li ref={rigaRef} tabIndex={-1} className={`rounded-card bg-kidville-white px-4 outline-none ${compatta ? 'py-2' : 'py-3'} ${bordo}`} data-stato={p.stato}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-barlow text-[16px] font-extrabold text-kidville-ink">{nome}</span>
        <span className="font-maven text-[14px] text-kidville-ink">{stato}</span>
      </div>
      {etichettaDecisione && (
        <p className="mt-1 font-barlow text-[13px] font-extrabold uppercase tracking-[0.04em] text-kidville-ink">
          {etichettaDecisione}
          {firma ? <span className="ml-2 font-maven text-[12.5px] font-normal normal-case tracking-normal text-kidville-sub">{firma}</span> : null}
        </p>
      )}
      {concordataSegnata && p.variazione?.ora && (
        <p className="mt-1 font-maven text-[13px] text-kidville-sub">{t('adminEntrataConcordataAlle', { ora: p.variazione.ora })}</p>
      )}
      {assenzaSegnata && p.variazione && p.variazione.dal !== p.variazione.al && (
        <p className="mt-1 font-maven text-[13px] text-kidville-sub">{t('adminAssenzaPeriodo', { dal: dataLunga(p.variazione.dal, locale), al: dataLunga(p.variazione.al, locale) })}</p>
      )}
      {compatta ? (
        <>
          {/* Le puntuali sono tante (a Giugliano 38): i due pulsanti stanno sulla stessa riga, a 375 px e su PC. */}
          <div className="mt-1 flex flex-wrap items-center gap-x-2">
            <Bottone size="sm" variant="ghost" aria-expanded={dettagli} onClick={() => setDettagli(!dettagli)}>{t(dettagli ? 'adminNascondiDettagli' : 'adminMostraDettagli')}</Bottone>
            {!inRilettura && haAzioni && (
              <div ref={altreRef}>
                <Bottone size="sm" variant="ghost" aria-expanded={pannello !== null} onClick={() => (pannello ? setPannello(null) : apri('menu'))}>{t('adminAltreAzioni')}</Bottone>
              </div>
            )}
          </div>
          {dettagli && elencoTimbrature}
        </>
      ) : (
        elencoTimbrature
      )}

      {!inRilettura && p.stato === 'ritardo_da_decidere' && (
        <div className="mt-3 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
          <Bottone size="lg" aria-disabled={inVolo} onClick={() => void decidi('comunicato')}>{etichetta('comunicato', t('adminComunicato'))}</Bottone>
          <Bottone size="lg" variant="secondary" aria-disabled={inVolo} onClick={() => void decidi('non_comunicato')}>{etichetta('non_comunicato', t('adminNonComunicato'))}</Bottone>
        </div>
      )}
      {!inRilettura && (p.stato === 'non_timbrato' || p.stato === 'in_attesa') && (puoMano || (p.stato === 'non_timbrato' && puoAssente)) && (
        <div className={`mt-3 grid grid-cols-1 gap-3 ${p.stato === 'non_timbrato' && puoMano && puoAssente ? 'min-[400px]:grid-cols-2' : ''}`}>
          {puoMano && <Bottone size="lg" aria-disabled={inVolo} onClick={() => apri('manuale')}>{t('adminInserisciAMano')}</Bottone>}
          {p.stato === 'non_timbrato' && puoAssente && (
            <Bottone size="lg" variant="secondary" aria-disabled={inVolo} onClick={() => (passato ? apri('assente') : void assente())}>{etichetta('assente', t('adminAssente'))}</Bottone>
          )}
        </div>
      )}

      {!compatta && !inRilettura && haAzioni && (
        <div ref={altreRef} className="mt-2">
          <Bottone size="sm" variant="ghost" aria-expanded={pannello !== null} onClick={() => (pannello ? setPannello(null) : apri('menu'))}>{t('adminAltreAzioni')}</Bottone>
        </div>
      )}

      {pannello && (
        <div ref={pannelloRef} className="mt-2 grid gap-2">
          {pannello === 'menu' && (
            <div className="grid gap-3" role="group" aria-label={t('adminAltreAzioni')}>
              <div className="flex flex-wrap gap-3">
                {puoConcordata && <Bottone size="sm" variant="secondary" onClick={() => apri('concordata')}>{t('adminEntrataConcordata')}</Bottone>}
                {puoAssente && p.stato !== 'non_timbrato' && <Bottone size="sm" variant="secondary" onClick={() => (passato ? apri('assente') : void assente())}>{t('adminAssente')}</Bottone>}
                {puoMano && <Bottone size="sm" variant="secondary" onClick={() => apri('manuale')}>{t('adminInserisciAMano')}</Bottone>}
                {puoCorreggere && <Bottone size="sm" variant="secondary" onClick={() => { setMotivo('errore_di_timbratura'); apri('correggi') }}>{t('adminCorreggiOra')}</Bottone>}
                {decisa && <Bottone size="sm" variant="secondary" onClick={() => void decidi(altroEsito)}>{t(altroEsito === 'comunicato' ? 'adminCambiaInComunicato' : 'adminCambiaInNonComunicato')}</Bottone>}
                {puoRientro && <Bottone size="sm" variant="secondary" onClick={() => apri('rientrata')}>{t(giorno > oggi ? 'adminRientraInQuestoGiorno' : 'adminRientrata')}</Bottone>}
                {assenzaSegnata && puoTogliere && <Bottone size="sm" variant="secondary" onClick={() => apri('togli')}>{t('adminAnnullaAssenza')}</Bottone>}
                {concordataSegnata && puoTogliere && <Bottone size="sm" variant="secondary" onClick={() => apri('togli')}>{t('adminAnnullaEntrataConcordata')}</Bottone>}
              </div>
              {puoCorreggere && (
                <div className="border-t border-kidville-line pt-3">
                  <Bottone size="sm" variant="danger" onClick={() => { setMotivo('errore_di_timbratura'); apri('annulla') }}>{t('adminAnnullaTimbratura')}</Bottone>
                </div>
              )}
            </div>
          )}

          {pannello === 'concordata' && (
            <>
              <label className="font-maven text-[14px]">{t('adminOraConcordata')}
                <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
              </label>
              <p className="font-maven text-[13px] text-kidville-sub">{t('adminConcordataAiuto')}</p>
              <Bottone aria-disabled={inVolo || !ora} onClick={() => { if (ora) void concordata() }}>{etichetta('concordata', t('adminSalva'))}</Bottone>
            </>
          )}

          {pannello === 'manuale' && (
            <>
              <label className="font-maven text-[14px]">{t('adminVerso')}
                <select className={CAMPO} value={versoValido} onChange={(e) => setVerso(e.target.value as 'entrata' | 'uscita')}>
                  <option value="entrata">{t('adminVersoEntrata')}</option>
                  {haEntrata && <option value="uscita">{t('adminVersoUscita')}</option>}
                </select>
              </label>
              <label className="font-maven text-[14px]">{t('adminOra')}
                <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
              </label>
              {selettoreMotivo}
              <Bottone aria-disabled={inVolo || !ora} onClick={() => { if (ora) void manuale() }}>{etichetta('manuale', t('adminSalva'))}</Bottone>
              {codice === 'TIMBRATURA_FUORI_SEQUENZA' && p.timbrature.length === 0 && (
                <p className="font-maven text-[13px] font-bold text-kidville-ink">{t('adminInserisciPrimaEntrata')}</p>
              )}
              {codice === 'TIMBRATURA_FUORI_SEQUENZA' && p.timbrature.length > 0 && (
                <Bottone size="sm" variant="secondary" onClick={() => { setScelta((p.timbrature.find((x) => x.verso === verso) ?? p.timbrature[0]).id); apri('correggi') }}>
                  {t('adminCorreggiEsistente')}
                </Bottone>
              )}
            </>
          )}

          {pannello === 'correggi' && (
            <>
              {selettoreTimbratura}
              <label className="font-maven text-[14px]">{t('adminOraGiusta')}
                <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
              </label>
              {selettoreMotivo}
              <Bottone aria-disabled={inVolo || !ora} onClick={() => { if (ora) void correggi() }}>{etichetta('correggi', t('adminSalva'))}</Bottone>
            </>
          )}

          {pannello === 'annulla' && (
            <>
              {selettoreTimbratura}
              {selettoreMotivo}
              <Conferma testo={t('adminAnnullaAvviso')} si={etichetta('annulla', t('adminAnnullaConferma'))} no={t('adminIndietro')} pericolo inVolo={inVolo} onNo={() => setPannello(null)} onSi={() => void annulla()} />
            </>
          )}

          {pannello === 'assente' && (
            <Conferma testo={t('adminAssentePassatoAvviso', { data: dataLunga(giorno, locale) })} si={etichetta('assente', t('adminSegnaAssente'))} no={t('adminIndietro')} inVolo={inVolo} onNo={() => setPannello(null)} onSi={() => void assente()} />
          )}

          {pannello === 'rientrata' && (
            <Conferma testo={t('adminRientrataAvviso', { fine: dataLunga(sommaGiorniCivili(giornoRientro, -1), locale), inizio: dataLunga(giornoRientro, locale) })} si={etichetta('rientrata', t('adminRientrataConferma'))} no={t('adminIndietro')} inVolo={inVolo} onNo={() => setPannello(null)} onSi={() => void rientrata()} />
          )}

          {pannello === 'togli' && p.variazione && (
            <Conferma
              testo={assenzaSegnata ? t('adminAnnullaAssenzaAvviso', { dal: dataLunga(p.variazione.dal, locale), al: dataLunga(p.variazione.al, locale) }) : t('adminAnnullaConcordataAvviso')}
              si={etichetta('togli', t('adminAnnullaConferma'))} no={t('adminIndietro')} inVolo={inVolo} onNo={() => setPannello(null)} onSi={() => void togliVariazione()}
            />
          )}
        </div>
      )}

      <div role="status" aria-live="polite" className="mt-1 font-maven text-[13px] font-bold text-kidville-ink">{annuncio}</div>
      {errore && <p role="alert" className="mt-2 font-maven text-[14px] font-bold text-kidville-error">{errore}</p>}
    </li>
  )
}
