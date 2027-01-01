'use client'

import { Sindaco } from './Sindaco'

/**
 * L'ELENCO VUOTO CHE È UNA BUONA NOTIZIA: il Sindaco si affaccia, guarda a destra e a sinistra,
 * non c'è niente da fare.
 *
 * ⚠️ Solo dopo una risposta RIUSCITA e vuota. Una lettura fallita non è un elenco vuoto: lì va
 * `<StatoElenco stato="errore">`. Lock: `__tests__/components/marchio/tutto-a-posto.test.tsx`.
 */
export function TuttoAPosto({ titolo, testo, compatto = false }: {
  titolo: string
  testo?: string
  /** Per gli spazi stretti (pannello delle notifiche). */
  compatto?: boolean
}) {
  return (
    <div className={`flex flex-col items-center text-center ${compatto ? 'px-3 pb-4 pt-2' : 'py-12'}`}>
      {/* Il riquadro è più basso della figura: il bordo di sotto è quello da cui si affaccia. */}
      <div className={`overflow-hidden ${compatto ? 'h-[88px] w-24' : 'mb-4 h-[140px] w-[150px]'}`}>
        <Sindaco gesto="affaccio" />
      </div>
      {compatto ? (
        <p className="mt-2 font-maven text-[12.5px] text-kidville-sub">{titolo}</p>
      ) : (
        <h2 className="font-barlow text-xl font-bold uppercase text-kidville-green">{titolo}</h2>
      )}
      {testo && <p className="mt-2 max-w-xs font-maven text-sm text-kidville-sub">{testo}</p>}
    </div>
  )
}
