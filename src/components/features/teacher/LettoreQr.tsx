'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Capacitor } from '@capacitor/core'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { confrontaVersioni, leggiVersione } from '@/lib/native/aggiornamento-app'

// Lettore del QR dello schermo all'ingresso. Nessuna immagine esce dal telefono né viene salvata:
// il fotogramma passa dal canvas a `jsqr` e basta (spec timbrature, §privacy).

export type MotivoNonDisponibile = 'negato' | 'assente' | 'non_supportato' | 'errore'

/** Il QR porta `KVT1:` + 16 caratteri base64url; qualunque altro QR (anche di un'altra scuola) non vale. */
const FORMATO_QR = /^KVT1:([A-Za-z0-9_-]{16})$/
const INTERVALLO_MS = 125 // circa 8 fotogrammi al secondo
const LATO_MAX = 640
/** Quanto si aspetta una richiesta di un altro giro prima di dichiararla appesa e chiedere di nuovo. */
const ATTESA_RICHIESTA_MS = 20_000
/** Quanto può restare senza risposta la PROPRIA richiesta prima di una riga di log (la persona può star leggendo il dialogo). */
const RICHIESTA_LENTA_MS = 30_000
/** Android toglie la fotocamera alle app in secondo piano: la fine della traccia può arrivare un attimo prima del cambio di visibilità. */
const PAUSA_FINE_TRACCIA_MS = 300
/** Dalla 1.3 il manifest Android dichiara CAMERA; la 1.2 no, e il sistema nega senza nemmeno mostrare il dialogo. */
const PRIMA_VERSIONE_ANDROID_CON_CAMERA = '1.3'

function motivoDaErrore(err: unknown): MotivoNonDisponibile {
  const nome = err instanceof Error ? err.name : ''
  if (nome === 'NotAllowedError' || nome === 'SecurityError' || nome === 'PermissionDeniedError') return 'negato'
  if (nome === 'NotFoundError' || nome === 'DevicesNotFoundError' || nome === 'OverconstrainedError') return 'assente'
  return 'errore'
}

/** true solo se SIAMO sull'app Android e la sua versione è più vecchia della 1.3. Versione illeggibile → false: si prova la fotocamera. */
async function androidSenzaCamera(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false
  try {
    // `leggiVersione` restituisce il risultato di `getInfo`, mai il plugin (una Promise risolta con un plugin Capacitor resta appesa).
    const v = await leggiVersione()
    if (v === 'timeout') return false
    return confrontaVersioni(v, PRIMA_VERSIONE_ANDROID_CON_CAMERA) === -1
  } catch (err) {
    logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-lettore-versione-illeggibile', campi: { tipo: nomeErrore(err) } })
    return false
  }
}

export function LettoreQr(p: {
  attivo: boolean
  onCodice: (codice: string) => void
  onNonDisponibile: (motivo: MotivoNonDisponibile) => void
}) {
  const t = useTranslations('timbrature')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  // Lo stream corrente, a livello di componente: se il <video> si rimonta (callback ref qui sotto) lo si riattacca.
  const streamRef = useRef<MediaStream | null>(null)
  // La `getUserMedia` ancora in volo: `BridgeWebChromeClient` tiene UN solo `permissionListener`, quindi due richieste insieme
  // lascerebbero appesa la prima. Chi vuole chiedere ne aspetta la fine.
  const inVoloRef = useRef<Promise<unknown> | null>(null)
  const [esito, setEsito] = useState<{ motivo: MotivoNonDisponibile; aggiorna: boolean } | null>(null)
  // Le funzioni del genitore cambiano a ogni render: si leggono da qui, senza riavviare la fotocamera.
  const richiami = useRef({ onCodice: p.onCodice, onNonDisponibile: p.onNonDisponibile })
  useEffect(() => {
    richiami.current = { onCodice: p.onCodice, onNonDisponibile: p.onNonDisponibile }
  })

  const agganciaVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current
      Promise.resolve(el.play()).catch(err => {
        logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-lettore-riattacco-video', campi: { tipo: nomeErrore(err) } })
      })
    }
  }, [])

  const { attivo } = p
  useEffect(() => {
    if (!attivo) return
    let vivo = true
    let consegnato = false
    let avviando = false
    let riavvia = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let giro = 0
    const apertoAlle = Date.now()
    // I timer dell'effetto: allo smontaggio si annullano tutti. Chi stava aspettando la richiesta di un altro giro resta sospeso finché quella non risponde (poi vede `superato()` e esce): non viene sbloccato.
    const annullatori = new Set<() => void>()
    const timerPulibile = (f: () => void, ms: number) => {
      const id = setTimeout(() => { annullatori.delete(annulla); f() }, ms)
      const annulla = () => { clearTimeout(id); annullatori.delete(annulla) }
      annullatori.add(annulla)
      return annulla
    }
    const attendiConTetto = (p: Promise<unknown>, ms: number) =>
      new Promise<'finita' | 'scaduta'>(risolvi => {
        const annulla = timerPulibile(() => risolvi('scaduta'), ms)
        void p.then(() => { annulla(); risolvi('finita') })
      })

    const ferma = () => {
      giro++
      if (timer) clearTimeout(timer)
      timer = null
      stream?.getTracks().forEach(tr => tr.stop())
      stream = null
      streamRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const nonDisponibile = (m: MotivoNonDisponibile, opzioni?: { err?: unknown; aggiorna?: boolean }) => {
      if (!vivo) return
      ferma()
      // `errore` è un guasto vero, il rifiuto o l'assenza della fotocamera sono scelte o fatti del telefono: livelli diversi.
      logClient({
        livello: m === 'errore' ? 'error' : 'warn',
        evento: 'js',
        messaggio: 'timbrature-lettore-non-disponibile',
        campi: {
          esito: m,
          ms: Date.now() - apertoAlle,
          ...(opzioni?.aggiorna ? { operazione: 'app-da-aggiornare' } : {}),
          ...(opzioni?.err ? { tipo: nomeErrore(opzioni.err) } : {}),
        },
      })
      setEsito({ motivo: m, aggiorna: opzioni?.aggiorna === true })
      richiami.current.onNonDisponibile(m)
    }

    const avvia = async () => {
      const mio = ++giro
      const superato = () => !vivo || mio !== giro
      avviando = true
      setEsito(null)
      try {
        if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
          nonDisponibile('non_supportato')
          return
        }
        if (await androidSenzaCamera()) {
          if (superato()) return
          nonDisponibile('non_supportato', { aggiorna: true })
          return
        }
        if (superato()) return
        let jsQR: typeof import('jsqr').default
        try {
          jsQR = (await import('jsqr')).default
        } catch (err) {
          if (!superato()) nonDisponibile('errore', { err })
          return
        }
        if (superato()) return
        // Una richiesta alla volta: se un'altra è ancora in volo (la persona sta decidendo sul permesso), si aspetta.
        while (inVoloRef.current) {
          const corrente = inVoloRef.current
          const esito = await attendiConTetto(corrente.catch(() => undefined), ATTESA_RICHIESTA_MS)
          if (superato()) return
          if (esito === 'scaduta') {
            // Una richiesta che non risponde mai non deve lasciare «Riprova» fermo su un riquadro nero: si libera il lucchetto.
            logClient({
              livello: 'error',
              evento: 'js',
              messaggio: 'timbrature-lettore-richiesta-appesa',
              campi: { esito: 'appesa', ms: Date.now() - apertoAlle },
            })
            if (inVoloRef.current === corrente) inVoloRef.current = null
          }
        }
        const richiesta = navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        inVoloRef.current = richiesta
        // Solo una riga di log: la richiesta NON si annulla, la persona può star leggendo il dialogo.
        const annullaLenta = timerPulibile(() => {
          logClient({
            livello: 'warn',
            evento: 'js',
            messaggio: 'timbrature-lettore-richiesta-lenta',
            campi: { esito: 'lenta', ms: Date.now() - apertoAlle },
          })
        }, RICHIESTA_LENTA_MS)
        let s: MediaStream
        try {
          s = await richiesta
        } catch (err) {
          if (!superato()) nonDisponibile(motivoDaErrore(err), { err })
          return
        } finally {
          annullaLenta()
          if (inVoloRef.current === richiesta) inVoloRef.current = null
        }
        // Smontato (o fermato) mentre la persona decideva sul permesso: la fotocamera appena aperta si spegne subito.
        if (superato()) {
          s.getTracks().forEach(tr => tr.stop())
          return
        }
        stream = s
        streamRef.current = s
        // Una traccia che finisce da sola (un'altra app prende la fotocamera, una telefonata) lascerebbe l'anteprima ferma in silenzio.
        s.getTracks().forEach(tr =>
          tr.addEventListener('ended', () => {
            // Se la fine arriva prima del «nascosto» non è un guasto: si aspetta un attimo e si guarda se l'app è ancora in primo piano.
            timerPulibile(() => {
              if (stream === s && !consegnato && !superato() && !document.hidden) nonDisponibile('errore')
            }, PAUSA_FINE_TRACCIA_MS)
          }),
        )
        const video = videoRef.current
        if (video) {
          video.srcObject = s
          Promise.resolve(video.play()).catch(err => {
            if (stream === s) nonDisponibile('errore', { err })
          })
        }
        const canvas = document.createElement('canvas')
        const tick = () => {
          if (superato() || consegnato) return
          const v = videoRef.current
          if (v && v.videoWidth > 0 && v.videoHeight > 0) {
            const scala = Math.min(1, LATO_MAX / Math.max(v.videoWidth, v.videoHeight))
            const w = Math.round(v.videoWidth * scala)
            const h = Math.round(v.videoHeight * scala)
            canvas.width = w
            canvas.height = h
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            if (ctx) {
              ctx.drawImage(v, 0, 0, w, h)
              const img = ctx.getImageData(0, 0, w, h)
              const r = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })
              const m = r ? FORMATO_QR.exec(r.data) : null
              if (m) {
                consegnato = true
                ferma()
                // Serve a misurare quante letture riescono e in quanto tempo. Mai il codice.
                logClient({
                  livello: 'warn',
                  evento: 'js',
                  messaggio: 'timbrature-lettore-codice-letto',
                  campi: { esito: 'ok', ms: Date.now() - apertoAlle },
                })
                richiami.current.onCodice(m[1])
                return
              }
            }
          }
          timer = setTimeout(tick, INTERVALLO_MS)
        }
        tick()
      } finally {
        avviando = false
        // Tornati dal secondo piano mentre una richiesta era in volo: riparte ora, una volta sola.
        if (riavvia) {
          riavvia = false
          if (vivo && !consegnato && !stream && !document.hidden) void avvia()
        }
      }
    }

    // App in secondo piano: fotocamera spenta; al ritorno riparte, se il codice non è ancora stato letto.
    const suVisibilita = () => {
      if (document.hidden) {
        ferma()
        return
      }
      if (!vivo || consegnato || stream) return
      if (avviando) riavvia = true // una richiesta è già in volo: non se ne lancia una seconda
      else void avvia()
    }
    document.addEventListener('visibilitychange', suVisibilita)
    void avvia()

    return () => {
      vivo = false
      document.removeEventListener('visibilitychange', suVisibilita)
      annullatori.forEach(annulla => annulla())
      ferma()
    }
  }, [attivo])

  const testi: Record<MotivoNonDisponibile, string> = {
    negato: t('lettoreNegato'),
    assente: t('lettoreAssente'),
    non_supportato: t('lettoreNonSupportato'),
    errore: t('lettoreErrore'),
  }

  return (
    <div>
      {attivo && !esito ? (
        <>
          <video
            ref={agganciaVideo}
            playsInline
            muted
            aria-label={t('lettoreVideoEtichetta')}
            className="aspect-[4/3] w-full rounded-2xl bg-kidville-ink object-cover"
          />
          <p className="font-maven mt-2 text-sm text-kidville-ink">{t('lettoreIstruzione')}</p>
        </>
      ) : null}
      {attivo && esito ? (
        <p role="status" className="font-maven text-sm text-kidville-ink">
          {esito.aggiorna ? t('lettoreAggiorna') : testi[esito.motivo]}
        </p>
      ) : null}
    </div>
  )
}
