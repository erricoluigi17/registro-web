'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { dataCivile } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { conTetto } from '@/lib/logging/tetto'
import { fuoriOrario, oraDiRoma } from '@/lib/timbrature/schermo-orario'
import { VERSIONE_BUNDLE } from '@/lib/versione/deploy'

/**
 * Lo schermo all'ingresso: QR grande, sotto le sei cifre, tempo rimasto di ciascuno.
 * Sfondo bianco e contrasto alto, perché si legge da due metri. Copre tutta la finestra (sopra anche eventuali avvisi
 * del registro) e non mostra altro.
 *
 * Se la rete manca o la risposta è un errore, QR e cifre spariscono: mai lasciare a schermo un codice vecchio che
 * qualcuno potrebbe fotografare. Riprova da solo.
 */

const RIPROVA_MS = 10_000
// Fuori orario, schermo scollegato e timbrature spente non cambiano da soli in pochi secondi: ogni 5 minuti basta, e
// non riempie `app_log` di rifiuti identici.
const LENTO_MS = 5 * 60_000
// Timbrature spente: chi accende la sede alle 7:55 deve vedere il codice entro un minuto.
const SPENTO_MS = 60_000
// Dopo il primo errore (un timeout, un singolo guasto di rete) si riprova presto; poi ogni 10 secondi.
const PRIMA_RIPROVA_MS = 2_000
const PAUSA_MINIMA_MS = 1_000
const CHIAVE_RICARICA = 'kv_schermo_ricaricato'
const CHIAVE_ULTIMA_RICARICA = 'kv_schermo_ultima_ricarica'
const DIECI_MINUTI_MS = 10 * 60_000

// Una richiesta (intestazioni E corpo) che non risponde entro 5 secondi è un errore: altrimenti un codice scaduto
// resterebbe a schermo.
const TEMPO_MASSIMO_MS = 5_000
// Il server accetta anche il codice della finestra appena passata: due secondi di tolleranza, non di più.
const MARGINE_MS = 2_000

/** `fetch` con il tetto di 5 secondi (`conTetto`: vale anche per la lettura del corpo, che si interrompe con il segnale). */
function fetchConTetto(url: string): Promise<Response> {
  return fetch(url, conTetto(url, { cache: 'no-store' }, TEMPO_MASSIMO_MS))
}

interface Dati {
  sede: string | null
  qr: string
  cifre: string
  qrScadeIl: number
  cifreScadeIl: number
}
type Stato = 'attesa' | 'ok' | 'errore' | 'fuori' | 'nonabbinato' | 'spento'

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
    logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-wake-lock-non-rilasciato', campi: { tipo: nomeErrore(err) } })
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
  const fallimenti = useRef(0) // errori di fila: il primo si riprova dopo 2 s
  const controlloInVolo = useRef(false)
  const ultimoControlloErrore = useRef(0)
  const versioneNotte = useRef(false) // una sola verifica del rilascio per notte
  const albaChiesta = useRef(false) // all'alba una sola richiesta, non una a ogni tic finché non risponde

  // Di notte il tic controlla l'ora del server: all'alba si richiede subito, senza aspettare i 5 minuti.
  const statoRef = useRef<Stato>('attesa')
  useEffect(() => {
    statoRef.current = stato
    if (stato !== 'fuori') albaChiesta.current = false
    if (stato === 'ok') versioneNotte.current = false // è giorno: la prossima notte si ricontrolla
  }, [stato])

  // L'orologio a schermo: un tic al secondo.
  useEffect(() => {
    const id = setInterval(() => {
      const ora = Date.now()
      setAdesso(ora)
      if (statoRef.current === 'fuori' && !albaChiesta.current && !fuoriOrario(new Date(ora + scarto.current))) {
        albaChiesta.current = true
        ripeti.current()
      }
    }, 1000)
    return () => clearInterval(id)
  }, [])

  // La pagina resta aperta per settimane e non passa mai da `ControlloVersione` (niente sessione, mai nascosta).
  // Confronta il suo bundle con il rilascio servito e si ricarica se sono diversi, in due casi soltanto:
  //  - di NOTTE (stato «fuori»), una volta per notte;
  //  - dopo un ERRORE, a qualunque ora, al massimo una volta ogni 10 minuti: un rilascio che cambia la risposta
  //    dell'API fa fallire il codice vecchio, e uno schermo che non mostra niente non perde niente a ricaricarsi.
  // Con i codici a schermo non si arriva mai qui: di giorno non si ricarica.
  const verificaRilascio = useCallback((origine: 'notte' | 'errore') => {
    if (!VERSIONE_BUNDLE || controlloInVolo.current) return
    if (origine === 'notte' && versioneNotte.current) return
    if (origine === 'errore') {
      const ora = Date.now()
      if (ora - ultimoControlloErrore.current < DIECI_MINUTI_MS) return
      ultimoControlloErrore.current = ora
    }
    controlloInVolo.current = true
    void (async () => {
      try {
        const res = await fetchConTetto('/api/versione')
        if (!res.ok) throw new Error(`versione-http-${res.status}`)
        const corpo = (await res.json()) as { versione?: string | null }
        // «Fatto per stanotte» solo dopo una lettura riuscita: se la rete manca si riprova al giro dopo.
        if (origine === 'notte') versioneNotte.current = true
        const servita = corpo.versione
        if (!servita || servita === VERSIONE_BUNDLE) return
        // Al massimo un tentativo al giorno (di Roma) per rilascio: niente cicli, ma neppure un rilascio perso per sempre
        // se la ricarica è finita su una copia vecchia in cache.
        const chiave = `${servita}|${dataCivile(new Date())}`
        if (sessionStorage.getItem(CHIAVE_RICARICA) === chiave) return
        // Qualunque sia la versione, mai due ricariche a meno di 10 minuti una dall'altra: il limite del controllo riparte
        // da zero a ogni ricarica, quindi serve una memoria che sopravviva (se il server servisse a turno due versioni).
        const ultima = Number(sessionStorage.getItem(CHIAVE_ULTIMA_RICARICA) ?? 0)
        if (Date.now() - ultima < DIECI_MINUTI_MS) return
        // La pagina deve essere raggiungibile: altrimenti al mattino resterebbe quella offline, che non torna da sola.
        const prova = await fetchConTetto('/schermo')
        if (!prova.ok) throw new Error(`schermo-http-${prova.status}`)
        sessionStorage.setItem(CHIAVE_RICARICA, chiave)
        sessionStorage.setItem(CHIAVE_ULTIMA_RICARICA, String(Date.now()))
        window.location.reload()
      } catch (err) {
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-ricarica-annullata', campi: { tipo: nomeErrore(err) } })
      } finally {
        controlloInVolo.current = false
      }
    })()
  }, [])

  const carica = useCallback(async () => {
    const mio = ++giro.current
    const prossimo = (ms: number) => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => ripeti.current(), Math.max(PAUSA_MINIMA_MS, ms))
    }
    // Si chiede SEMPRE: l'ora di Roma la decide il server (il computer può essere indietro o avanti). Di notte la
    // risposta c'è ma non si mostra, e si richiede ogni 5 minuti.
    try {
      // Un solo tetto per intestazioni E corpo: se il corpo si blocca, la lettura cade con lo stesso segnale.
      const url = '/api/schermo/codice'
      const res = await fetch(url, conTetto(url, { cache: 'no-store', credentials: 'same-origin' }, TEMPO_MASSIMO_MS))
      const j: RispostaCodice | null =
        res.status === 401 || res.status === 409 ? null : ((await res.json()) as RispostaCodice | null)
      if (mio !== giro.current) return
      if (res.status === 401 || res.status === 409) {
        setDati(null)
        setStato(res.status === 401 ? 'nonabbinato' : 'spento')
        if (eraOk.current) {
          logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-codice-non-disponibile', campi: { tipo: `risposta-${res.status}` } })
          eraOk.current = false
        }
        prossimo(res.status === 401 ? LENTO_MS : SPENTO_MS)
        return
      }
      if (!res.ok || !j || !j.qr || !j.cifre || typeof j.qrScadeTraMs !== 'number' || typeof j.cifreScadeTraMs !== 'number') {
        throw new Error(`risposta-${res.status}`)
      }
      const adessoLocale = Date.now()
      if (j.oraServer) {
        scarto.current = Date.parse(j.oraServer) - adessoLocale
        setScartoMs(scarto.current)
      }
      eraOk.current = true
      fallimenti.current = 0
      if (fuoriOrario(new Date(adessoLocale + scarto.current))) {
        setDati(null)
        setStato('fuori')
        albaChiesta.current = false // risponde ancora «notte»: il prossimo tic può richiedere di nuovo
        prossimo(LENTO_MS)
        verificaRilascio('notte')
        return
      }
      setDati({
        sede: j.sede ?? null,
        qr: j.qr,
        cifre: j.cifre,
        qrScadeIl: adessoLocale + j.qrScadeTraMs,
        cifreScadeIl: adessoLocale + j.cifreScadeTraMs,
      })
      setStato('ok')
      // Il prossimo giro cade quando scade il primo dei due.
      prossimo(Math.min(j.qrScadeTraMs, j.cifreScadeTraMs))
    } catch (err) {
      if (mio !== giro.current) return
      albaChiesta.current = false
      setDati(null)
      setStato('errore')
      if (eraOk.current) {
        // Una riga alla volta: ogni nuovo errore dopo un periodo buono. La riprova ogni 10 secondi non inonda il log.
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-codice-non-disponibile', campi: { tipo: nomeErrore(err) } })
        eraOk.current = false
      }
      prossimo(fallimenti.current++ === 0 ? PRIMA_RIPROVA_MS : RIPROVA_MS)
      verificaRilascio('errore')
    }
  }, [verificaRilascio])


  useEffect(() => {
    ripeti.current = () => void carica()
    ripeti.current()
    const giroRef = giro
    const timerRef = timer
    // Risveglio del computer, scheda di nuovo visibile, rete tornata: il timer può essere rimasto indietro di ore.
    // Si aggiorna l'ora a schermo (il codice vecchio sparisce) e si richiede subito.
    const risveglio = () => {
      if (document.visibilityState === 'hidden') {
        // Nascosta: il codice si toglie subito, così al ritorno non compare per un attimo quello vecchio.
        setDati(null)
        setStato((x) => (x === 'ok' ? 'attesa' : x))
        return
      }
      setAdesso(Date.now())
      ripeti.current()
    }
    document.addEventListener('visibilitychange', risveglio)
    window.addEventListener('online', risveglio)
    return () => {
      document.removeEventListener('visibilitychange', risveglio)
      window.removeEventListener('online', risveglio)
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
          logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-schermo-wake-lock-negato', campi: { tipo: nomeErrore(err) } })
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
  // Mai un codice scaduto: oltre la scadenza (più 2 s di margine) sparisce anche se la richiesta nuova è ancora in viaggio.
  const scaduto = dati !== null && adesso > Math.min(dati.qrScadeIl, dati.cifreScadeIl) + MARGINE_MS
  const mostraCodice = stato === 'ok' && dati !== null && !scaduto
  const nonDisponibile = stato === 'errore'
  // Codice scaduto con la richiesta nuova ancora in viaggio: stato neutro, il rosso solo dopo un errore o un timeout.
  const aggiorno = stato === 'ok' && scaduto

  return (
    <main
      data-testid="schermo-timbrature"
      className="fixed inset-0 z-[9000] flex flex-col items-center justify-between overflow-hidden bg-white px-6 py-[2vh] text-center text-black"
    >
      <header className="w-full">
        <p className="font-barlow font-extrabold uppercase tracking-wide text-kidville-green-ink text-[length:clamp(1.5rem,6vh,3rem)]">
          {dati?.sede ?? t('schermoTitolo')}
        </p>
        <p data-testid="schermo-ora" className="mt-1 font-maven font-bold tabular-nums text-black text-[length:clamp(1.25rem,4.5vh,2.25rem)]">
          {orologio}
        </p>
      </header>

      {/* Misure legate all'ALTEZZA utile (vh): su un portatile 1366×768, o con lo zoom di Windows al 125%, tutto resta
          a schermo senza scorrere. Da 900 px in su QR e cifre stanno una accanto all'altra. */}
      <section className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-[2vh] min-[900px]:flex-row min-[900px]:gap-[6vw]">
        {mostraCodice && dati ? (
          <>
            <div className="flex flex-col items-center gap-[1vh]">
              <p className="font-maven font-bold text-black text-[length:clamp(1.1rem,3.5vh,1.875rem)]">{t('schermoIstruzioneQr')}</p>
              <div className="rounded-2xl border-4 border-black bg-white p-2">
                {immagine && dati && immagine.testo === dati.qr ? (
                  // Un'immagine disegnata dal browser a partire dal testo del QR: niente da ottimizzare.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={immagine.url}
                    alt={t('schermoQrEtichetta')}
                    width={400}
                    height={400}
                    className="block aspect-square h-[clamp(240px,46vh,440px)] w-[clamp(240px,46vh,440px)] max-w-[70vw]"
                    style={{ imageRendering: 'pixelated' }}
                  />
                ) : (
                  <div className="aspect-square h-[clamp(240px,46vh,440px)] w-[clamp(240px,46vh,440px)] max-w-[70vw]" aria-hidden="true" />
                )}
              </div>
              <p data-testid="schermo-scade-qr" className="font-maven font-semibold tabular-nums text-black text-[length:clamp(1rem,3vh,1.5rem)]">
                {t('schermoScadeTra', { secondi: secondiRimasti(dati.qrScadeIl, adesso) })}
              </p>
            </div>
            <div className="flex flex-col items-center gap-[1vh]">
              <p className="font-maven font-bold text-black text-[length:clamp(1.1rem,3.5vh,1.875rem)]">{t('schermoIstruzioneCifre')}</p>
              <p
                data-testid="schermo-cifre"
                className="font-barlow font-extrabold leading-none tracking-[0.1em] tabular-nums text-black text-[length:clamp(3.5rem,15vh,9rem)]"
              >
                {dati.cifre}
              </p>
              <p data-testid="schermo-scade-cifre" className="font-maven font-semibold tabular-nums text-black text-[length:clamp(1rem,3vh,1.5rem)]">
                {t('schermoScadeTra', { secondi: secondiRimasti(dati.cifreScadeIl, adesso) })}
              </p>
            </div>
          </>
        ) : stato === 'fuori' ? (
          <p data-testid="schermo-fuori-orario" className="font-barlow text-7xl font-extrabold uppercase text-black">
            {t('schermoFuoriOrario')}
          </p>
        ) : stato === 'nonabbinato' ? (
          <p role="alert" data-testid="schermo-non-abbinato" className="max-w-3xl font-maven text-4xl font-bold leading-tight text-kidville-error-strong">
            {t('schermoNonAbbinato')}
          </p>
        ) : stato === 'spento' ? (
          <p data-testid="schermo-spento" className="max-w-3xl font-maven text-4xl font-bold leading-tight text-black">
            {t('schermoSpento')}
          </p>
        ) : aggiorno ? (
          <p data-testid="schermo-aggiorno" className="font-maven text-4xl font-bold text-black">
            {t('schermoAggiorno')}
          </p>
        ) : nonDisponibile ? (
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
