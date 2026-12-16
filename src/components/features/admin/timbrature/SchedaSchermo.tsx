'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { oraCivile } from '@/lib/format/confini-giorno'
import { api, chiama, url } from './chiamate'
import { Bottone } from './Bottone'
import { Conferma, Riuscito } from './Conferma'
import { InterruttoreTimbrature } from './InterruttoreTimbrature'
import { dataLunga, giornoDi, oggiRoma } from './date'
import { useAzione } from './useAzione'
import { useLettura } from './useLettura'
import type { RispostaGiorno, RispostaRegole } from './tipi'

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'
const Errore = ({ testo }: { testo: string | null }) => (testo ? <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{testo}</p> : null)

type Passo = { chiave: string; fatto: boolean; testo: string }

/** Accensione, responsabile, durata dei codici, giorni di prova e abbinamento del computer che fa da schermo. */
export function SchedaSchermo({ scuolaId, onCambio }: { scuolaId: string; onCambio?: () => void }) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const router = useRouter()
  const oggi = oggiRoma()
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))
  const giorno = useLettura<RispostaGiorno>(url('giorno', scuolaId, { giorno: oggi }))
  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const rinfresca = async () => {
    onCambio?.()
    await Promise.all([regole.ricarica(), giorno.ricarica()])
  }

  const [chiedeSchermo, setChiedeSchermo] = useState(false)
  const [chiedeScollega, setChiedeScollega] = useState(false)
  const [prova, setProva] = useState<string | null>(null)
  const [qr, setQr] = useState<number | null>(null)
  const [cifre, setCifre] = useState<number | null>(null)
  const impostazioni = useAzione(rinfresca)
  const scollega = useAzione(async () => { setChiedeScollega(false); await rinfresca() })
  const abbina = useAzione(async () => { setChiedeSchermo(false); await rinfresca() })

  if (!regole.esito) return <p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p>
  if (!regole.esito.ok) return <div className="grid gap-2"><Errore testo={regole.esito.testo} /><Bottone size="sm" onClick={() => void regole.ricarica()}>{t('adminRiprova')}</Bottone></div>
  const r = regole.esito.dati
  const schermo = giorno.esito?.ok ? giorno.esito.dati.schermo : null
  const senzaResponsabile = !r.responsabile
  const soloLettura = r.puoModificare === false
  const provaFinita = !!r.regole.provaFinoAl && r.regole.provaFinoAl < oggi
  const vistoIl = schermo?.vistoIl
    ? (giornoDi(schermo.vistoIl) === oggi
        ? t('adminAlleOre', { ora: oraCivile(schermo.vistoIl) })
        : t('adminIlGiornoAlleOre', { data: dataLunga(giornoDi(schermo.vistoIl), locale), ora: oraCivile(schermo.vistoIl) }))
    : null

  const passi: Passo[] = [
    { chiave: 'resp', fatto: !senzaResponsabile, testo: t('adminPassoResponsabile') },
    { chiave: 'orari', fatto: r.orari.length > 0, testo: r.orari.length > 0 ? t('adminPassoOrariFatto') : t('adminPassoOrariDefault') },
    { chiave: 'schermo', fatto: !!schermo?.abbinato, testo: t('adminPassoSchermo') },
    { chiave: 'accendi', fatto: r.regole.attiva, testo: t('adminPassoAccendi') },
  ]

  const collega = () => abbina.esegui(async () => {
    const r1 = await chiama(api('schermo'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId } })
    if (!r1.ok) return r1
    // Il cookie dello schermo va letto davvero: 401 = l'abbinamento non è arrivato; 409 = abbinato ma sede ancora spenta (va bene).
    try {
      const v = await fetch('/api/schermo/codice', { cache: 'no-store' })
      if (v.status === 401) return { ok: false as const, testo: t('adminSchermoNonRiuscito') }
    } catch (err) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'admin-timbrature-verifica-schermo', campi: { tipo: nomeErrore(err) } })
      return { ok: false as const, testo: t('adminSenzaRete') }
    }
    router.push('/schermo')
    return r1
  })

  const sezione = 'grid gap-2 rounded-card bg-kidville-white p-4'
  const titolo = 'font-barlow text-[15px] font-extrabold uppercase tracking-[0.06em] text-kidville-ink'

  return (
    <div className="grid gap-4">
      {!r.regole.attiva && (
        <section className={sezione} aria-labelledby="t-passi">
          <h3 id="t-passi" className={titolo}>{t('adminPassiTitolo')}</h3>
          <ol className="grid gap-1 font-maven text-[14px]">
            {passi.map((p, i) => (
              <li key={p.chiave} data-passo={p.chiave}>{i + 1}. {p.testo} — <strong>{p.fatto ? t('adminPassoFatto') : t('adminPassoDaFare')}</strong></li>
            ))}
          </ol>
        </section>
      )}

      <InterruttoreTimbrature scuolaId={scuolaId} regole={r} schermo={schermo} rinfresca={rinfresca} />

      <section className={sezione} aria-labelledby="t-imp">
        <h3 id="t-imp" className={titolo}>{t('adminImpostazioni')}</h3>
        {soloLettura ? (
          <ul className="grid gap-1 font-maven text-[14px]">
            <li>{r.regole.provaFinoAl ? t('adminValoriProva', { data: dataLunga(r.regole.provaFinoAl, locale) }) : t('adminValoriNessunaProva')}</li>
            <li>{t('adminValoriSecondi', { qr: r.regole.qrSecondi, cifre: r.regole.cifreSecondi })}</li>
          </ul>
        ) : (
          <>
            {provaFinita ? (
              <p className="font-maven text-[14px]">{t('adminProvaFinita', { data: dataLunga(r.regole.provaFinoAl ?? oggi, locale) })}</p>
            ) : (
              <label className="font-maven text-[14px]">{t('adminProvaFinoAl')}
                <input type="date" className={CAMPO} value={prova ?? r.regole.provaFinoAl ?? ''} min={oggi} onChange={(e) => { impostazioni.azzeraErrore(); setProva(e.target.value) }} />
              </label>
            )}
            <label className="font-maven text-[14px]">{t('adminQrSecondi')}
              <input type="number" min={5} max={60} className={CAMPO} value={qr ?? r.regole.qrSecondi} onChange={(e) => { impostazioni.azzeraErrore(); setQr(Number(e.target.value)) }} />
            </label>
            <label className="font-maven text-[14px]">{t('adminCifreSecondi')}
              <input type="number" min={5} max={60} className={CAMPO} value={cifre ?? r.regole.cifreSecondi} onChange={(e) => { impostazioni.azzeraErrore(); setCifre(Number(e.target.value)) }} />
            </label>
            <Bottone aria-disabled={impostazioni.inVolo} onClick={() => void impostazioni.esegui(() => chiama(api('regole'), {
              ...opz, metodo: 'PUT',
              corpo: { scuola_id: scuolaId, ...(prova && !provaFinita ? { prova_fino_al: prova } : {}), qr_secondi: qr ?? r.regole.qrSecondi, cifre_secondi: cifre ?? r.regole.cifreSecondi },
            }))}>{impostazioni.fase === 'invio' ? t('adminInvio') : t('adminSalva')}</Bottone>
            <Errore testo={impostazioni.errore} />
            <Riuscito vero={impostazioni.riuscita} testo={t('adminSalvato')} />
          </>
        )}
      </section>

      <section className={sezione} aria-labelledby="t-sch">
        <h3 id="t-sch" className={titolo}>{t('adminSchermo')}</h3>
        <p className="font-maven text-[14px]">{t('adminSchermoSpiega')}</p>
        <p className="font-maven text-[14px]" aria-live="polite">
          {schermo?.abbinato ? (vistoIl ? t('adminSchermoVisto', { quando: vistoIl }) : t('adminSchermoAbbinatoMaiVisto')) : t('adminSchermoNonAbbinato')}
        </p>
        {chiedeSchermo ? (
          <Conferma testo={t('adminSchermoSostituisciAvviso')} si={abbina.fase === 'invio' ? t('adminAttendi') : t('adminSchermoSostituisciConferma')} no={t('adminIndietro')} inVolo={abbina.inVolo} onNo={() => setChiedeSchermo(false)} onSi={() => void collega()} />
        ) : (
          <Bottone size="lg" aria-disabled={abbina.inVolo} onClick={() => (schermo?.abbinato ? setChiedeSchermo(true) : void collega())}>{abbina.fase === 'invio' ? t('adminAttendi') : t('adminUsaComputer')}</Bottone>
        )}
        <Errore testo={abbina.errore} />
        <Riuscito vero={abbina.riuscita} testo={t('adminFatto')} />
        {schermo?.abbinato && !chiedeScollega && <Bottone variant="secondary" onClick={() => setChiedeScollega(true)}>{t('adminScollega')}</Bottone>}
        {chiedeScollega && (
          <Conferma testo={t('adminScollegaAvviso')} si={scollega.fase === 'invio' ? t('adminInvio') : t('adminScollegaConferma')} no={t('adminIndietro')} pericolo inVolo={scollega.inVolo}
            onNo={() => setChiedeScollega(false)} onSi={() => void scollega.esegui(() => chiama(api('schermo'), { ...opz, metodo: 'DELETE', corpo: { scuola_id: scuolaId } }))} />
        )}
        <Errore testo={scollega.errore} />
        <Riuscito vero={scollega.riuscita} testo={t('adminFatto')} />
      </section>
    </div>
  )
}
