'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { fuoriOrario, oraDiRoma } from '@/lib/timbrature/schermo-orario'

/**
 * Lo schermo all'ingresso: QR grande, sotto le sei cifre, tempo rimasto di ciascuno.
 * Sfondo bianco e contrasto alto, perché si legge da due metri. Copre tutta la finestra (sopra anche eventuali avvisi
 * del registro) e non mostra altro.
 *
 * Se la rete manca o la risposta è un errore, QR e cifre spariscono: mai lasciare a schermo un codice vecchio che
 * qualcuno potrebbe fotografare. Riprova da solo.
 */

const RIPROVA_MS = 10_000
const FUORI_ORARIO_MS = 5 * 60_000
const PAUSA_MINIMA_MS = 1_000

interface Dati {
  sede: string | null
  qr: string
  cifre: string
  qrScadeIl: number
  cifreScadeIl: number
}
type Stato = 'attesa' | 'ok' | 'errore' | 'fuori'

interface RispostaCodice {
  sede?: string | null
  qr?: string
  cifre?: string
  qrScadeTraMs?: number
  cifreScadeTraMs?: number
  oraServer?: string
}

function secondiRimasti(scadeIl: number, adesso: number): number {
  return Math.max(0, Math.ceil((scadeIl - adesso) / 1000))
}

interface WakeLockSentinelLike { release: () => Promise<void> }
interface NavigatorConWakeLock {
  wakeLock?: { request: (tipo: 'screen') => Promise<WakeLockSentinelLike> }
}

function rilascia(blocco: WakeLockSentinelLike): void {
  blocco.release().catch((err: unknown) => {
    logClient({ livello: 'info', evento: 'js', messaggio: 'timbrature-schermo-wake-lock-non-rilasciato', campi: { tipo: nomeErrore(err) } })
  })
}

export function SchermoTimbrature() {
  const t = useTranslations('timbrature')
  const [dati, setDati] = useState<Dati | null>(null)
  const [stato, setStato] = useState<Stato>('attesa')
  const [adesso, setAdesso] = useState(() => Date.now())
  // L'immagine porta con sé il testo da cui è nata: se il QR cambia, quella vecchia non si mostra.
  const [immagine, setImmagine] = useState<{ testo: string; url: string } | null>(null)
  const [scartoMs, setScartoMs] = useState(0) // orologio del server meno quello del computer
  const scarto = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const giro = useRef(0)
  const ripeti = useRef<() => void>(() => undefined)
  const eraOk = useRef(true)

  // L'orologio a schermo: un tic al secondo.
  useEffect(() => {
    const id = setInterval(() => setAdesso(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const carica = useCallback(async () => {
    const mio = ++giro.current
    const prossimo = (ms: number) => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => ripeti.current(), Math.max(PAUSA_MINIMA_MS, ms))
    }
    const ora = Date.now() + scarto.current
    if (fuoriOrario(new Date(ora))) {
      setDati(null)
      setStato('fuori')
      prossimo(FUORI_ORARIO_MS)
      return
    }
    try {
      const res = await fetch('/api/schermo/codice', { cache: 'no-store', credentials: 'same-origin' })
      if (mio !== giro.current) return
      const j = (await res.json().catch(() => null)) as RispostaCodice | null
      if (mio !== giro.current) return
      if (!res.ok || !j || !j.qr || !j.cifre || typeof j.qrScadeTraMs !== 'number' || typeof j.cifreScadeTraMs !== 'number') {
        throw new Error(`risposta-${res.status}`)
      }
      const adessoLocale = Date.now()
      if (j.oraServer) {
        scarto.current = Date.parse(j.oraServer) - adessoLocale
        setScartoMs(scarto.current)
      }
      setDati({
        sede: j.sede ?? null,
        qr: j.qr,
        cifre: j.cifre,
        qrScadeIl: adessoLocale + j.qrScadeTraMs,
        cifreScadeIl: adessoLocale + j.cifreScadeTraMs,
      })
      setStato('ok')
      eraOk.current = true
      // Il prossimo giro cade quando scade il primo dei due.
      prossimo(Math.min(j.qrScadeTraMs, j.cifreScadeTraMs))
    } catch (err) {
      if (mio !== giro.current) return
      setDati(null)
      setStato('errore')
      if (eraOk.current) {
        // Una riga alla volta: ogni nuovo errore dopo un periodo buono. La riprova ogni 10 secondi non inonda il log.
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-codice-non-disponibile', campi: { tipo: nomeErrore(err) } })
        eraOk.current = false
      }
      prossimo(RIPROVA_MS)
    }
  }, [])

  useEffect(() => {
    ripeti.current = () => void carica()
    ripeti.current()
    const giroRef = giro
    const timerRef = timer
    return () => {
      giroRef.current++
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [carica])

  // Il QR si disegna nel browser: la libreria si carica solo qui.
  useEffect(() => {
    if (!dati) return
    let vivo = true
    const testo = dati.qr
    import('qrcode')
      .then((m) => m.toDataURL(testo, { errorCorrectionLevel: 'M', margin: 2, width: 640, color: { dark: '#000000', light: '#FFFFFF' } }))
      .then((url) => {
        if (vivo) setImmagine({ testo, url })
      })
      .catch((err: unknown) => {
        if (!vivo) return
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-qr-non-disegnato', campi: { tipo: nomeErrore(err) } })
      })
    return () => {
      vivo = false
    }
  }, [dati])

  // Schermo acceso: dove il browser lo permette. Si riprende dopo ogni cambio di scheda.
  useEffect(() => {
    const nav = navigator as unknown as NavigatorConWakeLock
    if (!nav.wakeLock) return
    let blocco: WakeLockSentinelLike | null = null
    let vivo = true
    const chiedi = () => {
      nav.wakeLock!
        .request('screen')
        .then((b) => {
          if (vivo) blocco = b
          else rilascia(b)
        })
        .catch((err: unknown) => {
          logClient({ livello: 'info', evento: 'js', messaggio: 'timbrature-schermo-wake-lock-negato', campi: { tipo: nomeErrore(err) } })
        })
    }
    const alCambio = () => {
      if (document.visibilityState === 'visible') chiedi()
    }
    chiedi()
    document.addEventListener('visibilitychange', alCambio)
    return () => {
      vivo = false
      document.removeEventListener('visibilitychange', alCambio)
      if (blocco) rilascia(blocco)
    }
  }, [])

  const istante = new Date(adesso + scartoMs)
  const orologio = oraDiRoma(istante).testo
  const mostraCodice = stato === 'ok' && dati !== null

  return (
    <main
      data-testid="schermo-timbrature"
      className="fixed inset-0 z-[2147483000] flex flex-col items-center justify-between overflow-hidden bg-white px-6 py-8 text-center text-black"
    >
      <header className="w-full">
        <p className="font-barlow text-5xl font-extrabold uppercase tracking-wide text-kidville-green-ink">
          {dati?.sede ?? t('schermoTitolo')}
        </p>
        <p data-testid="schermo-ora" className="mt-2 font-maven text-4xl font-bold tabular-nums text-black">
          {orologio}
        </p>
      </header>

      <section className="flex flex-col items-center gap-6">
        {mostraCodice && dati ? (
          <>
            <p className="font-maven text-3xl font-bold text-black">{t('schermoIstruzioneQr')}</p>
            <div className="rounded-2xl border-4 border-black bg-white p-3">
              {immagine && dati && immagine.testo === dati.qr ? (
                // Un'immagine disegnata dal browser a partire dal testo del QR: niente da ottimizzare.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={immagine.url}
                  alt={t('schermoQrEtichetta')}
                  width={400}
                  height={400}
                  className="block aspect-square h-[400px] w-[400px] max-w-[70vw]"
                  style={{ imageRendering: 'pixelated' }}
                />
              ) : (
                <div className="aspect-square h-[400px] w-[400px] max-w-[70vw]" aria-hidden="true" />
              )}
            </div>
            <p data-testid="schermo-scade-qr" className="font-maven text-2xl font-semibold tabular-nums text-black">
              {t('schermoScadeTra', { secondi: secondiRimasti(dati.qrScadeIl, adesso) })}
            </p>
            <p className="font-maven text-3xl font-bold text-black">{t('schermoIstruzioneCifre')}</p>
            <p
              data-testid="schermo-cifre"
              className="font-barlow text-[9rem] font-extrabold leading-none tracking-[0.12em] tabular-nums text-black"
            >
              {dati.cifre}
            </p>
            <p data-testid="schermo-scade-cifre" className="font-maven text-2xl font-semibold tabular-nums text-black">
              {t('schermoScadeTra', { secondi: secondiRimasti(dati.cifreScadeIl, adesso) })}
            </p>
          </>
        ) : stato === 'fuori' ? (
          <p data-testid="schermo-fuori-orario" className="font-barlow text-7xl font-extrabold uppercase text-black">
            {t('schermoFuoriOrario')}
          </p>
        ) : stato === 'errore' ? (
          <p
            role="alert"
            data-testid="schermo-non-disponibile"
            className="max-w-3xl font-maven text-5xl font-bold leading-tight text-kidville-error-strong"
          >
            {t('schermoNonDisponibile')}
          </p>
        ) : null}
      </section>

      <div aria-hidden="true" />
    </main>
  )
}
