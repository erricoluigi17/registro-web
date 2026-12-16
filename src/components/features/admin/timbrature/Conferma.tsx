'use client'

import { useEffect, useRef } from 'react'
import { Bottone } from './Bottone'

/** Una conferma in linea che dice COSA SUCCEDE. Il fuoco entra sul primo pulsante («Indietro»): per sbaglio non si conferma. */
export function Conferma({
  testo,
  si,
  no,
  onSi,
  onNo,
  inVolo = false,
  pericolo = false,
}: {
  testo: string
  si: string
  no: string
  onSi: () => void
  onNo: () => void
  inVolo?: boolean
  pericolo?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
  }, [])
  return (
    <div ref={ref} className="grid gap-2" role="alertdialog" aria-label={testo}>
      <p className="font-maven text-[14px] text-kidville-ink">{testo}</p>
      <div className="grid grid-cols-2 gap-3">
        <Bottone variant="secondary" onClick={onNo}>{no}</Bottone>
        <Bottone variant={pericolo ? 'danger' : 'primary'} aria-disabled={inVolo} onClick={() => { if (!inVolo) onSi() }}>{si}</Bottone>
      </div>
    </div>
  )
}

/** «Salvato.»: la riga di riuscita che sta sotto il pulsante (annunciata ai lettori di schermo). */
export function Riuscito({ vero, testo }: { vero: boolean; testo: string }) {
  return vero ? <p role="status" className="font-maven text-[14px] font-bold text-kidville-ink">{testo}</p> : null
}
