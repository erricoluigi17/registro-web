'use client'

import { useId, type Ref } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Film } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Btn } from '@/components/ui/Btn'
import { quandoRelativo } from '@/lib/i18n/quando-relativo'

/**
 * «APRI E CORREGGI» — i contenuti fermi della galleria, uno per uno (compito 11 di «Galleria — pubblicazione programmata»).
 *
 * Un contenuto è FERMO quando il giro non l'ha potuto far uscire (`trattenuta_il`): manca la liberatoria di un bambino
 * taggato, oppure la segreteria l'ha ripristinato dal cestino. Qui non si modificano i tag: si sceglie fra riprovare,
 * cambiare l'orario o eliminare. Le tre azioni NON si eseguono qui: salgono alla sezione, che le fa passare dai suoi
 * dialoghi di conferma (la sezione è anche l'unica a parlare col server).
 */

export interface RigaProgrammata {
  id: string
  file_type: string
  file_url: string | null
  programmata_per: string | null
  trattenuta_il: string | null
  trattenuta_motivo: string | null
  created_at?: string | null
}

export interface ProgrammateFermeProps {
  /** Solo le righe ferme. */
  righe: RigaProgrammata[]
  /** Un'azione è in corso: i comandi non si ripremono. */
  occupato: boolean
  onRiprova: (riga: RigaProgrammata) => void
  onCambiaOrario: (riga: RigaProgrammata) => void
  onElimina: (riga: RigaProgrammata) => void
  onChiudi: () => void
  /**
   * La radice del contenuto del dialogo: la sezione la usa per tenere il fuoco DENTRO il dialogo quando il comando premuto sparisce
   * (la riga è stata eliminata o pubblicata) e per un attimo il fuoco cadrebbe sul corpo della pagina.
   */
  contenutoRef?: Ref<HTMLDivElement>
}

export function ProgrammateFerme({ righe, occupato, onRiprova, onCambiaOrario, onElimina, onChiudi, contenutoRef }: ProgrammateFermeProps) {
  const t = useTranslations('shared')
  const locale = useLocale()
  const adesso = new Date().getTime()
  const idTitolo = useId()

  return (
    <Modal
      open
      onClose={onChiudi}
      title={t('galleriaProgrammateApriECorreggi')}
      labelledBy={idTitolo}
      className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card bg-kidville-white p-5 shadow-xl"
    >
      <div ref={contenutoRef} tabIndex={-1} className="outline-none">
        <h2 id={idTitolo} className="mb-3 font-barlow text-lg font-bold uppercase leading-tight text-kidville-green">
          {t('galleriaProgrammateApriECorreggi')}
        </h2>
        <ul className="space-y-3">
          {righe.map((riga, i) => {
            const video = riga.file_type === 'video'
            const tipo = video ? 'video' : 'foto'
            const titolo = t('galleriaProgrammateElementoTitolo', { tipo, n: i + 1, totale: righe.length })
            const nome = t('galleriaProgrammateElemento', { tipo, n: i + 1, totale: righe.length })
            const prima = quandoRelativo(riga.programmata_per, adesso, locale)
            const ripristino = riga.trattenuta_motivo === 'ripristino'
            return (
              <li key={riga.id} className="rounded-2xl border border-kidville-line p-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-kidville-neutral-soft text-kidville-sub">
                    {!video && riga.file_url ? (
                      // Decorativa: il nome dell'elemento è il titolo qui accanto.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={riga.file_url} alt="" aria-hidden="true" className="h-full w-full object-cover" />
                    ) : (
                      <Film size={24} aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-barlow text-sm font-bold uppercase text-kidville-green">{titolo}</h3>
                    {prima && (
                      <p className="font-maven text-xs text-kidville-sub">
                        {t('galleriaProgrammateFermeEranoPer', {
                          quando: t('galleriaProgrammateQuando', { giorno: prima.giorno, ora: prima.ora, data: prima.data }),
                        })}
                      </p>
                    )}
                    <p className="mt-1 font-maven text-[13px] text-kidville-ink">
                      {ripristino ? t('galleriaProgrammateFermeSpiegaRipristino') : t('galleriaProgrammateFermeSpiegaLiberatoria')}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Btn
                    variant="primary"
                    size="sm"
                    className="min-h-[44px]"
                    aria-disabled={occupato}
                    aria-label={t('galleriaProgrammateRiprovaDi', { elemento: nome })}
                    onClick={() => { if (!occupato) onRiprova(riga) }}
                  >
                    {t('galleriaProgrammateRiprova')}
                  </Btn>
                  <Btn
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px]"
                    aria-disabled={occupato}
                    aria-label={t('galleriaProgrammateCambiaOrarioDi', { quando: nome })}
                    onClick={() => { if (!occupato) onCambiaOrario(riga) }}
                  >
                    {t('galleriaProgrammateCambiaOrario')}
                  </Btn>
                  <Btn
                    variant="danger"
                    size="sm"
                    className="min-h-[44px]"
                    aria-disabled={occupato}
                    aria-label={t('galleriaProgrammateEliminaElemento', { elemento: nome })}
                    onClick={() => { if (!occupato) onElimina(riga) }}
                  >
                    {t('galleryEliminaConferma')}
                  </Btn>
                </div>
              </li>
            )
          })}
        </ul>
        <div className="mt-4 flex justify-end">
          <Btn variant="ghost" size="sm" className="min-h-[44px]" onClick={onChiudi}>{t('chiudi')}</Btn>
        </div>
      </div>
    </Modal>
  )
}
