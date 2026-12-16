'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Clock } from 'lucide-react'
import { intlDateTime } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { erroreDaRisposta } from '@/lib/ui/esito-fetch'
import { Card } from '@/components/ui/Card'
import { Btn } from '@/components/ui/Btn'
import { LettoreQr } from '@/components/features/teacher/LettoreQr'

/**
 * La scheda «Timbratura» nella home dell'insegnante, a una mano alla porta alle 8 del mattino:
 * un pulsante, un esito leggibile da lontano. Non compare se le timbrature non sono accese per la sede.
 *
 * Regole che qui non si scambiano:
 *  · un solo invio alla volta (`inVolo` è un ref: due tocchi nello stesso istante non passano entrambi);
 *  · senza rete NON si mette niente in coda e NON si dice «fatto»: il messaggio dice che non è registrato;
 *  · l'ora che vale è quella del server: qui non si manda nessuna ora;
 *  · il lettore, dopo aver consegnato un codice, non riparte finché `attivo` resta vero: per rileggere si spegne e si riaccende.
 */

type Verso = 'entrata' | 'uscita'
interface Timbrata {
  verso: Verso
  avvenutaIl: string
  sedeNome: string | null
}
type Oggi =
  | { attiva: false }
  | {
      attiva: true
      inProva: boolean
      informativa: { versione: string; vista: boolean }
      turno: { inizio: string; fine: string } | null
      prossimo: Verso | null
      entrataMancante: boolean
      timbrature: Timbrata[]
    }
type Esito = { tipo: 'ok' | 'errore'; testo: string }
type Fase = 'chiuso' | 'lettore' | 'cifre'

const CIFRE = 6

export function SchedaTimbratura() {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const [oggi, setOggi] = useState<Oggi | null>(null)
  const [fase, setFase] = useState<Fase>('chiuso')
  const [lettoreAttivo, setLettoreAttivo] = useState(false)
  const [lettoreRotto, setLettoreRotto] = useState(false)
  const [cifre, setCifre] = useState('')
  const [inVolo, setInVolo] = useState(false)
  const [esito, setEsito] = useState<Esito | null>(null)
  const inVoloRef = useRef(false)
  const campoRef = useRef<HTMLInputElement | null>(null)

  const ora = useCallback(
    (iso: string) => intlDateTime(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)),
    [locale],
  )
  const suffissoSede = (sede: string | null) => (sede ? ` · ${sede}` : '')

  // Si ricarica la scheda alzando il contatore: la lettura sta dentro l'effetto, e setState arriva solo dopo l'attesa.
  const [giro, setGiro] = useState(0)
  const carica = useCallback(() => setGiro((n) => n + 1), [])

  useEffect(() => {
    let vivo = true
    const leggi = async () => {
      try {
        const res = await fetch('/api/teacher/timbrature/oggi', { cache: 'no-store' })
        if (!vivo) return
        if (!res.ok) {
          logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-scheda-non-caricata', campi: { stato: res.status } })
          setOggi({ attiva: false })
          return
        }
        const dati = (await res.json()) as Oggi
        if (vivo) setOggi(dati)
      } catch (err) {
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-scheda-rete', campi: { tipo: nomeErrore(err) } })
        if (vivo) setOggi({ attiva: false })
      }
    }
    void leggi()
    return () => {
      vivo = false
    }
  }, [giro])

  // Dopo un rifiuto il campo delle cifre torna pronto: vuoto e con il cursore dentro.
  useEffect(() => {
    if (fase === 'cifre' && !inVolo) campoRef.current?.focus()
  }, [fase, inVolo, esito])

  const chiudi = () => {
    setFase('chiuso')
    setLettoreAttivo(false)
    setCifre('')
  }

  const invia = async (verso: Verso, canale: 'qr' | 'cifre', codice: string) => {
    if (inVoloRef.current) return
    inVoloRef.current = true
    setInVolo(true)
    setEsito(null)
    // Il lettore ha già consegnato e si è fermato: lo si spegne, così per rileggere basta riaccenderlo.
    if (canale === 'qr') setLettoreAttivo(false)
    try {
      const res = await fetch('/api/teacher/timbrature', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verso, canale, codice }),
      })
      if (res.ok) {
        const r = (await res.json()) as { verso: Verso; avvenutaIl: string; sedeNome: string | null; giaRegistrata: boolean }
        const chiave = r.verso === 'entrata'
          ? (r.giaRegistrata ? 'insegnanteEntrataGiaRegistrata' : 'insegnanteEntrataRegistrata')
          : (r.giaRegistrata ? 'insegnanteUscitaGiaRegistrata' : 'insegnanteUscitaRegistrata')
        setEsito({ tipo: 'ok', testo: t(chiave, { ora: ora(r.avvenutaIl), luogo: suffissoSede(r.sedeNome) }) })
        chiudi()
        carica()
        return
      }
      const e = await erroreDaRisposta(res, t('insegnanteErroreGenerico'))
      setEsito({ tipo: 'errore', testo: e.testo })
      if (e.codice === 'INFORMATIVA_DA_LEGGERE' || e.codice === 'TIMBRATURE_SPENTE' || e.codice === 'GIA_TIMBRATO') {
        chiudi()
        carica()
      } else {
        // Codice scaduto o errore: il campo si svuota e resta pronto; il QR si rilegge con «Riprova».
        setCifre('')
      }
    } catch (err) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-invio-senza-rete', campi: { tipo: nomeErrore(err) } })
      setEsito({ tipo: 'errore', testo: t('insegnanteNonInRete') })
      setCifre('')
    } finally {
      inVoloRef.current = false
      setInVolo(false)
    }
  }

  const presaVisione = async () => {
    if (inVoloRef.current || !oggi || !oggi.attiva) return
    inVoloRef.current = true
    setInVolo(true)
    setEsito(null)
    try {
      const res = await fetch('/api/teacher/timbrature/informativa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versione: oggi.informativa.versione }),
      })
      if (res.ok) carica()
      else setEsito({ tipo: 'errore', testo: (await erroreDaRisposta(res, t('insegnanteErroreGenerico'))).testo })
    } catch (err) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-informativa-senza-rete', campi: { tipo: nomeErrore(err) } })
      setEsito({ tipo: 'errore', testo: t('insegnanteNonInRete') })
    } finally {
      inVoloRef.current = false
      setInVolo(false)
    }
  }

  if (!oggi || !oggi.attiva) return null
  const prossimo = oggi.prossimo

  const intestazione = (
    <div className="flex items-center gap-2">
      <Clock className="h-5 w-5 text-kidville-green" aria-hidden="true" />
      <h2 className="font-barlow text-[15px] font-bold uppercase tracking-[0.08em] text-kidville-ink">{t('insegnanteTitolo')}</h2>
    </div>
  )

  const messaggioEsito = esito ? (
    <p
      role="status"
      className={`font-maven mt-3 rounded-2xl px-4 py-3 text-base font-semibold ${
        esito.tipo === 'ok' ? 'bg-kidville-green-soft text-kidville-green' : 'bg-kidville-error-soft text-kidville-error-strong'
      }`}
    >
      {esito.testo}
    </p>
  ) : null

  // ── l'informativa: senza presa visione non si timbra ──
  if (!oggi.informativa.vista) {
    return (
      <Card className="mt-4 p-4" aria-label={t('insegnanteInformativaTitolo')}>
        <h2 className="font-barlow text-[15px] font-bold uppercase tracking-[0.08em] text-kidville-ink">{t('insegnanteInformativaTitolo')}</h2>
        <ul className="font-maven mt-3 space-y-2 text-[15px] text-kidville-ink">
          {(['Cosa', 'Perche', 'Chi', 'Quanto', 'NonRegistra', 'Facoltativo'] as const).map((k) => (
            <li key={k}>{t(`insegnanteInformativa${k}`)}</li>
          ))}
        </ul>
        {messaggioEsito}
        <Btn size="lg" className="mt-4 w-full" aria-disabled={inVolo} onClick={() => void presaVisione()}>
          {t('insegnanteInformativaLetto')}
        </Btn>
      </Card>
    )
  }

  const eseguibile = prossimo !== null
  const apri = () => {
    if (inVoloRef.current) return
    setEsito(null)
    setLettoreRotto(false)
    setLettoreAttivo(true)
    setFase('lettore')
  }

  return (
    <Card className="mt-4 p-4">
      {intestazione}
      {oggi.turno ? (
        <p className="font-maven mt-1 text-sm text-kidville-ink">{t('insegnanteTurno', { inizio: oggi.turno.inizio, fine: oggi.turno.fine })}</p>
      ) : null}
      {oggi.inProva ? <p className="font-maven mt-1 text-sm text-kidville-ink">{t('insegnanteProva')}</p> : null}

      {fase === 'chiuso' ? (
        <>
          {oggi.entrataMancante ? <p className="font-maven mt-3 text-[15px] text-kidville-ink">{t('insegnanteEntrataMancante')}</p> : null}
          {eseguibile ? (
            <Btn size="lg" className="mt-3 h-16 w-full text-lg" aria-disabled={inVolo} onClick={apri}>
              {inVolo ? t('insegnanteInvio') : t(prossimo === 'entrata' ? 'insegnanteEntrata' : 'insegnanteUscita')}
            </Btn>
          ) : (
            <p className="font-maven mt-3 text-[15px] font-semibold text-kidville-green">{t('insegnanteGiornataCompleta')}</p>
          )}
        </>
      ) : null}

      {fase !== 'chiuso' && prossimo ? (
        <div className="mt-3">
          <LettoreQr
            attivo={lettoreAttivo}
            onCodice={(codice) => void invia(prossimo, 'qr', codice)}
            onNonDisponibile={() => {
              // Può arrivare più volte: si imposta e basta, senza toccare le cifre già scritte.
              setLettoreRotto(true)
              setFase('cifre')
            }}
          />
          {fase === 'cifre' ? (
            <div className="mt-3">
              <label htmlFor="timbratura-cifre" className="font-maven block text-[15px] font-semibold text-kidville-ink">
                {t('insegnanteCodiceEtichetta')}
              </label>
              <p className="font-maven text-sm text-kidville-ink">{t('insegnanteCodiceAiuto')}</p>
              <input
                id="timbratura-cifre"
                ref={campoRef}
                value={cifre}
                readOnly={inVolo}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={CIFRE}
                autoFocus
                onChange={(ev) => {
                  const v = ev.target.value.replace(/\D/g, '').slice(0, CIFRE)
                  setCifre(v)
                  if (v.length === CIFRE) void invia(prossimo, 'cifre', v)
                }}
                className="font-maven mt-2 h-16 w-full rounded-2xl border border-kidville-green bg-kidville-white text-center text-3xl font-bold tracking-[0.4em] text-kidville-ink"
              />
            </div>
          ) : null}
          {messaggioEsito}
          <div className="mt-3 flex flex-col gap-2">
            {fase === 'lettore' && !lettoreAttivo ? (
              <Btn size="lg" className="w-full" aria-disabled={inVolo} onClick={() => !inVoloRef.current && setLettoreAttivo(true)}>
                {t('insegnanteRiprova')}
              </Btn>
            ) : null}
            {fase === 'lettore' ? (
              <Btn
                variant="ghost"
                size="lg"
                className="w-full"
                onClick={() => {
                  setLettoreAttivo(false)
                  setFase('cifre')
                }}
              >
                {t('insegnanteScriviCodice')}
              </Btn>
            ) : null}
            {fase === 'cifre' && !lettoreRotto ? (
              <Btn
                variant="ghost"
                size="lg"
                className="w-full"
                onClick={() => {
                  setEsito(null)
                  setLettoreAttivo(true)
                  setFase('lettore')
                }}
              >
                {t('insegnanteLeggiQr')}
              </Btn>
            ) : null}
            <Btn variant="ghost" size="md" className="w-full" onClick={chiudi}>
              {t('insegnanteAnnulla')}
            </Btn>
          </div>
        </div>
      ) : null}

      {fase === 'chiuso' ? messaggioEsito : null}

      {oggi.timbrature.length > 0 ? (
        <ul className="font-maven mt-3 space-y-1 border-t border-kidville-green-soft pt-3 text-[15px] text-kidville-ink">
          {oggi.timbrature.map((x) => (
            <li key={`${x.verso}-${x.avvenutaIl}`}>
              {t(x.verso === 'entrata' ? 'insegnanteVersoEntrata' : 'insegnanteVersoUscita')} {ora(x.avvenutaIl)}
              {suffissoSede(x.sedeNome)}
            </li>
          ))}
        </ul>
      ) : null}

      <Link href="/teacher/timbrature" className="font-maven mt-3 inline-block text-[15px] font-semibold text-kidville-green underline">
        {t('insegnanteIlMioMese')}
      </Link>
    </Card>
  )
}
