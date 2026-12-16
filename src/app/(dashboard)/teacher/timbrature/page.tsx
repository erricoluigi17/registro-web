'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { dataCivile, intlDateTime } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { conIniziale } from '@/lib/i18n/date'
import { COLONNA_DOCENTE } from '@/lib/ui/larghezza-pagina'
import { PageHeaderCard } from '@/components/ui/PageHeaderCard'
import { Card } from '@/components/ui/Card'
import { InformativaTimbrature } from '@/components/features/teacher/InformativaTimbrature'

/**
 * Il proprio mese di timbrature, in SOLA LETTURA: chi la apre non può cambiare niente, e la pagina lo dice.
 * Solo i giorni fino a oggi con un turno o con una timbratura (la lettura restituisce anche riposi e giorni futuri).
 */
interface Giornata {
  giorno: string
  stato: string
  minutiRitardo: number
  entrata: string | null
  uscita: string | null
  inProva: boolean
  chiusura: boolean
  turno: { inizio: string; fine: string } | null
  timbrature: { verso: 'entrata' | 'uscita'; avvenutaIl: string }[]
}
interface Riepilogo {
  giorniLavorati: number
  ritardiNonComunicati: number
  minutiNonComunicati: number
  ritardiComunicati: number
  minutiComunicati: number
  daDecidere: number
  assenze: number
  nonTimbrate: number
}
type Caricamento =
  | { stato: 'carico' }
  | { stato: 'errore' }
  | { stato: 'spente' }
  | { stato: 'ok'; giornate: Giornata[]; riepilogo: Riepilogo }

const TOTALI: Array<[keyof Riepilogo, string]> = [
  ['giorniLavorati', 'insegnanteMeseTotaleGiorniLavorati'],
  ['ritardiNonComunicati', 'insegnanteMeseTotaleRitardiNonComunicati'],
  ['minutiNonComunicati', 'insegnanteMeseTotaleMinutiNonComunicati'],
  ['ritardiComunicati', 'insegnanteMeseTotaleRitardiComunicati'],
  ['minutiComunicati', 'insegnanteMeseTotaleMinutiComunicati'],
  ['daDecidere', 'insegnanteMeseTotaleDaDecidere'],
  ['assenze', 'insegnanteMeseTotaleAssenze'],
  ['nonTimbrate', 'insegnanteMeseTotaleNonTimbrate'],
]

function spostaMese(mese: string, n: number): string {
  const [a, m] = mese.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7)
}

export default function TimbratureMesePage() {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const oggi = dataCivile()
  const [mese, setMese] = useState(oggi.slice(0, 7))
  const [dati, setDati] = useState<Caricamento>({ stato: 'carico' })

  useEffect(() => {
    let vivo = true
    const leggi = async () => {
      try {
        const res = await fetch(`/api/teacher/timbrature?mese=${mese}`, { cache: 'no-store' })
        if (!vivo) return
        if (res.status === 409) {
          setDati({ stato: 'spente' })
          return
        }
        if (!res.ok) {
          logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-mese-non-caricato', campi: { stato: res.status } })
          setDati({ stato: 'errore' })
          return
        }
        const j = (await res.json()) as { giornate: Giornata[]; riepilogo: Riepilogo }
        if (vivo) setDati({ stato: 'ok', giornate: j.giornate, riepilogo: j.riepilogo })
      } catch (err) {
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-mese-rete', campi: { tipo: nomeErrore(err) } })
        if (vivo) setDati({ stato: 'errore' })
      }
    }
    void leggi()
    return () => {
      vivo = false
    }
  }, [mese])

  const cambia = (n: number) => {
    setDati({ stato: 'carico' })
    setMese((m) => spostaMese(m, n))
  }

  const titoloMese = useMemo(
    () => intlDateTime(locale, { month: 'long', year: 'numeric' }).format(new Date(`${mese}-15T12:00:00Z`)),
    [locale, mese],
  )
  const formaOra = useMemo(() => intlDateTime(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }), [locale])
  const formaGiorno = useMemo(() => intlDateTime(locale, { weekday: 'short', day: 'numeric' }), [locale])
  const ora = (iso: string | null) => (iso ? formaOra.format(new Date(iso)) : '–')

  // Mai «8:17 – –»: senza timbrature niente orari; con la sola entrata «uscita non timbrata» nei giorni passati e solo l'ora oggi.
  const orari = (g: Giornata): string => {
    if (g.entrata && g.uscita) return `${ora(g.entrata)} – ${ora(g.uscita)}`
    if (g.entrata) return g.giorno < oggi ? `${ora(g.entrata)} – ${t('insegnanteMeseUscitaNonTimbrata')}` : ora(g.entrata)
    if (g.uscita) return `${t('insegnanteMeseEntrataNonTimbrata')} – ${ora(g.uscita)}`
    return ''
  }

  const testoStato = (g: Giornata): string => {
    switch (g.stato) {
      case 'puntuale': return t('insegnanteStatoPuntuale')
      case 'ritardo_comunicato': return t('insegnanteStatoRitardoComunicato', { minuti: g.minutiRitardo })
      case 'ritardo_non_comunicato': return t('insegnanteStatoRitardoNonComunicato', { minuti: g.minutiRitardo })
      case 'ritardo_da_decidere': return t('insegnanteStatoRitardo', { minuti: g.minutiRitardo })
      case 'assente': return t('insegnanteStatoAssente')
      case 'non_timbrato': return t('insegnanteStatoNonTimbrato')
      // Un riposo o una chiusura con una timbratura sopra non è «in attesa»: non c'era un turno da aspettare.
      default:
        if (g.chiusura) return t('insegnanteStatoChiusura')
        if (g.turno === null) return t('insegnanteStatoRiposo')
        return t('insegnanteStatoInAttesa')
    }
  }

  const visibili = dati.stato === 'ok'
    ? dati.giornate.filter((g) => g.giorno <= oggi && (g.turno !== null || g.timbrature.length > 0))
    : []

  return (
    <div className={`${COLONNA_DOCENTE} px-4 pt-5 pb-8`}>
      <PageHeaderCard eyebrow={t('insegnanteTitolo')} title={t('insegnanteMeseTitolo')} />

      <div className="mt-4 flex items-center justify-between">
        <button type="button" aria-label={t('insegnanteMesePrecedente')} onClick={() => cambia(-1)} className="flex h-12 w-12 items-center justify-center rounded-full bg-kidville-green-soft text-kidville-green">
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
        <h2 className="font-barlow text-lg font-bold text-kidville-ink">{conIniziale(titoloMese)}</h2>
        <button type="button" aria-label={t('insegnanteMeseSuccessivo')} onClick={() => cambia(1)} className="flex h-12 w-12 items-center justify-center rounded-full bg-kidville-green-soft text-kidville-green">
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>

      <p className="font-maven mt-2 text-sm text-kidville-ink">{t('insegnanteMeseSolaLettura')}</p>

      {dati.stato === 'carico' ? <p role="status" className="font-maven mt-4 text-kidville-ink">{t('insegnanteCaricamento')}</p> : null}
      {dati.stato === 'errore' ? <p role="alert" className="font-maven mt-4 text-kidville-error-strong">{t('insegnanteMeseErrore')}</p> : null}
      {dati.stato === 'spente' ? <p className="font-maven mt-4 text-kidville-ink">{t('insegnanteMeseNonAttive')}</p> : null}

      {dati.stato === 'ok' ? (
        <>
          <Card className="mt-4 p-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              {TOTALI.map(([campo, chiave]) => (
                <div key={campo}>
                  <dt className="font-maven text-sm text-kidville-ink">{t(chiave)}</dt>
                  <dd className="font-barlow text-xl font-bold text-kidville-ink">{dati.riepilogo[campo]}</dd>
                </div>
              ))}
            </dl>
            {visibili.some((g) => g.inProva) ? <p className="font-maven mt-3 text-sm text-kidville-ink">{t('insegnanteMeseProvaNota')}</p> : null}
          </Card>

          {visibili.length === 0 ? (
            <p className="font-maven mt-4 text-kidville-ink">{t('insegnanteMeseVuoto')}</p>
          ) : (
            <ul className="mt-4 space-y-2">
              {visibili.map((g) => (
                <li key={g.giorno}>
                  <Card className="p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-barlow font-bold text-kidville-ink">{conIniziale(formaGiorno.format(new Date(`${g.giorno}T12:00:00Z`)))}</span>
                      <span className="font-maven text-sm text-kidville-ink">
                        {orari(g)}
                      </span>
                    </div>
                    <p className="font-maven text-sm text-kidville-ink">
                      {testoStato(g)}
                      {g.inProva ? ` · ${t('insegnanteMeseProvaEtichetta')}` : ''}
                    </p>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      {dati.stato === 'ok' ? (
        <details className="mt-6">
          <summary className="font-maven flex min-h-[44px] cursor-pointer items-center text-[15px] font-semibold text-kidville-green underline">{t('insegnanteInformativaRileggi')}</summary>
          <Card className="mt-2 p-4">
            <InformativaTimbrature />
          </Card>
        </details>
      ) : null}
    </div>
  )
}
