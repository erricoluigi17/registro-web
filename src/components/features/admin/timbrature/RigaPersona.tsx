'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Btn } from '@/components/ui/Btn'
import { oraCivile } from '@/lib/format/confini-giorno'
import { api, chiama } from './chiamate'
import { useAzione } from './useAzione'
import type { PersonaGiorno } from './tipi'

const MOTIVI = ['dimenticata', 'telefono_non_disponibile', 'senza_rete', 'schermo_spento', 'errore_di_timbratura'] as const
type Pannello = 'menu' | 'manuale' | 'concordata' | 'annulla' | 'correggi' | null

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
  scuolaId,
  onAggiorna,
}: {
  persona: PersonaGiorno
  giorno: string
  scuolaId: string
  onAggiorna: () => void
}) {
  const t = useTranslations('timbrature')
  const [pannello, setPannello] = useState<Pannello>(null)
  const [ora, setOra] = useState('')
  const [verso, setVerso] = useState<'entrata' | 'uscita'>('entrata')
  const [motivo, setMotivo] = useState<(typeof MOTIVI)[number]>('dimenticata')
  const [daAnnullare, setDaAnnullare] = useState<string>('')
  const { esegui, inVolo, errore, codice, azzeraErrore } = useAzione(() => {
    setPannello(null)
    onAggiorna()
  })

  const opzioni = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const nome = `${p.cognome} ${p.nome}`.trim()
  const entrata = p.timbrature.find((x) => x.verso === 'entrata')
  const oraEntrata = entrata ? oraCivile(entrata.avvenutaIl) : ''
  const compatta = p.stato === 'puntuale'

  const decidi = (esito: 'comunicato' | 'non_comunicato') =>
    esegui(() => chiama(api('decisione'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: p.utenteId, giorno, esito } }))
  const assente = () =>
    esegui(() => chiama(api('variazioni'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: p.utenteId, tipo: 'assenza', dal: giorno, al: giorno } }))
  const concordata = () =>
    esegui(() => chiama(api('variazioni'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: p.utenteId, tipo: 'entrata_concordata', dal: giorno, al: giorno, ora } }))
  const manuale = () =>
    esegui(() => chiama(api('manuale'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: p.utenteId, giorno, ora, verso, motivo } }))
  const originale = p.timbrature.find((x) => x.id === daAnnullare)
  const correggi = () =>
    esegui(() => chiama(api('manuale'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, utente_id: p.utenteId, giorno, ora, verso: originale?.verso ?? verso, motivo, sostituisce_id: daAnnullare } }))
  const annulla = () =>
    esegui(() => chiama(api('manuale'), { ...opzioni, metodo: 'POST', corpo: { scuola_id: scuolaId, sostituisce_id: daAnnullare, solo_annulla: true, motivo } }))

  // Il testo di stato dice sempre la cosa a parole: il colore da solo non basta.
  const stato = (() => {
    switch (p.stato) {
      case 'in_attesa':
      case 'non_timbrato': return t('adminStatoNonTimbrato')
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
  const firma = p.decisione
    ? t('adminDecisaDa', { nome: p.decisione.decisaDaNome ?? '—', ora: oraCivile(p.decisione.decisaIl) })
    : null

  const bordo =
    p.stato === 'ritardo_da_decidere' ? 'border-l-4 border-kidville-yellow'
    : p.stato === 'non_timbrato' ? 'border-l-4 border-kidville-error'
    : 'border-l-4 border-transparent'

  return (
    <li className={`rounded-card bg-kidville-white px-4 ${compatta ? 'py-2' : 'py-3'} ${bordo}`} data-stato={p.stato}>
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
      {p.variazione?.tipo === 'entrata_concordata' && p.variazione.ora && (
        <p className="mt-1 font-maven text-[13px] text-kidville-sub">{t('adminEntrataConcordataAlle', { ora: p.variazione.ora })}</p>
      )}
      {p.timbrature.length > 0 && !compatta && (
        <ul className="mt-1 font-maven text-[13px] text-kidville-sub">
          {p.timbrature.map((x) => (
            <li key={x.id}>
              {t(x.verso === 'entrata' ? 'adminVersoEntrata' : 'adminVersoUscita')} {oraCivile(x.avvenutaIl)} · {t(`adminMetodo_${x.metodo}`)}
              {x.sedeNome ? ` · ${x.sedeNome}` : ''}
            </li>
          ))}
        </ul>
      )}

      {p.stato === 'ritardo_da_decidere' && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Btn size="lg" aria-disabled={inVolo} onClick={() => void decidi('comunicato')}>{t('adminComunicato')}</Btn>
          <Btn size="lg" variant="secondary" aria-disabled={inVolo} onClick={() => void decidi('non_comunicato')}>{t('adminNonComunicato')}</Btn>
        </div>
      )}
      {(p.stato === 'non_timbrato' || p.stato === 'in_attesa') && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Btn size="lg" aria-disabled={inVolo} onClick={() => setPannello('manuale')}>{t('adminInserisciAMano')}</Btn>
          <Btn size="lg" variant="secondary" aria-disabled={inVolo} onClick={() => void assente()}>{t('adminAssente')}</Btn>
        </div>
      )}

      <div className="mt-2">
        <Btn size="sm" variant="ghost" aria-expanded={pannello !== null} onClick={() => { azzeraErrore(); setPannello(pannello ? null : 'menu') }}>
          {t('adminAltreAzioni')}
        </Btn>
      </div>

      {pannello === 'menu' && (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('adminAltreAzioni')}>
          <Btn size="sm" variant="secondary" onClick={() => setPannello('concordata')}>{t('adminEntrataConcordata')}</Btn>
          <Btn size="sm" variant="secondary" aria-disabled={inVolo} onClick={() => void assente()}>{t('adminAssente')}</Btn>
          <Btn size="sm" variant="secondary" onClick={() => setPannello('manuale')}>{t('adminInserisciAMano')}</Btn>
          {p.timbrature.length > 0 && (
            <Btn size="sm" variant="secondary" onClick={() => { setDaAnnullare(p.timbrature[0].id); setOra(''); setMotivo('errore_di_timbratura'); setPannello('correggi') }}>
              {t('adminCorreggiOra')}
            </Btn>
          )}
          {p.timbrature.length > 0 && (
            <Btn size="sm" variant="danger" onClick={() => { setDaAnnullare(p.timbrature[0].id); setMotivo('errore_di_timbratura'); setPannello('annulla') }}>
              {t('adminAnnullaTimbratura')}
            </Btn>
          )}
        </div>
      )}

      {pannello === 'concordata' && (
        <div className="mt-2 grid gap-2">
          <label className="font-maven text-[14px]">{t('adminOraConcordata')}
            <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
          </label>
          <p className="font-maven text-[13px] text-kidville-sub">{t('adminConcordataAiuto')}</p>
          <Btn aria-disabled={inVolo || !ora} onClick={() => { if (ora) void concordata() }}>{t('adminSalva')}</Btn>
        </div>
      )}

      {pannello === 'manuale' && (
        <div className="mt-2 grid gap-2">
          <label className="font-maven text-[14px]">{t('adminVerso')}
            <select className={CAMPO} value={verso} onChange={(e) => setVerso(e.target.value as 'entrata' | 'uscita')}>
              <option value="entrata">{t('adminVersoEntrata')}</option>
              <option value="uscita">{t('adminVersoUscita')}</option>
            </select>
          </label>
          <label className="font-maven text-[14px]">{t('adminOra')}
            <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
          </label>
          <label className="font-maven text-[14px]">{t('adminMotivo')}
            <select className={CAMPO} value={motivo} onChange={(e) => setMotivo(e.target.value as (typeof MOTIVI)[number])}>
              {MOTIVI.map((m) => <option key={m} value={m}>{t(`adminMotivo_${m}`)}</option>)}
            </select>
          </label>
          <Btn aria-disabled={inVolo || !ora} onClick={() => { if (ora) void manuale() }}>{t('adminSalva')}</Btn>
        </div>
      )}

      {pannello === 'correggi' && (
        <div className="mt-2 grid gap-2">
          {p.timbrature.length > 1 && (
            <label className="font-maven text-[14px]">{t('adminQualeTimbratura')}
              <select className={CAMPO} value={daAnnullare} onChange={(e) => setDaAnnullare(e.target.value)}>
                {p.timbrature.map((x) => (
                  <option key={x.id} value={x.id}>{t(x.verso === 'entrata' ? 'adminVersoEntrata' : 'adminVersoUscita')} {oraCivile(x.avvenutaIl)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="font-maven text-[14px]">{t('adminOraGiusta')}
            <input type="time" className={CAMPO} value={ora} onChange={(e) => setOra(e.target.value)} />
          </label>
          <label className="font-maven text-[14px]">{t('adminMotivo')}
            <select className={CAMPO} value={motivo} onChange={(e) => setMotivo(e.target.value as (typeof MOTIVI)[number])}>
              {MOTIVI.map((m) => <option key={m} value={m}>{t(`adminMotivo_${m}`)}</option>)}
            </select>
          </label>
          <Btn aria-disabled={inVolo || !ora} onClick={() => { if (ora) void correggi() }}>{t('adminSalva')}</Btn>
        </div>
      )}

      {pannello === 'annulla' && (
        <div className="mt-2 grid gap-2" role="alertdialog" aria-label={t('adminAnnullaTimbratura')}>
          {p.timbrature.length > 1 && (
            <label className="font-maven text-[14px]">{t('adminQualeTimbratura')}
              <select className={CAMPO} value={daAnnullare} onChange={(e) => setDaAnnullare(e.target.value)}>
                {p.timbrature.map((x) => (
                  <option key={x.id} value={x.id}>
                    {t(x.verso === 'entrata' ? 'adminVersoEntrata' : 'adminVersoUscita')} {oraCivile(x.avvenutaIl)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="font-maven text-[14px] text-kidville-ink">{t('adminAnnullaAvviso')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="danger" aria-disabled={inVolo} onClick={() => void annulla()}>{t('adminAnnullaConferma')}</Btn>
            <Btn variant="secondary" onClick={() => setPannello(null)}>{t('adminIndietro')}</Btn>
          </div>
        </div>
      )}

      {codice === 'TIMBRATURA_FUORI_SEQUENZA' && pannello === 'manuale' && p.timbrature.length > 0 && (
        <Btn size="sm" variant="secondary" onClick={() => { const uguale = p.timbrature.find((x) => x.verso === verso) ?? p.timbrature[0]; setDaAnnullare(uguale.id); setPannello('correggi') }}>
          {t('adminCorreggiEsistente')}
        </Btn>
      )}
      {errore && <p role="alert" className="mt-2 font-maven text-[14px] font-bold text-kidville-error">{errore}</p>}
    </li>
  )
}
