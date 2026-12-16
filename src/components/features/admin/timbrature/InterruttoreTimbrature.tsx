'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { api, chiama } from './chiamate'
import { Bottone } from './Bottone'
import { Conferma, Riuscito } from './Conferma'
import { oggiRoma } from './date'
import { useAzione } from './useAzione'
import type { RispostaGiorno, RispostaRegole } from './tipi'

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'
// Pulsante senza responsabile: aria-disabled non cambia l'aspetto da solo, lo si dipinge (stesse classi di AlunniArchiviatiView).
const SPENTO = 'aria-disabled:border aria-disabled:border-kidville-neutral aria-disabled:bg-kidville-neutral-soft aria-disabled:text-kidville-sub'
const Errore = ({ testo }: { testo: string | null }) => (testo ? <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error-strong">{testo}</p> : null)

/**
 * Responsabile e accensione delle timbrature di una sede. Sta in un componente solo perché lo usano due pagine
 * (Timbrature → Schermo e regole, Impostazioni → Timbrature insegnanti): i dati arrivano già letti, qui non si rilegge.
 */
export function InterruttoreTimbrature({ scuolaId, regole: r, schermo, rinfresca }: {
  scuolaId: string
  regole: RispostaRegole
  schermo: RispostaGiorno['schermo'] | null
  rinfresca: () => Promise<void>
}) {
  const t = useTranslations('timbrature')
  const oggi = oggiRoma()
  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const [chiedeAccensione, setChiedeAccensione] = useState(false)
  const [chiedeSpegnimento, setChiedeSpegnimento] = useState(false)
  const [resp, setResp] = useState('')
  const accensione = useAzione(async () => { setChiedeAccensione(false); setChiedeSpegnimento(false); await rinfresca() })
  const nomina = useAzione(rinfresca)
  const senzaResponsabile = !r.responsabile
  const soloLettura = r.puoModificare === false

  const orarioInVigore = [...r.orari].filter((o) => o.dal <= oggi).sort((a, b) => b.dal.localeCompare(a.dal))[0] ?? r.orari[0]
  const testoOrario = orarioInVigore
    ? t('adminAccendiOrarioScelto', { inizio: orarioInVigore.inizio.slice(0, 5), fine: orarioInVigore.fine.slice(0, 5), giorni: orarioInVigore.giorni.map((n) => t(`adminGiornoSettimana_${n}`)).join(', ') })
    : t('adminAccendiOrarioDefault')

  const sezione = 'grid gap-2 rounded-card bg-kidville-white p-4'
  const titolo = 'font-barlow text-[15px] font-extrabold uppercase tracking-[0.06em] text-kidville-ink'

  return (
    <>
      {senzaResponsabile && soloLettura && <p className="font-maven text-[14px]">{t('adminResponsabileDaNominare')}</p>}
      {senzaResponsabile && !soloLettura && (
        <section className={`${sezione} border-l-4 border-kidville-yellow`} aria-labelledby="t-resp">
          <h3 id="t-resp" className={titolo}>{t('adminNominaResponsabile')}</h3>
          <p className="font-maven text-[14px]">{t('adminNominaAiuto')}</p>
          <select aria-label={t('adminResponsabile')} className={CAMPO} value={resp || r.direzione[0]?.id || ''} onChange={(e) => setResp(e.target.value)}>
            {r.direzione.map((p) => <option key={p.id} value={p.id}>{p.cognome} {p.nome}</option>)}
          </select>
          <Bottone aria-disabled={nomina.inVolo || r.direzione.length === 0} onClick={() => {
            const id = resp || r.direzione[0]?.id
            if (id) void nomina.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, responsabile_id: id } }))
          }}>{nomina.fase === 'invio' ? t('adminInvio') : t('adminNomina')}</Bottone>
          <Errore testo={nomina.errore} />
          <Riuscito vero={nomina.riuscita} testo={t('adminFatto')} />
        </section>
      )}
      {!senzaResponsabile && <p className="font-maven text-[14px]">{t('adminResponsabileAttuale', { nome: `${r.responsabile!.cognome} ${r.responsabile!.nome}` })}</p>}

      <section className={sezione} aria-labelledby="t-acc">
        <h3 id="t-acc" className={titolo}>{t(r.regole.attiva ? 'adminTimbratureAcceso' : 'adminTimbratureSpento')}</h3>
        {soloLettura ? (
          <p className="font-maven text-[14px]">{t(r.regole.attiva ? 'adminSoloLettura' : 'adminChiediDirezione')}</p>
        ) : (
          <>
            {senzaResponsabile && !r.regole.attiva && <p className="font-maven text-[14px]">{t('adminAccensioneBloccata')}</p>}
            {r.regole.attiva ? (
              !chiedeSpegnimento ? (
                <Bottone variant="secondary" onClick={() => setChiedeSpegnimento(true)}>{t('adminSpegni')}</Bottone>
              ) : (
                <Conferma testo={t('adminSpegniAvviso')} si={accensione.fase === 'invio' ? t('adminInvio') : t('adminSpegniConferma')} no={t('adminIndietro')} inVolo={accensione.inVolo}
                  onNo={() => setChiedeSpegnimento(false)} onSi={() => void accensione.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, attiva: false } }))} />
              )
            ) : !chiedeAccensione ? (
              <Bottone className={senzaResponsabile ? SPENTO : undefined} aria-disabled={senzaResponsabile} onClick={() => { if (!senzaResponsabile) setChiedeAccensione(true) }}>{t('adminAccendi')}</Bottone>
            ) : (
              <Conferma
                testo={[t('adminAccendiAvviso'), testoOrario, ...(schermo ? [t(schermo.abbinato ? 'adminAccendiSchermoSi' : 'adminAccendiSchermoNo')] : []), t('adminAccendiDomani')].join(' ')}
                si={accensione.fase === 'invio' ? t('adminInvio') : t('adminAccendiConferma')} no={t('adminIndietro')} inVolo={accensione.inVolo}
                onNo={() => setChiedeAccensione(false)} onSi={() => void accensione.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, attiva: true } }))} />
            )}
            <Errore testo={accensione.errore} />
            <Riuscito vero={accensione.riuscita} testo={t('adminFatto')} />
          </>
        )}
      </section>
    </>
  )
}
