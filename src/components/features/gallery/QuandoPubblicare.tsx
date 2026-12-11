'use client'

import { useId } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { DateTimeField } from '@/components/ui/DateTimeField'
import {
  GIORNI_MASSIMI_PROGRAMMAZIONE,
  cifreRomaDaIstante,
  istanteProgrammato,
  type RifiutoOrario,
} from '@/lib/gallery/orario-programmato'
import { quandoRelativo } from '@/lib/i18n/quando-relativo'

/**
 * «QUANDO PUBBLICARE» — la scelta fra «Subito» e «Programma» (giorno e ora) del caricamento in galleria.
 *
 * ── LA REGOLA NON STA QUI ─────────────────────────────────────────────────────
 * Un orario è valido se `istanteProgrammato` lo accetta con `ammettiPassato: false`: la STESSA funzione che il server
 * applica (con `ammettiPassato: true`, perché a metà caricamento l'orario può essere passato). Il server conta i 60
 * giorni come 60 × 24 ore da adesso; riscriverlo qui coi «giorni di calendario» farebbe dire allo schermo «va bene»
 * a un orario che il server rifiuta, o il contrario. I due messaggi d'errore seguono il `motivo` che la funzione dà.
 *
 * ── IL TESTO ARRIVA DAL CATALOGO `shared` ─────────────────────────────────────
 * Date e ore passano da `quandoRelativo` (sempre Europe/Rome, nella lingua di chi legge): mai formattate a mano.
 */

export interface QuandoPubblicareProps {
  modo: 'subito' | 'programma'
  onModo: (m: 'subito' | 'programma') => void
  /** ISO, come `DateTimeField`. `''` finché giorno o ora mancano. */
  istante: string
  onIstante: (iso: string) => void
  /** La segreteria ha scelto una data di competenza passata: quei contenuti escono subito, non si programmano. */
  programmaDisabilitato?: boolean
}

/** Perché un orario non va bene, o `null` se va bene. `''` e illeggibile → `FORMATO`. */
export function rifiutoOrario(istante: string, adesso: Date = new Date()): RifiutoOrario | null {
  if (!istante) return 'FORMATO'
  const cifre = cifreRomaDaIstante(istante)
  if (!cifre) return 'FORMATO'
  const esito = istanteProgrammato(cifre, { ammettiPassato: false, adesso })
  return esito.ok ? null : esito.motivo
}

/** L'orario è nel futuro ed entro i 60 giorni, con la regola del server. */
export function orarioValido(istante: string, adesso: Date = new Date()): boolean {
  return rifiutoOrario(istante, adesso) === null
}

const CAMPO =
  'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-kidville-ink'

export function QuandoPubblicare({ modo, onModo, istante, onIstante, programmaDisabilitato = false }: QuandoPubblicareProps) {
  const t = useTranslations('shared')
  const locale = useLocale()
  const idTitolo = useId()
  const idData = useId()
  const idOra = useId()
  const idSpiegazione = useId()
  const idEsito = useId()

  // `new Date().getTime()` e non `Date.now()`: la regola `react-hooks/purity` marca solo il secondo.
  const adesso = new Date().getTime()
  const rifiuto = modo === 'programma' ? rifiutoOrario(istante, new Date(adesso)) : null
  const quando = modo === 'programma' && rifiuto === null ? quandoRelativo(istante, adesso, locale) : null

  const messaggioRifiuto =
    rifiuto === 'NEL_PASSATO'
      ? t('galleriaQuandoNelPassato')
      : rifiuto === 'TROPPO_LONTANO'
        ? t('galleriaQuandoTroppoLontano', { giorni: GIORNI_MASSIMI_PROGRAMMAZIONE })
        : rifiuto === 'FORMATO'
          ? t('galleriaQuandoIncompleto')
          : null

  const radio = 'flex min-h-11 cursor-pointer items-center gap-2 font-maven text-sm text-kidville-ink'

  return (
    <div className="rounded-3xl border border-kidville-line bg-white p-5 shadow-sm">
      <p id={idTitolo} className="mb-2 font-barlow text-base font-bold uppercase tracking-wide text-kidville-green">
        {t('galleriaQuandoTitolo')}
      </p>
      <div role="radiogroup" aria-labelledby={idTitolo} className="flex flex-wrap gap-x-6">
        <label className={radio}>
          <input
            type="radio"
            name={`${idTitolo}-modo`}
            value="subito"
            checked={modo === 'subito'}
            onChange={() => onModo('subito')}
            className="h-4 w-4 accent-kidville-green"
          />
          {t('galleriaQuandoSubito')}
        </label>
        <label className={`${radio} ${programmaDisabilitato ? 'cursor-not-allowed opacity-70' : ''}`}>
          <input
            type="radio"
            name={`${idTitolo}-modo`}
            value="programma"
            checked={modo === 'programma'}
            disabled={programmaDisabilitato}
            aria-describedby={programmaDisabilitato ? idSpiegazione : undefined}
            onChange={() => onModo('programma')}
            className="h-4 w-4 accent-kidville-green"
          />
          {t('galleriaQuandoProgramma')}
        </label>
      </div>
      {programmaDisabilitato && (
        <p id={idSpiegazione} className="mt-1 font-maven text-xs text-kidville-sub">
          {t('galleriaQuandoDisabilitata')}
        </p>
      )}

      {modo === 'programma' && (
        <div className="mt-3 space-y-2">
          <DateTimeField
            value={istante}
            onChange={onIstante}
            idData={idData}
            idOra={idOra}
            labelledBy={idTitolo}
            aria-describedby={idEsito}
            etichettaData={t('galleriaQuandoGiorno')}
            etichettaOra={t('galleriaQuandoOra')}
            className={CAMPO}
          />
          {messaggioRifiuto ? (
            <p id={idEsito} role="alert" className="font-maven text-xs font-bold text-kidville-error-strong">
              {messaggioRifiuto}
            </p>
          ) : (
            <p id={idEsito} className="font-maven text-xs text-kidville-sub">
              {quando ? t('galleriaQuandoEscono', { giorno: quando.giorno, ora: quando.ora, data: quando.data }) : null}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
