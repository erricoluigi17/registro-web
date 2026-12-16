'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Clock } from 'lucide-react'
import { dataCivile, intlDateTime } from '@/i18n/config'
import { logClient, nomeErrore } from '@/lib/logging/client'
import { conTetto } from '@/lib/logging/tetto'
import { osservaVisibilita } from '@/lib/hooks/visibilita-pagina'
import { erroreDaRisposta } from '@/lib/ui/esito-fetch'
import { Card } from '@/components/ui/Card'
import { Btn } from '@/components/ui/Btn'
import { LettoreQr } from '@/components/features/teacher/LettoreQr'
import { InformativaTimbrature } from '@/components/features/teacher/InformativaTimbrature'

/**
 * La scheda «Timbratura» nella home dell'insegnante, a una mano alla porta alle 8 del mattino:
 * un pulsante, un esito leggibile da lontano. Non compare se le timbrature non sono accese per la sede.
 *
 * Regole che qui non si scambiano:
 *  · un solo invio alla volta (`inVolo` è un ref: due tocchi nello stesso istante non passano entrambi);
 *  · senza rete NON si mette niente in coda e NON si dice «fatto»: il messaggio dice che non è registrato;
 *  · l'ora che vale è quella del server: qui non si manda nessuna ora;
 *  · il lettore, dopo aver consegnato un codice, non riparte finché `attivo` resta vero: per rileggere si spegne e si riaccende;
 *  · la scheda non resta ferma a com'era all'apertura: si rilegge al ritorno in primo piano, al cambio di giorno e, toccando il
 *    pulsante, se l'ultima lettura ha più di 2 minuti. Il server giudica comunque il verso (409 `VERSO_NON_ATTESO`);
 *  · una lettura che fallisce non è «sede spenta»: se non c'è niente da mostrare dice «Non riesco a caricare · Riprova»,
 *    se c'è già qualcosa tiene quello (e l'esito) invece di cancellarlo;
 *  · la risposta a una timbratura che non arriva entro 15 secondi non si dà per persa né per fatta: si rilegge la giornata.
 */

type Verso = 'entrata' | 'uscita'
interface Timbrata {
  verso: Verso
  avvenutaIl: string
  sedeNome: string | null
}
type Oggi =
  | { attiva: false }
  | {
      attiva: true
      inProva: boolean
      informativa: { versione: string; vista: boolean }
      turno: { inizio: string; fine: string } | null
      oraAttesa: string | null
      prossimo: Verso | null
      entrataMancante: boolean
      timbrature: Timbrata[]
    }
type Esito = { tipo: 'ok' | 'errore' | 'info'; testo: string }
type Fase = 'chiuso' | 'tardi' | 'lettore' | 'cifre'
type Lettura = { tipo: 'ok'; dati: Oggi } | { tipo: 'nulla' } | { tipo: 'errore' }

const CIFRE = 6
/** Oltre questo tempo dall'ultima lettura, il tocco sul pulsante rilegge prima di aprire il lettore. */
const LETTURA_VECCHIA_MS = 2 * 60_000
/** Entrata più tardi di così rispetto all'ora attesa: prima si chiede se è davvero adesso. */
const ENTRATA_MOLTO_TARDI_MIN = 60
const TIMEOUT_INVIO_MS = 15_000
/** La rilettura che precede l'apertura del lettore: se non risponde in fretta si va avanti con i dati che ci sono. */
const TIMEOUT_RILETTURA_MS = 4_000

/** La lettura di «oggi». 401/403 = non è la scheda di questo utente (nessun errore da mostrare); il resto che non va è un errore vero. */
async function leggiOggi(tettoMs?: number): Promise<Lettura> {
  try {
    const url = '/api/teacher/timbrature/oggi'
    const init: RequestInit = { cache: 'no-store' }
    const res = await fetch(url, tettoMs ? (conTetto(url, init, tettoMs) ?? init) : init)
    if (res.status === 401 || res.status === 403) return { tipo: 'nulla' }
    if (!res.ok) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-scheda-non-caricata', campi: { stato: res.status } })
      return { tipo: 'errore' }
    }
    return { tipo: 'ok', dati: (await res.json()) as Oggi }
  } catch (err) {
    logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-scheda-rete', campi: { tipo: nomeErrore(err) } })
    return { tipo: 'errore' }
  }
}

const suffissoSede = (sede: string | null) => (sede ? ` · ${sede}` : '')

/** Minuti dalla mezzanotte, ora di Roma. */
function minutiDiRoma(d: Date): number {
  const p = intlDateTime('it-IT', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const n = (tipo: string) => Number(p.find((x) => x.type === tipo)?.value ?? 0)
  return n('hour') * 60 + n('minute')
}

export function SchedaTimbratura() {
  const t = useTranslations('timbrature')
  const locale = useLocale()
  const [oggi, setOggi] = useState<Oggi | null>(null)
  const [erroreCarico, setErroreCarico] = useState(false)
  const [fase, setFase] = useState<Fase>('chiuso')
  const [lettoreAttivo, setLettoreAttivo] = useState(false)
  const [lettoreRotto, setLettoreRotto] = useState(false)
  const [cifre, setCifre] = useState('')
  const [inVolo, setInVolo] = useState(false)
  const [controllando, setControllando] = useState(false)
  // Il verso che l'insegnante ha scelto premendo il pulsante: da lì in poi lettore, cifre e domanda usano QUESTO, non il verso
  // che la giornata propone in quel momento (una rilettura può averlo cambiato: la timbratura precedente può essere arrivata dopo).
  const [versoFisso, setVersoFisso] = useState<Verso | null>(null)
  const versoRef = useRef<Verso | null>(null)
  const [esito, setEsito] = useState<Esito | null>(null)
  const inVoloRef = useRef(false)
  const campoRef = useRef<HTMLInputElement | null>(null)
  // Quando e per quale giorno è stata fatta l'ultima lettura riuscita.
  const letturaIl = useRef(0)
  const giornoLettura = useRef('')

  const ora = useCallback(
    (iso: string) => intlDateTime(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)),
    [locale],
  )

  // Il testo di «la giornata è già com'è» sta in un ref aggiornato a ogni render: `applica` resta una funzione stabile (se cambiasse
  // a ogni render, l'effetto di lettura ripartirebbe senza fine).
  const testoChiusura = useRef<(verso: Verso, gia: Timbrata | undefined) => string>(() => '')
  useEffect(() => {
    testoChiusura.current = (verso, gia) =>
      gia
        ? t(verso === 'entrata' ? 'insegnanteEntrataGiaRegistrata' : 'insegnanteUscitaGiaRegistrata', { ora: ora(gia.avvenutaIl), luogo: suffissoSede(gia.sedeNome) })
        : t('insegnanteGuardaElenco')
  })

  /** Mette in scheda l'esito di una lettura. Un errore NON cancella quello che c'è già: lo si segnala solo se non c'è niente. */
  const applica = useCallback((r: Lettura) => {
    if (r.tipo === 'ok') {
      letturaIl.current = Date.now()
      giornoLettura.current = dataCivile()
      const fisso = versoRef.current
      if (fisso && (!r.dati.attiva || r.dati.prossimo !== fisso)) {
        // La giornata riletta non propone più il verso che si stava timbrando: si chiude tutto, senza inviare niente, e si dice
        // com'è la giornata (es. «L'entrata era già registrata alle …»).
        const gia = r.dati.attiva ? r.dati.timbrature.filter((x) => x.verso === fisso).pop() : undefined
        versoRef.current = null
        setVersoFisso(null)
        setFase('chiuso')
        setLettoreAttivo(false)
        setCifre('')
        setEsito({ tipo: 'info', testo: testoChiusura.current(fisso, gia) })
      }
      setOggi(r.dati)
      setErroreCarico(false)
    } else if (r.tipo === 'nulla') {
      setOggi({ attiva: false })
      setErroreCarico(false)
    } else {
      setErroreCarico(true)
    }
  }, [])

  // Si ricarica la scheda alzando il contatore: la lettura sta dentro l'effetto, e setState arriva solo dopo l'attesa.
  const [giro, setGiro] = useState(0)
  const carica = useCallback(() => setGiro((n) => n + 1), [])

  useEffect(() => {
    let vivo = true
    const leggi = async () => {
      const r = await leggiOggi()
      if (vivo) applica(r)
    }
    void leggi()
    return () => {
      vivo = false
    }
  }, [giro, applica])

  // Il ritorno in primo piano (anche dall'app nativa in background) e il cambio di giorno a scheda aperta: si rilegge.
  useEffect(() => {
    const smetti = osservaVisibilita((c) => {
      if (c.ripresa) carica()
    })
    const orologio = setInterval(() => {
      if (giornoLettura.current && dataCivile() !== giornoLettura.current) carica()
    }, 60_000)
    return () => {
      smetti()
      clearInterval(orologio)
    }
  }, [carica])

  // Dopo un rifiuto il campo delle cifre torna pronto: vuoto e con il cursore dentro.
  useEffect(() => {
    if (fase === 'cifre' && !inVolo) campoRef.current?.focus()
  }, [fase, inVolo, esito])

  const chiudi = () => {
    versoRef.current = null
    setVersoFisso(null)
    setFase('chiuso')
    setLettoreAttivo(false)
    setCifre('')
  }

  const invia = async (verso: Verso, canale: 'qr' | 'cifre', codice: string) => {
    if (inVoloRef.current) return
    // Il verso va timbrato SOLO se è ancora quello scelto premendo il pulsante: dopo una chiusura (rilettura che ha cambiato la
    // giornata) un lettore o un campo rimasti in giro non devono mandare niente.
    if (versoRef.current !== verso) return
    // Già senza rete al momento di premere: la richiesta non parte, e si può dire con certezza che NON è registrata.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (canale === 'qr') setLettoreAttivo(false)
      setEsito({ tipo: 'errore', testo: t('insegnanteNonInRete') })
      setCifre('')
      return
    }
    inVoloRef.current = true
    setInVolo(true)
    setEsito(null)
    const timbratureViste = oggi && oggi.attiva ? oggi.timbrature.length : 0
    // Il lettore ha già consegnato e si è fermato: lo si spegne, così per rileggere basta riaccenderlo.
    if (canale === 'qr') setLettoreAttivo(false)
    try {
      const url = '/api/teacher/timbrature'
      const res = await fetch(
        url,
        conTetto(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verso, canale, codice }) }, TIMEOUT_INVIO_MS),
      )
      if (res.ok) {
        const r = (await res.json()) as { verso: Verso; avvenutaIl: string; sedeNome: string | null; giaRegistrata: boolean }
        const chiave = r.verso === 'entrata'
          ? (r.giaRegistrata ? 'insegnanteEntrataGiaRegistrata' : 'insegnanteEntrataRegistrata')
          : (r.giaRegistrata ? 'insegnanteUscitaGiaRegistrata' : 'insegnanteUscitaRegistrata')
        setEsito({ tipo: 'ok', testo: t(chiave, { ora: ora(r.avvenutaIl), luogo: suffissoSede(r.sedeNome) }) })
        chiudi()
        carica()
        return
      }
      const e = await erroreDaRisposta(res, t('insegnanteErroreGenerico'))
      setEsito({ tipo: 'errore', testo: e.testo })
      if (
        e.codice === 'INFORMATIVA_DA_LEGGERE' ||
        e.codice === 'TIMBRATURE_SPENTE' ||
        e.codice === 'GIA_TIMBRATO' ||
        e.codice === 'VERSO_NON_ATTESO' ||
        e.codice === 'TROPPI_CODICI_SBAGLIATI'
      ) {
        // La situazione è cambiata (o non si può più provare): si chiude e si rilegge, il pulsante dice cosa fare ora.
        chiudi()
        carica()
      } else {
        // Codice scaduto o errore: il campo si svuota e resta pronto; il QR si rilegge con «Riprova».
        setCifre('')
      }
    } catch (err) {
      // Timeout o rete: la richiesta può essere arrivata e la risposta no. Non si dice né sì né no prima di aver riletto la giornata.
      // Il nome si legge dall'oggetto: `nomeErrore` riconosce solo gli `Error`, e un DOMException di certi ambienti non lo è.
      const nome = (err as { name?: unknown } | null)?.name
      logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-invio-senza-risposta', campi: { tipo: typeof nome === 'string' ? nome : nomeErrore(err) } })
      const r = await leggiOggi(TIMEOUT_RILETTURA_MS)
      if (r.tipo !== 'errore') applica(r)
      const ultima = r.tipo === 'ok' && r.dati.attiva ? r.dati.timbrature[r.dati.timbrature.length - 1] : undefined
      // Una timbratura in più e dello stesso verso inviato: niente confronto di orari (l'ora è del server, quella del telefono può
      // essere avanti). Se l'entrata l'ha messa la segreteria in quei secondi, «registrata alle …» resta comunque vero.
      if (
        r.tipo === 'ok' && r.dati.attiva && ultima && r.dati.timbrature.length > timbratureViste &&
        ultima.verso === verso
      ) {
        // Era arrivata: si dice com'è andata davvero, altrimenti chi riprova timbra l'altro verso.
        const chiave = ultima.verso === 'entrata' ? 'insegnanteEntrataRegistrata' : 'insegnanteUscitaRegistrata'
        setEsito({ tipo: 'ok', testo: t(chiave, { ora: ora(ultima.avvenutaIl), luogo: suffissoSede(ultima.sedeNome) }) })
      } else if (r.tipo === 'ok' && r.dati.attiva && r.dati.prossimo !== null && r.dati.prossimo !== verso) {
        // La giornata riletta propone già l'altro verso: «riprova» sarebbe un consiglio sbagliato, si manda a guardare l'elenco.
        setEsito({ tipo: 'errore', testo: t('insegnanteGuardaElenco') })
      } else {
        setEsito({ tipo: 'errore', testo: t('insegnanteNonSoSeRegistrata') })
      }
      chiudi()
    } finally {
      inVoloRef.current = false
      setInVolo(false)
    }
  }

  const presaVisione = async () => {
    if (inVoloRef.current || !oggi || !oggi.attiva) return
    inVoloRef.current = true
    setInVolo(true)
    setEsito(null)
    try {
      const url = '/api/teacher/timbrature/informativa'
      const res = await fetch(
        url,
        conTetto(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versione: oggi.informativa.versione }) }, TIMEOUT_INVIO_MS),
      )
      if (res.ok) carica()
      else setEsito({ tipo: 'errore', testo: (await erroreDaRisposta(res, t('insegnanteErroreGenerico'))).testo })
    } catch (err) {
      logClient({ livello: 'warn', evento: 'js', messaggio: 'timbrature-informativa-senza-rete', campi: { tipo: nomeErrore(err) } })
      setEsito({ tipo: 'errore', testo: t('insegnanteNonInRete') })
    } finally {
      inVoloRef.current = false
      setInVolo(false)
    }
  }

  // Il contenitore dell'esito c'è SEMPRE e cambia solo il testo: un lettore di schermo annuncia i testi che compaiono in un
  // contenitore già presente, non quelli di un contenitore appena creato.
  const testoStato = controllando
    ? t('insegnanteControllo')
    : esito
      ? esito.testo
      : inVolo && fase !== 'chiuso'
        ? t('insegnanteInvio')
        : ''
  const messaggioEsito = (
    <div
      role="status"
      aria-live="polite"
      className={
        testoStato
          ? `font-maven mt-3 rounded-2xl px-4 py-3 text-base font-semibold ${
              esito?.tipo === 'errore'
                ? 'bg-kidville-error-soft text-kidville-error-strong'
                : esito?.tipo === 'info'
                  ? 'bg-kidville-green-soft text-kidville-ink'
                  : 'bg-kidville-green-soft text-kidville-green'
            }`
          : undefined
      }
    >
      {testoStato}
    </div>
  )

  // Niente da mostrare: lettura in corso, sede spenta o non è la scheda di questo utente. Una lettura FALLITA senza dati si dice.
  if (!oggi && !erroreCarico) return null
  if (oggi && !oggi.attiva) return null
  const dati = oggi && oggi.attiva ? oggi : null
  const prossimo = dati ? dati.prossimo : null
  const informativaDaLeggere = dati ? !dati.informativa.vista : false

  const eseguibile = prossimo !== null
  const fissa = (v: Verso) => {
    versoRef.current = v
    setVersoFisso(v)
  }
  const apriLettore = () => {
    setLettoreRotto(false)
    setLettoreAttivo(true)
    setFase('lettore')
  }
  // Un'entrata che arriva 60 minuti o più dopo l'ora attesa, e solo se oggi non c'è NESSUNA timbratura (non al rientro dopo
  // pranzo): prima si chiede se è davvero adesso. È solo una domanda, le regole del server non cambiano.
  const moltoTardi = (d: Oggi): boolean => {
    if (!d.attiva || d.prossimo !== 'entrata' || d.entrataMancante || !d.oraAttesa || d.timbrature.length > 0) return false
    const [hh, mm] = d.oraAttesa.split(':').map(Number)
    return minutiDiRoma(new Date()) - (hh * 60 + mm) >= ENTRATA_MOLTO_TARDI_MIN
  }
  const apri = async () => {
    if (inVoloRef.current || !dati) return
    setEsito(null)
    let corrente: Oggi = dati
    if (Date.now() - letturaIl.current > LETTURA_VECCHIA_MS) {
      // La scheda può essere rimasta aperta da ore: prima di chiedere un codice si guarda com'è la giornata adesso. Con un tetto e
      // un messaggio, e un tocco solo per volta; se non risponde si va avanti con i dati che ci sono (il verso lo giudica il server).
      inVoloRef.current = true
      setControllando(true)
      let r: Lettura
      try {
        r = await leggiOggi(TIMEOUT_RILETTURA_MS)
      } finally {
        inVoloRef.current = false
        setControllando(false)
      }
      if (r.tipo !== 'errore') applica(r)
      if (r.tipo === 'ok') {
        const cambiata = !r.dati.attiva || r.dati.prossimo !== prossimo
        if (cambiata) return
        corrente = r.dati
      }
    }
    if (!corrente.attiva || corrente.prossimo === null) return
    fissa(corrente.prossimo)
    if (moltoTardi(corrente)) setFase('tardi')
    else apriLettore()
  }

  const titolo = informativaDaLeggere ? t('insegnanteInformativaTitolo') : t('insegnanteTitolo')
  // UN SOLO Card e UN SOLO contenitore «status», sempre montati nello stesso punto: passando da lettura, informativa, lettore ed
  // esito cambiano i figli, non il contenitore (un lettore di schermo annuncia il testo che cambia in un contenitore già
  // presente, non quello di uno appena creato).
  return (
    <Card className="mt-4 p-4" role="region" aria-label={titolo}>
      {informativaDaLeggere ? (
        <h2 className="font-barlow text-[15px] font-bold uppercase tracking-[0.08em] text-kidville-ink">{titolo}</h2>
      ) : (
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-kidville-green" aria-hidden="true" />
          <h2 className="font-barlow text-[15px] font-bold uppercase tracking-[0.08em] text-kidville-ink">{titolo}</h2>
        </div>
      )}
      {dati && !informativaDaLeggere && dati.turno ? (
        <p className="font-maven mt-1 text-sm text-kidville-ink">{t('insegnanteTurno', { inizio: dati.turno.inizio, fine: dati.turno.fine })}</p>
      ) : null}
      {dati && !informativaDaLeggere && dati.inProva ? <p className="font-maven mt-1 text-sm text-kidville-ink">{t('insegnanteProva')}</p> : null}
      {messaggioEsito}
      {!dati ? (
        <div className="mt-3">
          <p className="font-maven text-[15px] font-semibold text-kidville-ink">{t('insegnanteNonRiesco')}</p>
          <Btn size="lg" className="mt-3 w-full" onClick={carica}>
            {t('insegnanteRiprova')}
          </Btn>
        </div>
      ) : informativaDaLeggere ? (
        <>
          <InformativaTimbrature className="mt-3" />
          <Btn size="lg" className="mt-4 w-full" aria-disabled={inVolo} onClick={() => void presaVisione()}>
            {t('insegnanteInformativaLetto')}
          </Btn>
        </>
      ) : (
        <>
      {erroreCarico ? (
        <p className="font-maven mt-2 text-sm text-kidville-error-strong">
          {t('insegnanteNonRiesco')}{' '}
          <button type="button" className="inline-flex min-h-[44px] items-center font-semibold underline" onClick={carica}>
            {t('insegnanteRiprova')}
          </button>
        </p>
      ) : null}

      {/* Una fase lettore/cifre senza verso fissato (corsa rara) si comporta come scheda chiusa, con il suo pulsante. */}
      {fase === 'chiuso' || ((fase === 'lettore' || fase === 'cifre') && !versoFisso) ? (
        <>
          {dati.entrataMancante ? <p className="font-maven mt-3 text-[15px] text-kidville-ink">{t('insegnanteEntrataMancante')}</p> : null}
          {eseguibile ? (
            <Btn size="lg" className="mt-3 h-16 w-full text-lg" aria-disabled={inVolo || controllando} onClick={() => void apri()}>
              {inVolo ? t('insegnanteInvio') : t(prossimo === 'entrata' ? 'insegnanteEntrata' : 'insegnanteUscita')}
            </Btn>
          ) : (
            <p className="font-maven mt-3 text-[15px] font-semibold text-kidville-green">{t('insegnanteGiornataCompleta')}</p>
          )}
        </>
      ) : null}

      {fase === 'tardi' ? (
        <div className="mt-3">
          <p className="font-maven text-base font-semibold text-kidville-ink">{t('insegnanteTardiTitolo', { ora: ora(new Date().toISOString()) })}</p>
          <div className="mt-3 flex flex-col gap-2">
            <Btn size="lg" className="w-full" onClick={apriLettore}>
              {t('insegnanteTardiSi')}
            </Btn>
            <Btn
              variant="ghost"
              size="lg"
              className="w-full"
              onClick={() => {
                // Non si registra niente: l'ora giusta la inserisce la segreteria.
                chiudi()
                setEsito({ tipo: 'errore', testo: t('insegnanteTardiSegreteria') })
              }}
            >
              {t('insegnanteTardiNo')}
            </Btn>
          </div>
        </div>
      ) : null}

      {(fase === 'lettore' || fase === 'cifre') && versoFisso ? (
        <div className="mt-3">
          <p className="font-maven mb-2 text-[15px] font-semibold text-kidville-ink">
            {t(versoFisso === 'entrata' ? 'insegnanteStaiTimbrandoEntrata' : 'insegnanteStaiTimbrandoUscita')}
          </p>
          {/* La finestra della fotocamera in 4:3 non deve spingere «Scrivi il codice» sotto il bordo dello schermo (375×667). */}
          <div className="[&_video]:max-h-[34svh] [&_video]:w-full [&_video]:object-cover">
            <LettoreQr
              attivo={lettoreAttivo}
              onCodice={(codice) => void invia(versoFisso, 'qr', codice)}
              onNonDisponibile={() => {
                // Può arrivare più volte: si imposta e basta, senza toccare le cifre già scritte.
                setLettoreRotto(true)
                setFase('cifre')
              }}
            />
          </div>
          {fase === 'cifre' ? (
            <div className="mt-3">
              <label htmlFor="timbratura-cifre" className="font-maven block text-[15px] font-semibold text-kidville-ink">
                {t('insegnanteCodiceEtichetta')}
              </label>
              <p id="timbratura-cifre-aiuto" className="font-maven text-sm text-kidville-ink">
                {t('insegnanteCodiceAiuto')}
              </p>
              <input
                id="timbratura-cifre"
                ref={campoRef}
                value={cifre}
                readOnly={inVolo}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={CIFRE}
                aria-describedby="timbratura-cifre-aiuto"
                autoFocus
                onChange={(ev) => {
                  const v = ev.target.value.replace(/\D/g, '').slice(0, CIFRE)
                  setCifre(v)
                  if (v.length === CIFRE) void invia(versoFisso, 'cifre', v)
                }}
                className="font-maven mt-2 h-16 w-full rounded-2xl border border-kidville-green bg-kidville-white text-center text-3xl font-bold tracking-[0.4em] text-kidville-ink"
              />
            </div>
          ) : null}
          <div className="mt-3 flex flex-col gap-2">
            {fase === 'lettore' && !lettoreAttivo ? (
              <Btn size="lg" className="w-full" aria-disabled={inVolo} onClick={() => !inVoloRef.current && setLettoreAttivo(true)}>
                {t('insegnanteRiprova')}
              </Btn>
            ) : null}
            {fase === 'lettore' ? (
              <Btn
                variant="ghost"
                size="lg"
                className="w-full"
                onClick={() => {
                  setLettoreAttivo(false)
                  setFase('cifre')
                }}
              >
                {t('insegnanteScriviCodice')}
              </Btn>
            ) : null}
            {fase === 'cifre' && !lettoreRotto ? (
              <Btn
                variant="ghost"
                size="lg"
                className="w-full"
                onClick={() => {
                  setEsito(null)
                  setLettoreAttivo(true)
                  setFase('lettore')
                }}
              >
                {t('insegnanteLeggiQr')}
              </Btn>
            ) : null}
            <Btn variant="ghost" size="md" className="w-full" onClick={chiudi}>
              {t('insegnanteAnnulla')}
            </Btn>
          </div>
        </div>
      ) : null}

            {dati.timbrature.length > 0 ? (
        <ul className="font-maven mt-3 space-y-1 border-t border-kidville-green-soft pt-3 text-[15px] text-kidville-ink">
          {dati.timbrature.map((x) => (
            <li key={`${x.verso}-${x.avvenutaIl}`}>
              {t(x.verso === 'entrata' ? 'insegnanteVersoEntrata' : 'insegnanteVersoUscita')} {ora(x.avvenutaIl)}
              {suffissoSede(x.sedeNome)}
            </li>
          ))}
        </ul>
      ) : null}

      <Link href="/teacher/timbrature" className="font-maven mt-3 inline-flex min-h-[44px] items-center text-[15px] font-semibold text-kidville-green underline">
        {t('insegnanteIlMioMese')}
      </Link>
        </>
      )}
    </Card>
  )
}
