'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { AlertTriangle } from 'lucide-react'
import { Btn } from '@/components/ui/Btn'
import { useSessionIdentity } from '@/lib/auth/use-session-identity'
import { cifreRomaDaIstante } from '@/lib/gallery/orario-programmato'
import { quandoRelativo } from '@/lib/i18n/quando-relativo'
import { logClient } from '@/lib/logging/client'
import { useOnlineStatus } from '@/lib/hooks/use-online-status'
import { erroreDaRisposta } from '@/lib/ui/esito-fetch'
import { CambiaOrarioProgrammate, ConfermaProgrammate } from '@/components/features/gallery/ProgrammateDialoghi'
import { focusabiliIn } from '@/lib/accessibility/focus-dialogo'
import { ProgrammateFerme, type RigaProgrammata } from '@/components/features/gallery/ProgrammateFerme'

/**
 * «PROGRAMMATE» — i contenuti caricati e in attesa di uscire, raggruppati per orario (compito 11 di «Galleria — pubblicazione
 * programmata»). Sta sopra la griglia della galleria: l'insegnante vede cosa uscirà e quando, e può spostarlo, farlo uscire
 * subito o eliminarlo; ciò che il giro non ha potuto far uscire sta a parte, nel gruppo «Ferme».
 *
 * ── CHE COSA FA, E CHE COSA NO ───────────────────────────────────────────────
 * · Legge `GET /api/gallery?<query>&stato=programmate` a pagine da 100, fino a 500 righe. `query` è il perimetro: la classe
 *   per l'insegnante, `scope=sede&scuolaId=…` per la segreteria (compito 12).
 * · Un gruppo per ogni MINUTO di `programmata_per`. «Ferme» (`trattenuta_il`) è un gruppo a sé, di qualunque orario.
 * · «Cambia orario» e «Pubblica subito» passano da `PATCH /api/gallery/programmate` con TUTTI gli id del gruppo (a blocchi
 *   da 100: il server non ne accetta di più); «Elimina» chiama `DELETE /api/gallery?id=` un id alla volta, e al primo
 *   rifiuto si ferma e dice quanti ne ha eliminati. Pubblicare ed eliminare chiedono SEMPRE conferma.
 * · Zero programmate → non disegna niente (resta solo la regione degli esiti, vuota e invisibile), salvo `mostraVuoto`:
 *   allora, a lettura riuscita, scrive «Nessun contenuto programmato.» (vista della segreteria).
 *
 * ── DOPO UN'AZIONE SI RILEGGE SEMPRE, ANCHE SE È ANDATA MALE ─────────────────
 * Un 500 della PATCH può arrivare A METÀ elenco: alcuni id sono già cambiati. Per questo, dopo QUALUNQUE risposta non ok
 * (e dopo un DELETE interrotto) la sezione rilegge l'elenco oltre a mostrare l'errore, invece di fidarsi di ciò che aveva.
 *
 * ── ESITI PER ID ─────────────────────────────────────────────────────────────
 * `ferma-liberatoria`, `non-autorizzata` e `anno-chiuso` hanno un testo. `non-programmata` e `non-trovata` NO: il contenuto è già uscito o
 * è stato eliminato nel frattempo, ed è esattamente ciò che la rilettura mostra.
 *
 * ── IL FUOCO ─────────────────────────────────────────────────────────────────
 * Chiuso un dialogo, `Modal` riporta il fuoco al comando che l'aveva aperto. Se però il gruppo sparisce con la rilettura, il
 * comando non esiste più: il fuoco va al titolo della sezione (o, se non resta nulla, alla sezione stessa) invece di
 * cadere su `<body>`. Gli esiti si annunciano in una regione `role="status"` che esiste sempre.
 */

export interface ProgrammateSectionProps {
  /** Il perimetro: `classe=<classe>` per l'insegnante, `scope=sede&scuolaId=<uuid>` per la segreteria. */
  query: string
  /** Un contatore: quando cambia, la sezione rilegge. */
  ricarica: number
  /** Dopo un'azione che ha cambiato qualcosa: chi sta intorno (la griglia) rilegge a sua volta. */
  onCambiate?: () => void
  /**
   * Con zero contenuti scrive «Nessun contenuto programmato.» (a lettura riuscita) invece di non disegnare niente. Lo vuole la
   * segreteria, dove «Programmate» è un'intera vista e una sezione invisibile lascerebbe la pagina bianca. Per l'insegnante
   * (la sezione sta sopra la griglia) resta spento.
   */
  mostraVuoto?: boolean
}

const PAGINA = 100
const TETTO = 500

type Errore = 'lettura' | { testo: string }
type EsitoId = 'riprogrammata' | 'pubblicata' | 'ferma-liberatoria' | 'non-programmata' | 'non-trovata' | 'non-autorizzata' | 'anno-chiuso'

interface Gruppo {
  chiave: string
  /** L'orario del gruppo, ISO, al minuto. */
  istante: string
  righe: RigaProgrammata[]
}

type Azione =
  | { tipo: 'orario'; ids: string[]; chiave: string; istante: string }
  | { tipo: 'subito' | 'elimina'; ids: string[]; chiave: string }

const MINUTO = 60_000
const CHIAVE_FERME = 'ferme'
/** Altezza minima di un comando al tocco (44 px, come i campi dello stesso lavoro): i comandi di un gruppo vanno a capo, non si stringono. */
const COMANDO = 'min-h-[44px]'

/** Un gruppo per ogni minuto di `programmata_per`, in ordine di orario. Le righe senza orario non hanno gruppo. */
function raggruppa(righe: RigaProgrammata[]): Gruppo[] {
  const perMinuto = new Map<number, RigaProgrammata[]>()
  for (const r of righe) {
    if (!r.programmata_per) continue
    const ms = new Date(r.programmata_per).getTime()
    if (Number.isNaN(ms)) continue
    const minuto = Math.floor(ms / MINUTO) * MINUTO
    perMinuto.set(minuto, [...(perMinuto.get(minuto) ?? []), r])
  }
  return [...perMinuto.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minuto, gruppo]) => ({ chiave: `g-${minuto}`, istante: new Date(minuto).toISOString(), righe: gruppo }))
}

export function ProgrammateSection({ query, ricarica, onCambiate, mostraVuoto = false }: ProgrammateSectionProps) {
  const t = useTranslations('shared')
  const locale = useLocale()
  const { userId } = useSessionIdentity()
  // Lo stesso modo con cui la pagina della galleria capisce di essere senza rete (`navigator.onLine`, SSR-safe).
  const online = useOnlineStatus()
  const idTitolo = useId()
  const radiceRef = useRef<HTMLDivElement>(null)
  const titoloRef = useRef<HTMLHeadingElement>(null)
  // L'ultima lettura vince: una risposta lenta di una richiesta superata non deve sovrascrivere quella nuova.
  const richiestaRef = useRef(0)
  // Il perimetro (la classe) in cui siamo: sale a ogni cambio di `query`. Un'azione ricorda quello in cui è partita, e se alla
  // fine è cambiato NON tocca più lo stato della sezione (che adesso parla di un'altra classe).
  const perimetroRef = useRef(0)
  // `useLayoutEffect` e NON `useEffect`: sale in modo sincrono col commit della `query` nuova, prima di qualunque risposta di rete.
  // Con un effetto passivo resterebbe una finestra in cui la risposta di un'azione della classe vecchia passa ancora il controllo.
  useLayoutEffect(() => {
    perimetroRef.current += 1
    // La stessa tecnica per la RILETTURA: una lettura partita per la classe (o il perimetro) lasciata e ancora in volo non deve
    // scrivere righe vecchie nella vista nuova. Affidarsi solo alla pulizia dell'effetto di lettura (che è passivo) lascia aperta
    // la finestra fra il commit e gli effetti passivi, in cui una risposta già pronta passa ancora il controllo `mia !== …`.
    richiestaRef.current += 1
  }, [query])
  const fuocoDaRidareRef = useRef(false)
  const fermeRef = useRef<HTMLDivElement>(null)

  const [righe, setRighe] = useState<RigaProgrammata[]>([])
  /** Almeno una lettura è riuscita per questo perimetro: solo allora «nessun contenuto» è un fatto e non un'attesa. */
  const [letto, setLetto] = useState(false)
  /** L'elenco letto era più lungo del tetto: ne sono mostrati solo i primi (la riga lo dice). */
  const [troncato, setTroncato] = useState(false)
  const [errore, setErrore] = useState<Errore | null>(null)
  const [avvisi, setAvvisi] = useState<string[]>([])
  const [azione, setAzione] = useState<Azione | null>(null)
  const [fermeAperto, setFermeAperto] = useState(false)
  /** La chiave del gruppo con un'azione in corso: i suoi comandi non si ripremono. */
  const [occupato, setOccupato] = useState<string | null>(null)

  // Cambiato il perimetro (la classe), nulla di ciò che si vedeva vale più: né i gruppi, che sono di un'altra classe e su cui
  // un comando agirebbe sulla classe sbagliata, né l'errore o gli esiti di prima. Si azzera DURANTE il disegno (lo stesso schema
  // di `DateField`), prima che la lettura nuova risponda.
  const [queryVista, setQueryVista] = useState(query)
  if (query !== queryVista) {
    setQueryVista(query)
    setRighe([])
    setLetto(false)
    setTroncato(false)
    setErrore(null)
    setAvvisi([])
    setAzione(null)
    setFermeAperto(false)
    setOccupato(null)
  }

  const rileggi = useCallback(async (): Promise<void> => {
    if (!userId) return
    // Senza rete non si chiede niente: la richiesta cadrebbe, e a ogni apertura comparirebbe un errore rosso per una cosa che
    // non è un guasto. La nota tranquilla sta nel disegno, e quando la rete torna `online` cambia e questa lettura riparte.
    if (!online) return
    const mia = ++richiestaRef.current
    try {
      const tutte: RigaProgrammata[] = []
      let totale = Number.POSITIVE_INFINITY
      for (let offset = 0; offset < Math.min(totale, TETTO); offset += PAGINA) {
        const res = await fetch(`/api/gallery?${query}&stato=programmate&limit=${PAGINA}&offset=${offset}`, {
          headers: { 'x-user-id': userId },
        })
        if (!res.ok) throw Object.assign(new Error('gallery_programmate_rifiutata'), { stato: res.status })
        const dati = (await res.json()) as { media?: unknown; total?: unknown }
        if (!Array.isArray(dati?.media)) throw new Error('gallery_programmate_non_valida')
        tutte.push(...(dati.media as RigaProgrammata[]))
        totale = typeof dati.total === 'number' ? dati.total : tutte.length
        if (dati.media.length === 0) break
      }
      if (mia !== richiestaRef.current) return
      // Una riga senza orario e non ferma non ha un posto nella sezione (e non va contata nel titolo).
      setRighe(tutte.slice(0, TETTO).filter((r) => r.programmata_per || r.trattenuta_il))
      setLetto(true)
      // Più righe di quante se ne leggono (tetto di 500): chi guarda deve sapere che l'elenco non è tutto.
      setTroncato(totale > TETTO)
      // La lettura riuscita toglie solo l'errore di lettura: l'errore di un'azione è appena stato dato, e deve restare.
      setErrore((prima) => (prima === 'lettura' ? null : prima))
      // Niente più contenuti fermi: il dialogo «Apri e correggi» si chiude, e non riapparirà da solo se ne arrivano altri.
      if (!tutte.some((r) => r.trattenuta_il)) setFermeAperto(false)
    } catch (e) {
      if (mia !== richiestaRef.current) return
      const stato = (e as { stato?: unknown })?.stato
      logClient({ livello: 'error', evento: 'fetch', messaggio: 'gallery-programmate-lettura-fallita', ...(typeof stato === 'number' ? { stato } : {}) })
      // I gruppi già mostrati restano: si aggiunge il messaggio, non si toglie l'elenco.
      setErrore('lettura')
    }
  }, [query, userId, online])

  useEffect(() => {
    // Dopo un microtask, come fa la pagina: la lettura aggiorna lo stato solo a risposta arrivata, mai dentro l'effetto.
    void Promise.resolve().then(() => rileggi())
    return () => {
      richiestaRef.current += 1
    }
  }, [rileggi, ricarica])

  // L'AZIONE È FINITA (`occupato` torna a null, e a quel punto `righe` è già quella riletta, o quella di prima se la rilettura è
  // fallita): se il comando che l'aveva lanciata è sparito, il fuoco è caduto su `<body>` e si riporta dove ha senso.
  //  · a dialogo «Apri e correggi» APERTO resta dentro il dialogo (il titolo della sezione sta dietro, inerte);
  //  · a dialogo chiuso va al titolo della sezione (o alla sezione stessa).
  // Il segnale si spegne qui, a prescindere da come è andata la rilettura: dipendere da `righe` lo lasciava acceso se la lettura
  // falliva, e il fuoco si spostava più tardi, a sorpresa, alla prima lettura riuscita.
  useEffect(() => {
    if (occupato !== null || !fuocoDaRidareRef.current) return
    fuocoDaRidareRef.current = false
    const attivo = document.activeElement
    const dialogo = fermeRef.current
    if (dialogo) {
      if (attivo && dialogo.contains(attivo)) return
      ;(focusabiliIn(dialogo)[0] ?? dialogo).focus()
      return
    }
    if (attivo && attivo !== document.body) return
    ;(titoloRef.current ?? radiceRef.current)?.focus()
  }, [occupato])

  const gruppi = raggruppa(righe.filter((r) => !r.trattenuta_il))
  const ferme = righe.filter((r) => r.trattenuta_il)

  const adesso = new Date().getTime()
  const quandoDi = (istante: string | null): string | null => {
    const q = quandoRelativo(istante, adesso, locale)
    return q ? t('galleriaProgrammateQuando', { giorno: q.giorno, ora: q.ora, data: q.data }) : null
  }
  const contenuti = (rr: RigaProgrammata[]): string => {
    const video = rr.filter((r) => r.file_type === 'video').length
    return [
      rr.length - video > 0 ? t('galleriaProgrammateFoto', { count: rr.length - video }) : null,
      video > 0 ? t('galleriaProgrammateVideo', { count: video }) : null,
    ].filter(Boolean).join(', ')
  }

  /** Il testo d'errore di una risposta non ok. 503 = impianto senza la programmazione (testo suo); altrimenti il catalogo. */
  async function testoDa(res: Response): Promise<string> {
    if (res.status === 503) return t('galleriaProgrammateNonDisponibile')
    return (await erroreDaRisposta(res, t('galleriaProgrammateErroreAzione'))).testo
  }

  /** Chiude l'azione, rilegge, e ridà il fuoco se il comando di partenza è sparito. */
  async function concludi(perimetro: number, avvisiFinali: string[], erroreFinale: Errore | null): Promise<void> {
    // Perimetro cambiato mentre l'azione era in volo: lo stato è della classe nuova, non si tocca (né rilettura, né fuoco).
    if (perimetro !== perimetroRef.current) return
    setAvvisi(avvisiFinali)
    setErrore(erroreFinale)
    fuocoDaRidareRef.current = true
    setAzione(null)
    await rileggi()
    setOccupato(null)
  }

  async function mandaPatch(a: Azione, istante?: string): Promise<void> {
    if (!userId) return
    const perimetro = perimetroRef.current
    setOccupato(a.chiave)
    setAvvisi([])
    setErrore(null)
    const esiti: { id: string; esito: EsitoId }[] = []
    let erroreTesto: string | null = null
    // Il server accetta 100 id per volta.
    for (let i = 0; i < a.ids.length && erroreTesto === null && perimetro === perimetroRef.current; i += PAGINA) {
      try {
        const res = await fetch('/api/gallery/programmate', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
          body: JSON.stringify({
            ids: a.ids.slice(i, i + PAGINA),
            azione: a.tipo === 'orario' ? 'cambia_orario' : 'pubblica_subito',
            ...(a.tipo === 'orario' && istante ? { programmata_per: cifreRomaDaIstante(istante) } : {}),
          }),
        })
        if (!res.ok) {
          logClient({ livello: 'error', evento: 'fetch', messaggio: 'gallery-programmate-azione-rifiutata', stato: res.status })
          erroreTesto = await testoDa(res)
        } else {
          const dati = (await res.json()) as { esiti?: { id: string; esito: EsitoId }[] }
          esiti.push(...(Array.isArray(dati?.esiti) ? dati.esiti : []))
        }
      } catch {
        logClient({ livello: 'error', evento: 'fetch', messaggio: 'gallery-programmate-azione-fallita' })
        erroreTesto = t('galleriaProgrammateErroreAzione')
      }
    }
    const riuscite = esiti.filter((e) => e.esito === 'riprogrammata' || e.esito === 'pubblicata').length
    const avv: string[] = []
    if (riuscite > 0) avv.push(t(a.tipo === 'orario' ? 'galleriaProgrammateEsitoOrario' : 'galleriaProgrammateEsitoPubblicati', { count: riuscite }))
    if (esiti.some((e) => e.esito === 'ferma-liberatoria')) avv.push(t('galleriaProgrammateMancaLiberatoria'))
    if (esiti.some((e) => e.esito === 'non-autorizzata')) avv.push(t('galleriaProgrammateNonTuoi'))
    if (esiti.some((e) => e.esito === 'anno-chiuso')) avv.push(t('galleriaProgrammateAnnoChiuso'))
    await concludi(perimetro, avv, erroreTesto === null ? null : { testo: erroreTesto })
    // Anche dopo un errore: un guasto a metà elenco può avere già pubblicato qualcosa, e la griglia deve saperlo.
    onCambiate?.()
  }

  async function elimina(a: Azione): Promise<void> {
    if (!userId) return
    const perimetro = perimetroRef.current
    setOccupato(a.chiave)
    setAvvisi([])
    setErrore(null)
    let fatti = 0
    let motivo: string | null = null
    for (const id of a.ids) {
      // Cambiata la classe a metà: si smette di eliminare i contenuti di una classe che nessuno sta più guardando.
      if (perimetro !== perimetroRef.current) break
      try {
        const res = await fetch(`/api/gallery?id=${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'x-user-id': userId } })
        // 404: il contenuto non c'è già più, cioè l'esito voluto.
        if (res.ok || res.status === 404) {
          fatti++
          continue
        }
        logClient({ livello: 'error', evento: 'fetch', messaggio: 'gallery-programmate-elimina-rifiutata', stato: res.status })
        // 503 su DELETE = l'impianto non ha il cestino (la foto non è stata eliminata): è il testo suo, non quello della programmazione.
        motivo = res.status === 503 ? t('erroreGalleriaCestinoNonDisponibile') : (await erroreDaRisposta(res, t('galleriaProgrammateErroreAzione'))).testo
      } catch {
        logClient({ livello: 'error', evento: 'fetch', messaggio: 'gallery-programmate-elimina-fallita' })
        motivo = t('galleriaProgrammateErroreAzione')
      }
      break
    }
    const avv = fatti > 0 && motivo === null ? [t('galleriaProgrammateEsitoEliminati', { count: fatti })] : []
    const err: Errore | null = motivo === null ? null : { testo: `${t('galleriaProgrammateEliminatiParziale', { fatti, totale: a.ids.length })} ${motivo}` }
    await concludi(perimetro, avv, err)
    if (fatti > 0) onCambiate?.()
  }

  const apri = (a: Azione): void => {
    if (occupato !== null) return
    setAzione(a)
  }
  const idsDi = (rr: RigaProgrammata[]): string[] => rr.map((r) => r.id)

  // Senza rete l'errore di LETTURA non si mostra: è la nota a dire com'è la situazione. L'errore di un'azione resta sempre.
  const testoErrore = errore === null ? null : errore === 'lettura' ? (online ? t('galleriaProgrammateErroreLettura') : null) : errore.testo
  const motiviFerme = [
    ferme.some((r) => r.trattenuta_motivo === 'liberatoria') ? t('galleriaProgrammateFermeLiberatoria') : null,
    ferme.some((r) => r.trattenuta_motivo === 'ripristino') ? t('galleriaProgrammateFermeRipristino') : null,
  ].filter(Boolean)
  const eranoPer = [...new Set(ferme.map((r) => (r.programmata_per ? Math.floor(new Date(r.programmata_per).getTime() / MINUTO) * MINUTO : NaN)).filter((m) => !Number.isNaN(m)))]
    .sort((a, b) => a - b)
    .map((m) => quandoDi(new Date(m).toISOString()))
    .filter(Boolean)
    .join(', ')

  return (
    <div ref={radiceRef} tabIndex={-1} className="outline-none">
      <div role="status" aria-live="polite" aria-atomic="true">
        {avvisi.map((a) => (
          <p key={a} className="mb-2 font-maven text-sm text-kidville-ink">{a}</p>
        ))}
        {!online && <p className="mb-2 font-maven text-sm text-kidville-sub">{t('galleriaProgrammateSenzaRete')}</p>}
      </div>
      {testoErrore && (
        <p role="alert" className="mb-3 rounded-input bg-kidville-error-soft px-3 py-2.5 font-maven text-[13px] text-kidville-error-strong">
          {testoErrore}
        </p>
      )}

      {mostraVuoto && letto && righe.length === 0 && testoErrore === null && (
        <p className="rounded-3xl border border-kidville-line bg-white p-5 font-maven text-sm text-kidville-sub shadow-sm">
          {t('galleriaProgrammateVuoto')}
        </p>
      )}

      {righe.length > 0 && (
        <section aria-labelledby={idTitolo} className="mb-5 rounded-3xl border border-kidville-line bg-white p-5 shadow-sm">
          <h2 id={idTitolo} ref={titoloRef} tabIndex={-1} className="mb-3 font-barlow text-base font-bold uppercase tracking-wide text-kidville-green outline-none">
            {t('galleriaProgrammateTitolo', { count: righe.length })}
          </h2>
          {troncato && (
            <p className="mb-3 font-maven text-[13px] text-kidville-sub">{t('galleriaProgrammateTroncate', { n: righe.length })}</p>
          )}
          <ul className="space-y-3">
            {gruppi.map((g) => {
              const q = quandoRelativo(g.istante, adesso, locale)
              const nome = quandoDi(g.istante) ?? ''
              const inCorso = occupato === g.chiave
              return (
                <li key={g.chiave} className="rounded-2xl border border-kidville-line p-4">
                  <h3 className="font-barlow text-base font-bold text-kidville-ink">
                    {q ? t('galleriaProgrammateIntestazione', { giorno: q.giorno, ora: q.ora, data: q.data }) : ''}
                  </h3>
                  <p className="font-maven text-sm text-kidville-sub">{contenuti(g.righe)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Btn variant="secondary" size="sm" className={COMANDO} aria-disabled={inCorso} aria-label={t('galleriaProgrammateCambiaOrarioDi', { quando: nome })}
                      onClick={() => apri({ tipo: 'orario', ids: idsDi(g.righe), chiave: g.chiave, istante: g.istante })}>
                      {t('galleriaProgrammateCambiaOrario')}
                    </Btn>
                    <Btn variant="primary" size="sm" className={COMANDO} aria-disabled={inCorso} aria-label={t('galleriaProgrammatePubblicaSubitoDi', { quando: nome })}
                      onClick={() => apri({ tipo: 'subito', ids: idsDi(g.righe), chiave: g.chiave })}>
                      {t('galleriaProgrammatePubblicaSubito')}
                    </Btn>
                    <Btn variant="danger" size="sm" className={COMANDO} aria-disabled={inCorso} aria-label={t('galleriaProgrammateEliminaDi', { quando: nome })}
                      onClick={() => apri({ tipo: 'elimina', ids: idsDi(g.righe), chiave: g.chiave })}>
                      {t('galleryEliminaConferma')}
                    </Btn>
                  </div>
                </li>
              )
            })}
            {ferme.length > 0 && (
              <li className="rounded-2xl border border-kidville-warn-strong bg-kidville-warn-soft p-4">
                <h3 className="flex items-center gap-2 font-barlow text-base font-bold text-kidville-warn-strong">
                  <AlertTriangle size={16} aria-hidden="true" />
                  {t('galleriaProgrammateFerme', { contenuti: contenuti(ferme) })}
                </h3>
                {eranoPer && <p className="font-maven text-sm text-kidville-ink">{t('galleriaProgrammateFermeEranoPer', { quando: eranoPer })}</p>}
                {motiviFerme.map((m) => (
                  <p key={m} className="font-maven text-sm text-kidville-ink">{m}</p>
                ))}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Btn variant="primary" size="sm" className={COMANDO} aria-disabled={occupato === CHIAVE_FERME} aria-label={t('galleriaProgrammateApriECorreggiNome')}
                    onClick={() => { if (occupato === null) setFermeAperto(true) }}>
                    {t('galleriaProgrammateApriECorreggi')}
                  </Btn>
                  <Btn variant="danger" size="sm" className={COMANDO} aria-disabled={occupato === CHIAVE_FERME} aria-label={t('galleriaProgrammateEliminaFerme')}
                    onClick={() => apri({ tipo: 'elimina', ids: idsDi(ferme), chiave: CHIAVE_FERME })}>
                    {t('galleryEliminaConferma')}
                  </Btn>
                </div>
              </li>
            )}
          </ul>
        </section>
      )}

      {fermeAperto && ferme.length > 0 && (
        <ProgrammateFerme
          righe={ferme}
          contenutoRef={fermeRef}
          occupato={occupato !== null}
          onChiudi={() => setFermeAperto(false)}
          onRiprova={(r) => apri({ tipo: 'subito', ids: [r.id], chiave: CHIAVE_FERME })}
          onCambiaOrario={(r) => apri({ tipo: 'orario', ids: [r.id], chiave: CHIAVE_FERME, istante: r.programmata_per ?? '' })}
          onElimina={(r) => apri({ tipo: 'elimina', ids: [r.id], chiave: CHIAVE_FERME })}
        />
      )}

      {azione?.tipo === 'orario' && (
        <CambiaOrarioProgrammate
          istanteIniziale={azione.istante}
          quanti={azione.ids.length}
          onConferma={(istante) => mandaPatch(azione, istante)}
          onChiudi={() => setAzione(null)}
        />
      )}
      {azione?.tipo === 'subito' && (
        <ConfermaProgrammate
          titolo={t('galleriaProgrammatePubblicaSubito')}
          messaggio={t('galleriaProgrammateConfermaSubito', { count: azione.ids.length })}
          etichettaConferma={t('galleriaProgrammatePubblicaSubito')}
          onConferma={() => mandaPatch(azione)}
          onChiudi={() => setAzione(null)}
        />
      )}
      {azione?.tipo === 'elimina' && (
        <ConfermaProgrammate
          titolo={t('galleryEliminaConferma')}
          messaggio={t('galleriaProgrammateConfermaElimina', { count: azione.ids.length })}
          etichettaConferma={t('galleryEliminaConferma')}
          pericolo
          onConferma={() => elimina(azione)}
          onChiudi={() => setAzione(null)}
        />
      )}
    </div>
  )
}
