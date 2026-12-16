'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Btn } from '@/components/ui/Btn'
import { dataCivile, intlDateTime } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { api, chiama, url } from './chiamate'
import { useAzione } from './useAzione'
import { useLettura } from './useLettura'
import type { RispostaGiorno, RispostaRegole } from './tipi'

const CAMPO = 'min-h-[44px] w-full rounded-xl border border-kidville-line bg-kidville-white px-3 font-maven text-[15px] text-kidville-ink'
const Errore = ({ testo }: { testo: string | null }) => (testo ? <p role="alert" className="font-maven text-[14px] font-bold text-kidville-error">{testo}</p> : null)

/** Accensione, responsabile, durata dei codici, giorni di prova e abbinamento del computer che fa da schermo. */
export function SchedaSchermo({ scuolaId }: { scuolaId: string }) {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const router = useRouter()
  const oggi = dataCivile()
  const regole = useLettura<RispostaRegole>(url('regole', scuolaId))
  const giorno = useLettura<RispostaGiorno>(url('giorno', scuolaId, { giorno: oggi }))
  const opz = { fallback: t('adminErroreScrittura'), senzaRete: t('adminSenzaRete') }
  const rinfresca = () => { regole.ricarica(); giorno.ricarica() }

  const [chiedeAccensione, setChiedeAccensione] = useState(false)
  const [chiedeSpegnimento, setChiedeSpegnimento] = useState(false)
  const [resp, setResp] = useState('')
  const [prova, setProva] = useState<string | null>(null)
  const [qr, setQr] = useState<number | null>(null)
  const [cifre, setCifre] = useState<number | null>(null)
  const accensione = useAzione(() => { setChiedeAccensione(false); setChiedeSpegnimento(false); rinfresca() })
  const nomina = useAzione(rinfresca)
  const impostazioni = useAzione(rinfresca)
  const scollega = useAzione(rinfresca)
  const abbina = useAzione(rinfresca)

  if (!regole.esito) return <p role="status" className="font-maven text-[14px]">{t('adminCaricamento')}</p>
  if (!regole.esito.ok) return <div className="grid gap-2"><Errore testo={regole.esito.testo} /><Btn size="sm" onClick={regole.ricarica}>{t('adminRiprova')}</Btn></div>
  const r = regole.esito.dati
  const schermo = giorno.esito?.ok ? giorno.esito.dati.schermo : null
  const senzaResponsabile = !r.responsabile
  const soloLettura = r.puoModificare === false
  const provaFinita = !!r.regole.provaFinoAl && r.regole.provaFinoAl < oggi
  const vistoIl = schermo?.vistoIl
    ? intlDateTime(locale, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(schermo.vistoIl))
    : null

  const usaComputer = () => abbina.esegui(async () => {
    const r1 = await chiama(api('schermo'), { ...opz, metodo: 'POST', corpo: { scuola_id: scuolaId } })
    if (!r1.ok) return r1
    // Il cookie dello schermo va letto davvero: 401 = l'abbinamento non è arrivato; 409 = abbinato ma sede ancora spenta (va bene).
    try {
      const v = await fetch('/api/schermo/codice', { cache: 'no-store' })
      if (v.status === 401) {
        return { ok: false as const, testo: t('adminSchermoNonRiuscito') }
      }
    } catch (err) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'admin-timbrature-verifica-schermo', campi: { tipo: nomeErrore(err) } })
      const testo = t('adminSenzaRete')
      return { ok: false as const, testo }
    }
    router.push('/schermo')
    return r1
  })

  const sezione = 'grid gap-2 rounded-card bg-kidville-white p-4'
  const titolo = 'font-barlow text-[15px] font-extrabold uppercase tracking-[0.06em] text-kidville-ink'

  return (
    <div className="grid gap-4">
      {senzaResponsabile && soloLettura && <p className="font-maven text-[14px]">{t('adminResponsabileDaNominare')}</p>}
      {senzaResponsabile && !soloLettura && (
        <section className={`${sezione} border-l-4 border-kidville-yellow`} aria-labelledby="t-resp">
          <h3 id="t-resp" className={titolo}>{t('adminNominaResponsabile')}</h3>
          <p className="font-maven text-[14px]">{t('adminNominaAiuto')}</p>
          <select aria-label={t('adminResponsabile')} className={CAMPO} value={resp || r.direzione[0]?.id || ''} onChange={(e) => setResp(e.target.value)}>
            {r.direzione.map((p) => <option key={p.id} value={p.id}>{p.cognome} {p.nome}</option>)}
          </select>
          <Btn aria-disabled={nomina.inVolo || r.direzione.length === 0} onClick={() => {
            const id = resp || r.direzione[0]?.id
            if (id) void nomina.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, responsabile_id: id } }))
          }}>{t('adminNomina')}</Btn>
          <Errore testo={nomina.errore} />
        </section>
      )}
      {!senzaResponsabile && (
        <p className="font-maven text-[14px]">{t('adminResponsabileAttuale', { nome: `${r.responsabile!.cognome} ${r.responsabile!.nome}` })}</p>
      )}

      <section className={sezione} aria-labelledby="t-acc">
        <h3 id="t-acc" className={titolo}>{t(r.regole.attiva ? 'adminTimbratureAcceso' : 'adminTimbratureSpento')}</h3>
        {soloLettura ? <p className="font-maven text-[14px]">{t('adminSoloLettura')}</p> : (
        <>
        {senzaResponsabile && !r.regole.attiva && <p className="font-maven text-[14px]">{t('adminAccensioneBloccata')}</p>}
        {r.regole.attiva ? (
          !chiedeSpegnimento ? (
            <Btn variant="secondary" onClick={() => setChiedeSpegnimento(true)}>{t('adminSpegni')}</Btn>
          ) : (
            <div className="grid gap-2" role="alertdialog" aria-label={t('adminSpegni')}>
              <p className="font-maven text-[14px]">{t('adminSpegniAvviso')}</p>
              <div className="grid grid-cols-2 gap-2">
                <Btn aria-disabled={accensione.inVolo} onClick={() => void accensione.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, attiva: false } }))}>{t('adminSpegniConferma')}</Btn>
                <Btn variant="secondary" onClick={() => setChiedeSpegnimento(false)}>{t('adminIndietro')}</Btn>
              </div>
            </div>
          )
        ) : !chiedeAccensione ? (
          <Btn aria-disabled={senzaResponsabile} onClick={() => { if (!senzaResponsabile) setChiedeAccensione(true) }}>{t('adminAccendi')}</Btn>
        ) : (
          <div className="grid gap-2" role="alertdialog" aria-label={t('adminAccendi')}>
            <p className="font-maven text-[14px]">{t('adminAccendiAvviso')}</p>
            <div className="grid grid-cols-2 gap-2">
              <Btn aria-disabled={accensione.inVolo} onClick={() => void accensione.esegui(() => chiama(api('regole'), { ...opz, metodo: 'PUT', corpo: { scuola_id: scuolaId, attiva: true } }))}>{t('adminAccendiConferma')}</Btn>
              <Btn variant="secondary" onClick={() => setChiedeAccensione(false)}>{t('adminIndietro')}</Btn>
            </div>
          </div>
        )}
        <Errore testo={accensione.errore} />
      </>
        )}
      </section>

      <section className={sezione} aria-labelledby="t-imp">
        <h3 id="t-imp" className={titolo}>{t('adminImpostazioni')}</h3>
        {soloLettura ? <p className="font-maven text-[14px]">{t('adminSoloLettura')}</p> : (
        <>
        {provaFinita ? (
          <p className="font-maven text-[14px]">{t('adminProvaFinita', { data: r.regole.provaFinoAl ?? '' })}</p>
        ) : (
          <label className="font-maven text-[14px]">{t('adminProvaFinoAl')}
            <input type="date" className={CAMPO} value={prova ?? r.regole.provaFinoAl ?? ''} min={oggi} onChange={(e) => setProva(e.target.value)} />
          </label>
        )}
        <label className="font-maven text-[14px]">{t('adminQrSecondi')}
          <input type="number" min={5} max={60} className={CAMPO} value={qr ?? r.regole.qrSecondi} onChange={(e) => setQr(Number(e.target.value))} />
        </label>
        <label className="font-maven text-[14px]">{t('adminCifreSecondi')}
          <input type="number" min={5} max={60} className={CAMPO} value={cifre ?? r.regole.cifreSecondi} onChange={(e) => setCifre(Number(e.target.value))} />
        </label>
        <Btn aria-disabled={impostazioni.inVolo} onClick={() => void impostazioni.esegui(() => chiama(api('regole'), {
          ...opz, metodo: 'PUT',
          corpo: { scuola_id: scuolaId, ...(prova && !provaFinita ? { prova_fino_al: prova } : {}), qr_secondi: qr ?? r.regole.qrSecondi, cifre_secondi: cifre ?? r.regole.cifreSecondi },
        }))}>{t('adminSalva')}</Btn>
        <Errore testo={impostazioni.errore} />
      </>
        )}
      </section>

      <section className={sezione} aria-labelledby="t-sch">
        <h3 id="t-sch" className={titolo}>{t('adminSchermo')}</h3>
        <p className="font-maven text-[14px]">{t('adminSchermoSpiega')}</p>
        <p className="font-maven text-[14px]" aria-live="polite">
          {schermo?.abbinato ? (vistoIl ? t('adminSchermoVisto', { quando: vistoIl }) : t('adminSchermoAbbinatoMaiVisto')) : t('adminSchermoNonAbbinato')}
        </p>
        <Btn size="lg" aria-disabled={abbina.inVolo} onClick={() => void usaComputer()}>{abbina.inVolo ? t('adminAttendi') : t('adminUsaComputer')}</Btn>
        <Errore testo={abbina.errore} />
        {schermo?.abbinato && (
          <Btn variant="secondary" aria-disabled={scollega.inVolo} onClick={() => void scollega.esegui(() => chiama(api('schermo'), { ...opz, metodo: 'DELETE', corpo: { scuola_id: scuolaId } }))}>{t('adminScollega')}</Btn>
        )}
        <Errore testo={scollega.errore} />
      </section>
    </div>
  )
}
