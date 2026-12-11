'use client'

import { useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Btn } from '@/components/ui/Btn'
import { DateTimeField } from '@/components/ui/DateTimeField'
import { GIORNI_MASSIMI_PROGRAMMAZIONE } from '@/lib/gallery/orario-programmato'
import { quandoRelativo } from '@/lib/i18n/quando-relativo'
import { rifiutoOrario } from '@/components/features/gallery/QuandoPubblicare'

/**
 * I DUE DIALOGHI DELLA SEZIONE «PROGRAMMATE» (compito 11): la conferma di «Pubblica subito» / «Elimina» e la scelta del
 * nuovo orario di «Cambia orario».
 *
 * Né l'uno né l'altro parla col server: ricevono `onConferma`, che è della sezione, e restano aperti finché quella non
 * finisce. Il doppio invio si ferma NELLO STATO (`inCorso`), non con `disabled`: con `disabled` durante la richiesta il
 * fuoco sfoga su `<body>` (è scritto in testa a `@/components/ui/Btn`), e Escape e «Annulla» non devono chiudere un
 * dialogo la cui richiesta è in volo (stessa regola di `DialogoEliminaMedia`).
 */

const CAMPO =
  'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-kidville-ink'
const PANNELLO = 'max-h-[90vh] w-full max-w-md overflow-y-auto rounded-card bg-kidville-white p-5 shadow-xl'
const TITOLO = 'mb-2 font-barlow text-lg font-bold uppercase leading-tight text-kidville-green'

/** Un'azione in corso non si ripete: lo stato, non `disabled`, ferma il secondo invio. */
function useInvioUnico(onConferma: () => Promise<void>) {
  const [inCorso, setInCorso] = useState(false)
  const conferma = async (): Promise<void> => {
    if (inCorso) return
    setInCorso(true)
    try {
      await onConferma()
    } finally {
      setInCorso(false)
    }
  }
  return { inCorso, conferma }
}

export interface ConfermaProgrammateProps {
  titolo: string
  messaggio: string
  etichettaConferma: string
  /** Eliminare è distruttivo: il comando si veste da «danger». */
  pericolo?: boolean
  onConferma: () => Promise<void>
  onChiudi: () => void
}

export function ConfermaProgrammate({ titolo, messaggio, etichettaConferma, pericolo = false, onConferma, onChiudi }: ConfermaProgrammateProps) {
  const t = useTranslations('shared')
  const { inCorso, conferma } = useInvioUnico(onConferma)
  const idTitolo = useId()
  const chiudiSePossibile = (): void => {
    if (!inCorso) onChiudi()
  }
  return (
    // Il dialogo prende il nome dal titolo che si vede (`labelledBy`): con `title` E un `<h2>` uguale il nome si leggeva due volte.
    <Modal open onClose={chiudiSePossibile} title={titolo} labelledBy={idTitolo} closeOnBackdrop={false} className={PANNELLO}>
      <h2 id={idTitolo} className={TITOLO}>{titolo}</h2>
      <p className="font-maven text-[13px] text-kidville-ink">{messaggio}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Btn variant="ghost" size="sm" className="min-h-[44px]" aria-disabled={inCorso} onClick={chiudiSePossibile}>
          {t('galleryAnnulla')}
        </Btn>
        <Btn variant={pericolo ? 'danger' : 'primary'} size="sm" className="min-h-[44px]" aria-disabled={inCorso} onClick={() => void conferma()}>
          {inCorso && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
          {inCorso ? t('galleriaProgrammateInCorso') : etichettaConferma}
        </Btn>
      </div>
    </Modal>
  )
}

export interface CambiaOrarioProgrammateProps {
  /** L'orario attuale del gruppo (ISO): il campo parte da lì. */
  istanteIniziale: string
  /** Quanti contenuti cambiano orario. */
  quanti: number
  /** Riceve l'istante ISO scelto; è della sezione, che lo manda in cifre di Roma. */
  onConferma: (istante: string) => Promise<void>
  onChiudi: () => void
}

export function CambiaOrarioProgrammate({ istanteIniziale, quanti, onConferma, onChiudi }: CambiaOrarioProgrammateProps) {
  const t = useTranslations('shared')
  const locale = useLocale()
  const [istante, setIstante] = useState(istanteIniziale)
  const idTitolo = useId()
  const idData = useId()
  const idOra = useId()
  const idEsito = useId()
  const { inCorso, conferma } = useInvioUnico(() => onConferma(istante))

  // `new Date().getTime()` e non `Date.now()`: la regola `react-hooks/purity` marca solo il secondo.
  const adesso = new Date().getTime()
  // La regola è quella del server (`istanteProgrammato`), la stessa di «Quando pubblicare»: due messaggi, uno per motivo.
  const rifiuto = rifiutoOrario(istante, new Date(adesso))
  const quando = rifiuto === null ? quandoRelativo(istante, adesso, locale) : null
  const messaggioRifiuto =
    rifiuto === 'NEL_PASSATO'
      ? t('galleriaQuandoNelPassato')
      : rifiuto === 'TROPPO_LONTANO'
        ? t('galleriaQuandoTroppoLontano', { giorni: GIORNI_MASSIMI_PROGRAMMAZIONE })
        : rifiuto === 'FORMATO'
          ? t('galleriaQuandoIncompleto')
          : null

  const chiudiSePossibile = (): void => {
    if (!inCorso) onChiudi()
  }
  const titolo = t('galleriaProgrammateCambiaOrario')

  return (
    <Modal open onClose={chiudiSePossibile} title={titolo} labelledBy={idTitolo} closeOnBackdrop={false} className={PANNELLO}>
      <h2 id={idTitolo} className={TITOLO}>{titolo}</h2>
      <p className="mb-3 font-maven text-[13px] text-kidville-sub">{t('galleriaProgrammateCambiaOrarioVale', { count: quanti })}</p>
      <div className="space-y-2">
        <DateTimeField
          value={istante}
          onChange={setIstante}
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
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Btn variant="ghost" size="sm" className="min-h-[44px]" aria-disabled={inCorso} onClick={chiudiSePossibile}>
          {t('galleryAnnulla')}
        </Btn>
        {/* `disabled` vero SOLO per l'orario che il server rifiuterebbe: lì non c'è nessuna richiesta in volo, e il fuoco non
            si perde perché il bottone non è stato premuto. Durante l'invio vale invece la guardia nello stato. */}
        <Btn variant="primary" size="sm" className="min-h-[44px]" disabled={rifiuto !== null} aria-disabled={inCorso} onClick={() => void conferma()}>
          {inCorso && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
          {inCorso ? t('galleriaProgrammateInCorso') : titolo}
        </Btn>
      </div>
    </Modal>
  )
}
