import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// =============================================================================
// IL GIRO DELLE PROGRAMMATE (libreria `src/lib/gallery/programmate.ts`) — Task 8, parte server.
// Si prova: il rilascio (la RPC), l'annuncio alle famiglie con il suo TIMBRO (zero destinatari = timbrato,
// `null` = non timbrato), il giorno dell'annuncio (quello dell'uscita), l'avviso agli autori delle righe ferme
// e l'ordine del giro. `notificaGenitoriGalleria` è REALE: si fingono i destinatari, la configurazione, la coda
// delle notifiche e il database.
// =============================================================================

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => ({ ...log, EVENTI_PERSISTITI: new Set(['galleria', 'notifica', 'cron']) }))

const dest = vi.hoisted(() => ({
  genitoriDiAlunni: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
  genitoriDiClassi: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
  genitoriDiScuola: vi.fn<(...a: unknown[]) => Promise<string[]>>(async () => []),
}))
vi.mock('@/lib/notifiche/destinatari', () => dest)
vi.mock('@/lib/notifiche/config', () => ({ isNotificaAbilitata: vi.fn(async () => true) }))
const trig = vi.hoisted(() => ({ notificaEvento: vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined) }))
vi.mock('@/lib/notifiche/triggers', () => trig)

import {
  annunciaUscite,
  avvisaAutoriFerme,
  corpoAvvisoAutoriFermi,
  eseguiGiroProgrammate,
  LIMITE_ANNUNCI_PER_GIRO,
  LIMITE_RILASCIO_PER_GIRO,
  TETTO_ANNUNCI_MS,
  MINUTI_BUFFER_USCITA_PROGRAMMATA,
  OPERAZIONE_GIRO_PROGRAMMATE,
  rilasciaProgrammate,
  type RigaRilascio,
} from '@/lib/gallery/programmate'
import { oggiRoma } from '@/lib/storici/retroattivita'

const SEDE = '11111111-1111-4111-8111-111111111111'
const AUTORE_A = '22222222-2222-4222-8222-222222222222'
const AUTORE_B = '33333333-3333-4333-8333-333333333333'
const M1 = 'aaaaaaaa-0000-4000-8000-000000000001'
const M2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const M3 = 'aaaaaaaa-0000-4000-8000-000000000003'
const ALUNNO = 'bbbbbbbb-0000-4000-8000-000000000001'
const ALUNNO_USCITO = 'bbbbbbbb-0000-4000-8000-000000000002'

interface Filtro { op: string; args: unknown[] }
const db = vi.hoisted(() => ({
  righe: [] as Record<string, unknown>[],
  letture: [] as { select: string; filtri: Filtro[] }[],
  timbri: [] as { rec: Record<string, unknown>; filtri: Filtro[] }[],
  erroreLettura: null as unknown,
  erroreTimbro: null as unknown,
  rpc: [] as { nome: string; args: Record<string, unknown> }[],
  rpcEsito: {} as Record<string, { data: unknown; error: unknown }>,
  ordine: [] as string[],
  // I bambini «ancora nella sede» (la lettura del perimetro, `alunni`): `null` = nessuno è uscito (tutti i taggati tornano), altrimenti
  // l'elenco delle righe che la sede restituisce. `erroreAlunni` = la lettura fallisce.
  alunni: null as null | { id: string; stato: string | null; consenso_privacy: boolean | null }[],
  erroreAlunni: null as unknown,
  lettureAlunni: [] as { ids: string[]; scuola: unknown }[],
}))

function client() {
  return {
    rpc(nome: string, args: Record<string, unknown>) {
      db.rpc.push({ nome, args })
      db.ordine.push(`rpc:${nome}`)
      return Promise.resolve(db.rpcEsito[nome] ?? { data: null, error: null })
    },
    from(tabella: string) {
      if (tabella === 'alunni') {
        let ids: string[] = []
        let scuola: unknown = null
        const a: Record<string, unknown> = {}
        a.select = () => a
        a.in = (_c: string, v: string[]) => { ids = v; return a }
        a.eq = (_c: string, v: unknown) => { scuola = v; return a }
        a.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => {
          db.lettureAlunni.push({ ids, scuola })
          db.ordine.push('alunni')
          const dati = db.alunni ?? ids.map((id) => ({ id, stato: 'iscritto', consenso_privacy: true }))
          return Promise.resolve({ data: db.erroreAlunni ? null : dati.filter((r) => ids.includes(r.id)), error: db.erroreAlunni }).then(onF, onR)
        }
        return a
      }
      expect(tabella).toBe('galleria_media_v2')
      const filtri: Filtro[] = []
      let modo: 'lettura' | 'timbro' = 'lettura'
      let rec: Record<string, unknown> = {}
      let select = ''
      const b: Record<string, unknown> = {}
      for (const op of ['is', 'not', 'gte', 'eq', 'order', 'limit']) {
        b[op] = (...args: unknown[]) => { filtri.push({ op, args }); return b }
      }
      b.select = (s: string) => { select = s; return b }
      b.update = (r: Record<string, unknown>) => { modo = 'timbro'; rec = r; return b }
      b.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => {
        if (modo === 'timbro') {
          db.ordine.push('timbro')
          db.timbri.push({ rec, filtri })
          return Promise.resolve({ data: null, error: db.erroreTimbro }).then(onF, onR)
        }
        db.ordine.push('lettura')
        db.letture.push({ select, filtri })
        // Il finto database RISPETTA `order` e `limit` (un mock piatto sarebbe verde anche con l'ordine sbagliato).
        let dati = [...db.righe]
        const ord = filtri.find((f) => f.op === 'order')
        if (ord) {
          const col = String(ord.args[0]); const su = (ord.args[1] as { ascending?: boolean } | undefined)?.ascending !== false
          dati.sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (su ? 1 : -1))
        }
        const lim = filtri.find((f) => f.op === 'limit')
        if (lim) dati = dati.slice(0, Number(lim.args[0]))
        return Promise.resolve({ data: db.erroreLettura ? null : dati, error: db.erroreLettura }).then(onF, onR)
      }
      return b
    },
  }
}

function riga(id: string, extra: Record<string, unknown> = {}) {
  return { id, scuola_id: SEDE, uploaded_by: AUTORE_A, tag_students: [ALUNNO], target_classes: null, ...extra }
}
const ferma = (media_id: string, autore_id = AUTORE_A): RigaRilascio => ({ media_id, sede_id: SEDE, autore_id, esito: 'trattenuta' })
const uscita = (media_id: string, autore_id = AUTORE_A): RigaRilascio => ({ media_id, sede_id: SEDE, autore_id, esito: 'uscita' })

beforeEach(() => {
  log.logEvento.mockReset(); log.logErrore.mockReset()
  trig.notificaEvento.mockReset().mockResolvedValue(undefined)
  dest.genitoriDiAlunni.mockReset().mockResolvedValue(['p1', 'p2'])
  dest.genitoriDiClassi.mockReset().mockResolvedValue([])
  dest.genitoriDiScuola.mockReset().mockResolvedValue([])
  db.righe = []; db.letture = []; db.timbri = []; db.rpc = []; db.ordine = []
  db.erroreLettura = null; db.erroreTimbro = null
  db.alunni = null; db.erroreAlunni = null; db.lettureAlunni = []
  db.rpcEsito = { notifiche_galleria_accoda: { data: 2, error: null } }
})
afterEach(() => { vi.useRealTimers() })

const c = () => client() as never
const nome = (f: Filtro) => `${f.op}:${f.args.map((a) => (a === null ? 'null' : String(a))).join(',')}`

describe('rilasciaProgrammate — la porta d’uscita', () => {
  it('chiama la funzione SQL con i tre argomenti e restituisce le righe', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [uscita(M1), ferma(M2)], error: null }
    const r = await rilasciaProgrammate(c(), { mediaId: null, subito: false, limite: 200 })
    expect(db.rpc[0]).toEqual({ nome: 'galleria_programmate_rilascia', args: { p_media_id: null, p_subito: false, p_limite: 200 } })
    expect(r).toEqual({ righe: [uscita(M1), ferma(M2)] })
  })

  it('l’immediato passa l’id e `p_subito` vero', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [uscita(M1)], error: null }
    await rilasciaProgrammate(c(), { mediaId: M1, subito: true, limite: 1 })
    expect(db.rpc[0].args).toEqual({ p_media_id: M1, p_subito: true, p_limite: 1 })
  })

  it('un errore del database torna come `errore` con il codice, senza eccezioni', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: null, error: { code: '42883', message: 'function does not exist' } }
    expect(await rilasciaProgrammate(c(), { mediaId: null, subito: false, limite: 5 }))
      .toEqual({ errore: { code: '42883', message: 'function does not exist' } })
  })

  it('un’eccezione della chiamata torna come `errore`', async () => {
    const rotto = { rpc: () => { throw new Error('rete giù') } } as never
    expect(await rilasciaProgrammate(rotto, { mediaId: null, subito: false, limite: 5 })).toEqual({ errore: { message: 'rete giù' } })
  })
})

describe('annunciaUscite — cosa legge', () => {
  it('legge ESATTAMENTE le righe che vede il giro SQL: uscite, senza timbro, ultime 24 ore, non nel cestino', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    await annunciaUscite(c(), 'giro-prova')
    const f = db.letture[0].filtri.map(nome)
    expect(f).toContain('not:pubblicata_il,is,null')
    expect(f).toContain('is:annuncio_il,null')
    expect(f).toContain(`gte:pubblicata_il,${new Date('2026-12-09T10:00:00Z').toISOString()}`)
    // `soloVive`: cestino escluso e programmate escluse
    expect(f).toContain('is:eliminato_il,null')
    expect(f).toContain('is:programmata_per,null')
  })

  it('nessuna riga: niente avvisi, niente timbri, zero e zero', async () => {
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 0, falliti: 0 })
    expect(db.timbri).toHaveLength(0)
    expect(db.rpc).toHaveLength(0)
  })

  it('lettura in errore: un fallito e una riga `error`, nessun timbro', async () => {
    db.erroreLettura = { code: '42703', message: 'column does not exist' }
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 0, falliti: 1 })
    expect(log.logEvento.mock.calls.some((x) => x[1] === 'error' && x[2].esito === 'annuncio-lettura-fallita')).toBe(true)
  })
})

describe('annunciaUscite — i tetti di un giro', () => {
  it('l’ordine: con due uscite, quella con `pubblicata_il` più vecchio viene annunciata (e timbrata) per prima', async () => {
    db.righe = [
      riga(M2, { pubblicata_il: '2026-12-10T09:30:00Z' }),
      riga(M1, { pubblicata_il: '2026-12-10T09:00:00Z' }),
    ]
    await annunciaUscite(c(), 'giro-prova')
    const ordineTimbri = db.timbri.map((t) => t.filtri.map(nome).find((f) => f.startsWith('eq:id,')))
    expect(ordineTimbri).toEqual([`eq:id,${M1}`, `eq:id,${M2}`])
  })

  it('il limite di righe per giro: 500 per lettura (il resto lo prende il giro dopo)', async () => {
    await annunciaUscite(c(), 'giro-prova')
    expect(LIMITE_ANNUNCI_PER_GIRO).toBe(500)
    expect(db.letture[0].filtri.find((f) => f.op === 'limit')!.args).toEqual([LIMITE_ANNUNCI_PER_GIRO])
  })

  it('scadenza GIÀ passata: il giro tenta comunque UN annuncio (e lo timbra), le restanti restano al giro dopo', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    db.righe = [riga(M1, { pubblicata_il: '2026-12-10T09:00:00Z' }), riga(M2, { pubblicata_il: '2026-12-10T09:10:00Z' }), riga(M3, { pubblicata_il: '2026-12-10T09:20:00Z' })]
    const esito = await annunciaUscite(c(), 'giro-prova', { scadenza: Date.now() - 1 })
    expect(esito).toEqual({ annunciati: 1, falliti: 0 })
    expect(db.rpc.filter((x) => x.nome === 'notifiche_galleria_accoda')).toHaveLength(1)
    expect(db.timbri).toHaveLength(1)
    expect(db.timbri[0].filtri.map(nome)).toContain(`eq:id,${M1}`)
  })

  it('a metà ciclo: si ferma alla scadenza e lascia le restanti (senza timbro) al giro dopo, in ordine', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    db.righe = [riga(M1), riga(M2), riga(M3)]
    // Ogni avviso «costa» 20 secondi, il tetto è di 45: le tre righe partono a 0, 20 e 40 secondi (la terza è ancora dentro).
    dest.genitoriDiAlunni.mockImplementation(async () => { vi.setSystemTime(Date.now() + 20_000); return ['p1'] })
    const esito = await annunciaUscite(c(), 'giro-prova')
    // t=0 → M1 (fine a 20 s), t=20 → M2 (fine a 40 s), t=40 → M3 (40 < 45: ancora dentro; fine a 60 s)
    expect(esito).toEqual({ annunciati: 3, falliti: 0 })
    // Con 4 righe, la quarta parte a t=60 > 45: resta al giro dopo.
    db.righe = [riga(M1), riga(M2), riga(M3), riga('aaaaaaaa-0000-4000-8000-000000000004')]
    db.timbri = []; db.rpc = []
    vi.setSystemTime(new Date('2026-12-10T10:10:00Z'))
    const esito2 = await annunciaUscite(c(), 'giro-prova')
    expect(esito2).toEqual({ annunciati: 3, falliti: 0 })
    expect(db.timbri.map((t) => t.filtri.map(nome).find((f) => f.startsWith('eq:id,')))).toEqual([`eq:id,${M1}`, `eq:id,${M2}`, `eq:id,${M3}`])
  })

  it('una scadenza passata dal chiamante conta dall’INIZIO del giro, non dall’inizio dell’annuncio', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    db.righe = [riga(M1), riga(M2)]
    dest.genitoriDiAlunni.mockImplementation(async () => { vi.setSystemTime(Date.now() + 10_000); return ['p1'] })
    // Il giro è partito 40 s fa: restano 5 s. La prima riga (a 40 s) entra, la seconda (a 50 s) no.
    const esito = await annunciaUscite(c(), 'giro-prova', { scadenza: Date.now() - 40_000 + TETTO_ANNUNCI_MS })
    expect(esito).toEqual({ annunciati: 1, falliti: 0 })
    expect(db.timbri).toHaveLength(1)
  })
})

describe('annunciaUscite — avviso e timbro', () => {
  it('una riga con famiglie: avviso con buffer di 2 minuti, tag e classi della riga, poi il timbro con `annuncio_il IS NULL` nel filtro', async () => {
    db.righe = [riga(M1, { tag_students: [ALUNNO], target_classes: ['3A'] })]
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(MINUTI_BUFFER_USCITA_PROGRAMMATA).toBe(2)
    const accoda = db.rpc.find((x) => x.nome === 'notifiche_galleria_accoda')!
    expect(accoda.args).toMatchObject({ p_scuola_id: SEDE, p_uploaded_by: AUTORE_A, p_media_id: M1, p_buffer_min: 2 })
    expect(dest.genitoriDiAlunni).toHaveBeenCalledWith(expect.anything(), [ALUNNO])
    expect(db.timbri).toHaveLength(1)
    expect(db.timbri[0].rec.annuncio_il).toEqual(expect.any(String))
    const f = db.timbri[0].filtri.map(nome)
    expect(f).toContain(`eq:id,${M1}`)
    expect(f).toContain('is:annuncio_il,null')
    expect(db.ordine.indexOf('rpc:notifiche_galleria_accoda')).toBeLessThan(db.ordine.indexOf('timbro'))
  })

  it('senza bambini taggati si usano le classi; senza classi, la sede', async () => {
    db.righe = [riga(M1, { tag_students: [], target_classes: ['3A'] }), riga(M2, { tag_students: null, target_classes: null })]
    dest.genitoriDiClassi.mockResolvedValue(['p3']); dest.genitoriDiScuola.mockResolvedValue(['p4'])
    await annunciaUscite(c(), 'giro-prova')
    expect(dest.genitoriDiClassi).toHaveBeenCalledWith(expect.anything(), SEDE, ['3A'])
    expect(dest.genitoriDiScuola).toHaveBeenCalledWith(expect.anything(), SEDE)
  })

  it('ZERO destinatari è un esito buono: la riga si TIMBRA e non è un fallito', async () => {
    db.righe = [riga(M1)]
    dest.genitoriDiAlunni.mockResolvedValue([])
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(db.timbri).toHaveLength(1)
    expect(db.timbri[0].filtri.map(nome)).toContain(`eq:id,${M1}`)
    expect(db.rpc.some((x) => x.nome === 'notifiche_galleria_accoda')).toBe(false)
  })

  it('`null` (preparazione dell’avviso fallita) NON si timbra e si conta fra i falliti; le altre righe proseguono', async () => {
    db.righe = [riga(M1), riga(M2)]
    dest.genitoriDiAlunni.mockImplementationOnce(async () => { throw new Error('guasto') }).mockResolvedValue(['p1'])
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 1 })
    expect(db.timbri).toHaveLength(1)
    expect(db.timbri[0].filtri.map(nome)).toContain(`eq:id,${M2}`)
    expect(db.timbri.some((t) => t.filtri.map(nome).includes(`eq:id,${M1}`))).toBe(false)
  })

  it('anche un errore dell’accodamento (RPC) è `null`: nessun timbro', async () => {
    db.righe = [riga(M1)]
    db.rpcEsito.notifiche_galleria_accoda = { data: null, error: { code: 'XX000', message: 'boom' } }
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 0, falliti: 1 })
    expect(db.timbri).toHaveLength(0)
  })

  it('un timbro che non riesce è un fallito con la sua riga `error` (l’id sotto `entita_id`)', async () => {
    db.righe = [riga(M1)]
    db.erroreTimbro = { code: '42703', message: 'column does not exist' }
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 0, falliti: 1 })
    const e = log.logEvento.mock.calls.find((x) => x[2].esito === 'annuncio-timbro-fallito')!
    expect(e[1]).toBe('error')
    expect(e[2].entita_id).toBe(M1)
  })

  it('il GIORNO dell’annuncio è quello dell’USCITA (giorno di Roma di `pubblicata_il`), non quello in cui si annuncia né quello del caricamento', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    // Caricato tre giorni fa, uscito ieri sera alle 23:30 di Roma e annunciato oggi: il giorno è ieri.
    db.righe = [riga(M1, { created_at: '2026-12-07T08:00:00Z', pubblicata_il: '2026-12-09T22:30:00Z' })]
    await annunciaUscite(c(), 'giro-prova')
    const accoda = db.rpc.find((x) => x.nome === 'notifiche_galleria_accoda')!
    const politica = accoda.args.p_politica_operazione as { giornoCompetenza: string; giornoOperazioneRoma: string; sopprimiGenitori: boolean }
    expect(politica.giornoCompetenza).toBe('2026-12-09')
    expect(politica.giornoOperazioneRoma).toBe('2026-12-09')
    // non è una rettifica storica: l'avviso alle famiglie parte
    expect(politica.sopprimiGenitori).toBe(false)
    expect(db.letture[0].select).toContain('pubblicata_il')
    expect(db.letture[0].select).not.toContain('created_at')
  })

  it('un’uscita di oggi dà il giorno di oggi (e l’avviso non è soppresso)', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    db.righe = [riga(M1, { pubblicata_il: '2026-12-10T09:58:00Z' })]
    await annunciaUscite(c(), 'giro-prova')
    const politica = db.rpc.find((x) => x.nome === 'notifiche_galleria_accoda')!.args.p_politica_operazione as { giornoCompetenza: string }
    expect(politica.giornoCompetenza).toBe(oggiRoma())
    expect(politica.giornoCompetenza).toBe('2026-12-10')
  })
})

describe('annunciaUscite — l’avviso va solo a chi è ancora nella sede (A1)', () => {
  it('due bambini taggati, uno ha lasciato la sede: l’avviso riceve solo l’altro; la lettura è della sede della riga', async () => {
    db.righe = [riga(M1, { tag_students: [ALUNNO, ALUNNO_USCITO] })]
    db.alunni = [{ id: ALUNNO, stato: 'iscritto', consenso_privacy: true }, { id: ALUNNO_USCITO, stato: 'ritirato', consenso_privacy: true }]
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(dest.genitoriDiAlunni).toHaveBeenCalledWith(expect.anything(), [ALUNNO])
    expect(db.lettureAlunni[0].scuola).toBe(SEDE)
    expect(db.timbri).toHaveLength(1)
    // la riga in tabella non si riscrive: il timbro tocca solo `annuncio_il`
    expect(Object.keys(db.timbri[0].rec)).toEqual(['annuncio_il'])
    const ok = log.logEvento.mock.calls.find((x) => x[2]?.esito === 'annuncio-uscita-timbrato')
    expect(ok?.[2]).toMatchObject({ entita_id: M1, n_usciti: 1 })
  })

  it('un solo bambino taggato, uscito dalla sede, senza classi: nessun avviso a quella famiglia (né alla sede) e il timbro c’è', async () => {
    db.righe = [riga(M1, { tag_students: [ALUNNO_USCITO], target_classes: null })]
    db.alunni = []
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(dest.genitoriDiAlunni).not.toHaveBeenCalledWith(expect.anything(), expect.arrayContaining([ALUNNO_USCITO]))
    expect(dest.genitoriDiScuola).not.toHaveBeenCalled()
    expect(db.rpc.some((x) => x.nome === 'notifiche_galleria_accoda')).toBe(false)
    expect(db.timbri).toHaveLength(1)
    expect(db.timbri[0].filtri.map(nome)).toContain(`eq:id,${M1}`)
  })

  it('tutti i taggati usciti ma con classi bersaglio: l’avviso va alle classi, come oggi', async () => {
    db.righe = [riga(M1, { tag_students: [ALUNNO_USCITO], target_classes: ['3A'] })]
    db.alunni = []
    dest.genitoriDiClassi.mockResolvedValue(['p3'])
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 1, falliti: 0 })
    expect(dest.genitoriDiClassi).toHaveBeenCalledWith(expect.anything(), SEDE, ['3A'])
    expect(dest.genitoriDiAlunni).not.toHaveBeenCalled()
  })

  it('il calcolo del perimetro fallisce: niente avviso, niente timbro, riga `error`, e la riga dopo prosegue', async () => {
    db.righe = [riga(M1)]
    db.erroreAlunni = { code: 'XX000', message: 'boom' }
    expect(await annunciaUscite(c(), 'giro-prova')).toEqual({ annunciati: 0, falliti: 1 })
    expect(db.rpc.some((x) => x.nome === 'notifiche_galleria_accoda')).toBe(false)
    expect(db.timbri).toHaveLength(0)
    const e = log.logEvento.mock.calls.find((x) => x[1] === 'error')
    expect(e).toBeTruthy()
    expect(e![2]).toMatchObject({ entita_id: M1 })
  })

  it('una riga senza bambini taggati non legge `alunni`', async () => {
    db.righe = [riga(M1, { tag_students: [], target_classes: ['3A'] })]
    await annunciaUscite(c(), 'giro-prova')
    expect(db.lettureAlunni).toHaveLength(0)
  })
})

describe('avvisaAutoriFerme', () => {
  it('tre righe ferme dello stesso autore nella stessa sede: UNA notifica con il conteggio e nessun nome', async () => {
    await avvisaAutoriFerme(c(), [ferma(M1), ferma(M2), ferma(M3), uscita('aaaaaaaa-0000-4000-8000-000000000009')], 'giro-prova')
    expect(trig.notificaEvento).toHaveBeenCalledTimes(1)
    const p = trig.notificaEvento.mock.calls[0][1] as Record<string, unknown>
    expect(p).toMatchObject({
      tipo: 'galleria_programmata_trattenuta',
      scuolaId: SEDE,
      utenteIds: [AUTORE_A],
      bufferMin: 0,
      titolo: 'Contenuti programmati fermi',
      link: '/teacher/gallery',
    })
    expect(p.corpo).toBe('3 contenuti programmati non sono usciti perché manca una liberatoria. Li trovi in Galleria, nella sezione Programmate.')
  })

  it('un solo contenuto fermo: testo al singolare', () => {
    expect(corpoAvvisoAutoriFermi(1)).toMatch(/^Un contenuto programmato non è uscito perché manca una liberatoria\./)
  })

  it('autori diversi: una notifica ciascuno', async () => {
    await avvisaAutoriFerme(c(), [ferma(M1, AUTORE_A), ferma(M2, AUTORE_B), ferma(M3, AUTORE_B)], 'giro-prova')
    const destinatari = trig.notificaEvento.mock.calls.map((x) => (x[1] as { utenteIds: string[] }).utenteIds[0]).sort()
    expect(destinatari).toEqual([AUTORE_A, AUTORE_B].sort())
    const corpoB = trig.notificaEvento.mock.calls.map((x) => x[1] as { utenteIds: string[]; corpo: string }).find((x) => x.utenteIds[0] === AUTORE_B)!.corpo
    expect(corpoB).toMatch(/^2 contenuti/)
  })

  it('stesso autore in due sedi: una notifica per sede', async () => {
    const altra = '44444444-4444-4444-8444-444444444444'
    await avvisaAutoriFerme(c(), [ferma(M1), { ...ferma(M2), sede_id: altra }], 'giro-prova')
    expect(trig.notificaEvento).toHaveBeenCalledTimes(2)
  })

  it('nessuna riga ferma (solo uscite, o nessuna riga): nessuna chiamata', async () => {
    await avvisaAutoriFerme(c(), [uscita(M1)], 'giro-prova')
    await avvisaAutoriFerme(c(), [], 'giro-prova')
    expect(trig.notificaEvento).not.toHaveBeenCalled()
  })

  it('l’esito loggato dice «richiesto», mai «avvisato»; se la notifica risolve senza fare niente (tipo spento) il giro prosegue', async () => {
    trig.notificaEvento.mockResolvedValue(undefined)
    await avvisaAutoriFerme(c(), [ferma(M1, AUTORE_A), ferma(M2, AUTORE_B)], 'giro-prova')
    expect(trig.notificaEvento).toHaveBeenCalledTimes(2)
    const esiti = log.logEvento.mock.calls.map((x) => String(x[2].esito))
    expect(esiti.filter((e) => e === 'avviso-autore-fermo-richiesto')).toHaveLength(2)
    expect(esiti.some((e) => /avvisato/.test(e))).toBe(false)
  })

  it('se la notifica lancia, non lancia nemmeno lei: riga `error` e si passa all’autore dopo', async () => {
    trig.notificaEvento.mockRejectedValueOnce(new Error('coda giù'))
    await avvisaAutoriFerme(c(), [ferma(M1, AUTORE_A), ferma(M2, AUTORE_B)], 'giro-prova')
    expect(trig.notificaEvento).toHaveBeenCalledTimes(2)
    expect(log.logEvento.mock.calls.some((x) => x[1] === 'error' && x[2].esito === 'avviso-autore-fermo-non-accodato')).toBe(true)
  })
})

describe('eseguiGiroProgrammate', () => {
  it('conta usciti, trattenuti e annunciati, e rilascia con il limite del giro', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [uscita(M1), ferma(M2)], error: null }
    db.righe = [riga(M1)]
    expect(await eseguiGiroProgrammate(c())).toEqual({ ok: true, usciti: 1, trattenuti: 1, annunciati: 1, annunciFalliti: 0 })
    expect(db.rpc[0]).toEqual({ nome: 'galleria_programmate_rilascia', args: { p_media_id: null, p_subito: false, p_limite: LIMITE_RILASCIO_PER_GIRO } })
    expect(LIMITE_RILASCIO_PER_GIRO).toBe(200)
  })

  it('l’avviso agli autori viene PRIMA dell’annuncio (ordine reale delle chiamate)', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [ferma(M2), uscita(M1)], error: null }
    db.righe = [riga(M1)]
    const seq: string[] = []
    trig.notificaEvento.mockImplementation(async () => { seq.push('avviso') })
    const orig = db.rpcEsito.notifiche_galleria_accoda
    Object.defineProperty(db.rpcEsito, 'notifiche_galleria_accoda', { get() { seq.push('annuncio'); return orig }, configurable: true })
    await eseguiGiroProgrammate(c())
    expect(seq).toEqual(['avviso', 'annuncio'])
  })

  it('IL TETTO VALE PER IL GIRO INTERO: il tempo speso nel rilascio e negli avvisi agli autori conta, e l’annuncio si ferma prima', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    // Il rilascio dura 40 s. All'annuncio ne restano 5: la prima riga (che ne costa 10) entra, la seconda no.
    db.rpcEsito.galleria_programmate_rilascia = { data: [uscita(M1)], error: null }
    db.righe = [riga(M1), riga(M2)]
    dest.genitoriDiAlunni.mockImplementation(async () => { vi.setSystemTime(Date.now() + 10_000); return ['p1'] })
    const orig = db.rpcEsito.galleria_programmate_rilascia
    Object.defineProperty(db.rpcEsito, 'galleria_programmate_rilascia', { get() { vi.setSystemTime(Date.now() + 40_000); return orig }, configurable: true })
    const esito = await eseguiGiroProgrammate(c())
    expect(esito).toEqual({ ok: true, usciti: 1, trattenuti: 0, annunciati: 1, annunciFalliti: 0 })
    expect(db.timbri).toHaveLength(1)
  })

  it('gli avvisi agli AUTORI non si tagliano mai, nemmeno a tetto già scaduto; l’annuncio ne tenta una sola', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    const orig = { data: [ferma(M2, AUTORE_A), ferma(M3, AUTORE_B)], error: null }
    db.rpcEsito.galleria_programmate_rilascia = orig
    Object.defineProperty(db.rpcEsito, 'galleria_programmate_rilascia', { get() { vi.setSystemTime(Date.now() + 50_000); return orig }, configurable: true })
    db.righe = [riga(M1), riga(M2)]
    const esito = await eseguiGiroProgrammate(c())
    expect(trig.notificaEvento).toHaveBeenCalledTimes(2)
    // A tetto scaduto l'annuncio tenta comunque UNA riga (garanzia di progresso) e lascia l'altra al giro dopo.
    expect(esito).toEqual({ ok: true, usciti: 0, trattenuti: 2, annunciati: 1, annunciFalliti: 0 })
    expect(db.timbri).toHaveLength(1)
  })

  it('l’annuncio gira anche quando il rilascio non ha mosso niente (ritenta chi era fallito)', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [], error: null }
    db.righe = [riga(M1)]
    expect(await eseguiGiroProgrammate(c())).toEqual({ ok: true, usciti: 0, trattenuti: 0, annunciati: 1, annunciFalliti: 0 })
  })

  it('RPC in errore: `{ ok: false }`, UN `logErrore`, e non si annuncia niente', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: null, error: { code: '42883', message: 'function does not exist' } }
    db.righe = [riga(M1)]
    expect(await eseguiGiroProgrammate(c())).toEqual({ ok: false })
    expect(log.logErrore).toHaveBeenCalledTimes(1)
    expect(log.logErrore.mock.calls[0][0]).toMatchObject({ operazione: OPERAZIONE_GIRO_PROGRAMMATE })
    expect(db.letture).toHaveLength(0)
    expect(trig.notificaEvento).not.toHaveBeenCalled()
  })

  it('gli annunci falliti non fanno fallire il giro: tornano nel conteggio', async () => {
    db.rpcEsito.galleria_programmate_rilascia = { data: [], error: null }
    db.righe = [riga(M1)]
    dest.genitoriDiAlunni.mockRejectedValue(new Error('guasto'))
    expect(await eseguiGiroProgrammate(c())).toEqual({ ok: true, usciti: 0, trattenuti: 0, annunciati: 0, annunciFalliti: 1 })
  })
})

describe('il file non lascia dati personali nei log', () => {
  it('il sorgente non logga niente sotto una chiave che contiene `media` né sotto `job` (escono redatte)', () => {
    const src = readFileSync(path.join(process.cwd(), 'src/lib/gallery/programmate.ts'), 'utf8')
    const campiLog = [...src.matchAll(/logEvento\([^)]*\{([^}]*)\}/g)].map((m) => m[1]).join('\n')
    expect(campiLog).not.toMatch(/\bmedia\w*\s*:/i)
    expect(campiLog).not.toMatch(/\bjob\s*:/)
    expect(campiLog).toMatch(/entita_id/)
  })
})
