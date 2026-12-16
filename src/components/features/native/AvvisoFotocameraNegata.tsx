'use client'

import { useCallback, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Capacitor } from '@capacitor/core'

/**
 * Spiegazione «la fotocamera non è consentita», solo nell'app ANDROID.
 *
 * Perché esiste: dall'app 1.3 il manifest dichiara CAMERA (serve al lettore QR delle timbrature) e Capacitor
 * cambia strada — `LegacyCameraFlow` chiede il permesso a runtime e, se la persona lo nega, rifiuta con
 * «User denied access to camera». Prima, senza CAMERA dichiarato, lo scatto passava dall'app Fotocamera di
 * sistema e non chiedeva niente. I dieci punti che usano `ScattaFotoButton` non gestivano il rifiuto: il
 * bottone sembrava morto. Un solo aiuto, usato da `ScattaFotoButton` e dagli host che usano `useImagePicker`.
 *
 * iOS non c'entra: il suo permesso c'era già, e il comportamento non è cambiato.
 *
 * L'avviso è `fixed` in basso: non sposta i bottoni degli host, che stanno in righe strette.
 */
export function useAvvisoFotocameraNegata(): {
  /** Da chiamare con il codice che `scegliFotoNativa` passa a `onErrore`. */
  segnala: (codice: 'permesso_negato' | 'errore') => void
  /** Da chiamare quando un tentativo parte: toglie il messaggio vecchio. */
  azzera: () => void
  avviso: ReactNode
} {
  const t = useTranslations('shared')
  const [visibile, setVisibile] = useState(false)

  const segnala = useCallback((codice: 'permesso_negato' | 'errore') => {
    if (codice === 'permesso_negato' && Capacitor.getPlatform() === 'android') setVisibile(true)
  }, [])
  const azzera = useCallback(() => setVisibile(false), [])

  const avviso = visibile ? (
    <div
      role="alert"
      // Sopra la barra in basso (BottomNav/TeacherBottomNav/AdminBottomNav): fixed a `bottom-4` ne coprirebbe le ultime righe,
      // cioè proprio quelle che spiegano come riattivare la fotocamera. Stessa formula di `AvvisiSettimanaliApp`.
      style={{ bottom: 'calc(var(--kv-bottomnav-h, 72px) + 8px)' }}
      className="fixed inset-x-3 z-50 flex items-start gap-3 rounded-2xl border border-kidville-line bg-kidville-white p-4 shadow-lg"
    >
      <p className="font-maven flex-1 text-sm text-kidville-ink">{t('fotocameraNegata')}</p>
      <button
        type="button"
        onClick={azzera}
        className="font-maven rounded-pill px-3 py-1 text-sm font-bold text-kidville-green"
      >
        {t('fotocameraNegataChiudi')}
      </button>
    </div>
  ) : null

  return { segnala, azzera, avviso }
}
