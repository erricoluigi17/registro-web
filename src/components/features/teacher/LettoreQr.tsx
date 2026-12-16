'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { logClient, nomeErrore } from '@/lib/logging/client'

// Lettore del QR dello schermo all'ingresso. Nessuna immagine esce dal telefono né viene salvata:
// il fotogramma passa dal canvas a `jsqr` e basta (spec timbrature, §privacy).

export type MotivoNonDisponibile = 'negato' | 'assente' | 'non_supportato' | 'errore'

/** Il QR porta `KVT1:` + 16 caratteri base64url; qualunque altro QR (anche di un'altra scuola) non vale. */
const FORMATO_QR = /^KVT1:([A-Za-z0-9_-]{16})$/
const INTERVALLO_MS = 125 // circa 8 fotogrammi al secondo
const LATO_MAX = 640

function motivoDaErrore(err: unknown): MotivoNonDisponibile {
  const nome = err instanceof Error ? err.name : ''
  if (nome === 'NotAllowedError' || nome === 'SecurityError' || nome === 'PermissionDeniedError') return 'negato'
  if (nome === 'NotFoundError' || nome === 'DevicesNotFoundError' || nome === 'OverconstrainedError') return 'assente'
  return 'errore'
}

export function LettoreQr(p: {
  attivo: boolean
  onCodice: (codice: string) => void
  onNonDisponibile: (motivo: MotivoNonDisponibile) => void
}) {
  const t = useTranslations('timbrature')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [motivo, setMotivo] = useState<MotivoNonDisponibile | null>(null)
  // Le funzioni del genitore cambiano a ogni render: si leggono da qui, senza riavviare la fotocamera.
  const richiami = useRef({ onCodice: p.onCodice, onNonDisponibile: p.onNonDisponibile })
  useEffect(() => {
    richiami.current = { onCodice: p.onCodice, onNonDisponibile: p.onNonDisponibile }
  })

  const { attivo } = p
  useEffect(() => {
    if (!attivo) return
    let vivo = true
    let consegnato = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let giro = 0

    const ferma = () => {
      giro++
      if (timer) clearTimeout(timer)
      timer = null
      stream?.getTracks().forEach(tr => tr.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const nonDisponibile = (m: MotivoNonDisponibile, err?: unknown) => {
      if (!vivo) return
      logClient({
        livello: 'warn',
        evento: 'js',
        messaggio: 'timbrature-lettore-non-disponibile',
        campi: { esito: m, ...(err ? { tipo: nomeErrore(err) } : {}) },
      })
      setMotivo(m)
      richiami.current.onNonDisponibile(m)
    }

    const avvia = async () => {
      const mio = ++giro
      setMotivo(null)
      if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
        nonDisponibile('non_supportato')
        return
      }
      let jsQR: typeof import('jsqr').default
      try {
        jsQR = (await import('jsqr')).default
      } catch (err) {
        nonDisponibile('errore', err)
        return
      }
      let s: MediaStream
      try {
        s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
      } catch (err) {
        nonDisponibile(motivoDaErrore(err), err)
        return
      }
      // Smontato (o fermato) mentre la persona decideva sul permesso: la fotocamera appena aperta si spegne subito.
      if (!vivo || mio !== giro) {
        s.getTracks().forEach(tr => tr.stop())
        return
      }
      stream = s
      const video = videoRef.current
      if (video) {
        video.srcObject = s
        Promise.resolve(video.play()).catch(err => {
          logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-lettore-play', campi: { tipo: nomeErrore(err) } })
        })
      }
      const canvas = document.createElement('canvas')
      const tick = () => {
        if (!vivo || mio !== giro || consegnato) return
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
              richiami.current.onCodice(m[1])
              return
            }
          }
        }
        timer = setTimeout(tick, INTERVALLO_MS)
      }
      tick()
    }

    // App in secondo piano: fotocamera spenta; al ritorno riparte, se il codice non è ancora stato letto.
    const suVisibilita = () => {
      if (document.hidden) ferma()
      else if (!stream && !consegnato && vivo) void avvia()
    }
    document.addEventListener('visibilitychange', suVisibilita)
    void avvia()

    return () => {
      vivo = false
      document.removeEventListener('visibilitychange', suVisibilita)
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
      {attivo && !motivo ? (
        <>
          <video
            ref={videoRef}
            playsInline
            muted
            aria-label={t('lettoreVideoEtichetta')}
            className="aspect-[4/3] w-full rounded-2xl bg-kidville-ink object-cover"
          />
          <p className="font-maven mt-2 text-sm text-kidville-ink">{t('lettoreIstruzione')}</p>
        </>
      ) : null}
      {attivo && motivo ? (
        <p role="status" className="font-maven text-sm text-kidville-ink">
          {testi[motivo]}
        </p>
      ) : null}
    </div>
  )
}
