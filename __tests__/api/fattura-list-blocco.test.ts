import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `GET /api/pagamenti/fattura/list?pagamento_ids=a,b,c` — l'elenco fatture di più pagamenti in una richiesta sola.
 *
 * Nasce per spendere meno (una richiesta per riga di pagamento erano ~5 chiamate a Supabase ciascuna), ma è un elenco di
 * documenti fiscali di famiglie con minori: ogni pagamento deve passare le STESSE verifiche della richiesta singola.
 * Per questo qui il gate (`assertFatturaInScope`) e la visibilità (`caricaVisibilitaFatture`) sono quelli VERI, e il
 * database finto filtra davvero (`eq`, `in`, `range`, colonne scelte, tetto di 1000 righe): togliendo un filtro dalla
 * route, o il gate, questi test diventano rossi.
 *
 * uuid sintetici e nomi inventati: il repository è pubblico.
 */

type Riga = Record<string, unknown>

const uuid = (prefisso: string, n: number) => `${prefisso}-0000-4000-8000-${String(n).padStart(12, '0')}`

const SEDE_A = uuid('a0000000', 1)
const SEDE_B = uuid('b0000000', 2)
const UTENTE_MADRE = uuid('c0000000', 1)
const UTENTE_STAFF = uuid('c0000000', 9)
const SCHEDA_MADRE = uuid('d0000000', 1)
const SCHEDA_PADRE = uuid('d0000000', 2)
const FIGLIO_1 = uuid('e0000000', 1)
const FIGLIO_2 = uuid('e0000000', 2)
const ESTRANEO = uuid('e0000000', 3)

const P1 = uuid('10000000', 1) // FIGLIO_1, sede A
const P2 = uuid('10000000', 2) // FIGLIO_1, sede A
const P3 = uuid('10000000', 3) // FIGLIO_2, sede B
const P_ALTRUI = uuid('10000000', 4) // ESTRANEO, sede A
const P_INESISTENTE = uuid('10000000', 99)

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  tabelle: {} as Record<string, Record<string, unknown>[]>,
  errori: {} as Record<string, { code: string; message: string } | undefined>,
  letture: [] as string[],
  bucket: [] as string[],
  ricerche: [] as string[],
}))

const log = vi.hoisted(() => ({ logEvento: vi.fn(), logErrore: vi.fn(), logOk: vi.fn() }))
vi.mock('@/lib/logging/logger', () => log)
vi.mock('@/lib/auth/require-staff', () => ({
  requireUser: vi.fn(async () => ({ user: h.user })),
  requireStaff: vi.fn(async () => ({ user: h.user })),
}))

vi.mock('@/lib/supabase/server-client', () => ({
  createAdminClient: async () => ({
    from(tabella: string) {
      h.letture.push(tabella)
      const filtri: ((riga: Record<string, unknown>) => boolean)[] = []
      const ordini: string[] = []
      let colonne: string[] | null = null
      let intervallo: [number, number] | null = null

      const esegui = () => {
        const errore = h.errori[tabella]
        if (errore) return { data: null, error: errore }
        let righe = (h.tabelle[tabella] ?? []).filter((riga) => filtri.every((f) => f(riga)))
        righe = [...righe].sort((a, b) => {
          for (const c of ordini) {
            if (a[c] === b[c]) continue
            return (a[c] as number | string) < (b[c] as number | string) ? -1 : 1
          }
          return 0
        })
        if (intervallo) righe = righe.slice(intervallo[0], intervallo[1] + 1)
        // `max_rows` di PostgREST: oltre le 1000 righe taglia e non dice niente.
        righe = righe.slice(0, 1000)
        const scelte = colonne
        return {
          data: scelte ? righe.map((r) => Object.fromEntries(scelte.filter((c) => c in r).map((c) => [c, r[c]]))) : righe,
          error: null,
        }
      }

      const b: Record<string, unknown> = {}
      b.select = (elenco?: string) => {
        colonne = elenco ? elenco.split(',').map((c) => c.trim()) : null
        return b
      }
      b.eq = (colonna: string, valore: unknown) => {
        filtri.push((r) => r[colonna] === valore)
        return b
      }
      b.in = (colonna: string, valori: unknown[]) => {
        filtri.push((r) => valori.includes(r[colonna]))
        return b
      }
      b.order = (colonna: string) => {
        ordini.push(colonna)
        return b
      }
      b.limit = () => b
      b.range = (da: number, a: number) => {
        intervallo = [da, a]
        return b
      }
      b.maybeSingle = async () => {
        const { data, error } = esegui()
        return { data: data?.[0] ?? null, error }
      }
      b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko)
      return b
    },
    storage: {
      from: () => ({
        list: async (_radice: string, opzioni: { search: string }) => {
          h.ricerche.push(opzioni.search)
          return { data: h.bucket.filter((n) => n.includes(opzioni.search)).map((name) => ({ name })), error: null }
        },
      }),
    },
  }),
}))

import { GET } from '@/app/api/pagamenti/fattura/list/route'

const URL_BASE = 'http://test/api/pagamenti/fattura/list'
const chiedi = (query: string) => GET(new Request(`${URL_BASE}?${query}`))
const inBlocco = (...ids: string[]) => chiedi(`pagamento_ids=${ids.join(',')}`)

type Corpo = { success?: boolean; data: Record<string, Riga[]>; negati: string[]; codice?: string }
const corpoDi = async (...ids: string[]) => {
  const res = await inBlocco(...ids)
  expect(res.status).toBe(200)
  return (await res.json()) as Corpo
}

const quante = (tabella: string) => h.letture.filter((t) => t === tabella).length

const pagamento = (id: string, alunno: string, sede: string, tipo = 'singolo'): Riga => ({
  id,
  alunno_id: alunno,
  scuola_id: sede,
  tipo,
})

let progressivo = 0
const fattura = (pagamentoId: string, sede: string, extra: Riga = {}): Riga => {
  progressivo += 1
  return {
    id: uuid('f0000000', progressivo),
    pagamento_id: pagamentoId,
    scuola_id: sede,
    numero: progressivo,
    anno: 2026,
    quota_label: null,
    quota_adult_id: null,
    intestatario: { nome: 'Nome', cognome: 'Sintetico' },
    pdf_path: `${pagamentoId}-${progressivo}.pdf`,
    sdi_stato: 4,
    sdi_stato_label: 'Scartata',
    sdi_scarto_motivo: '00311 - motivo di prova',
    modalita_emissione: 'ordinaria',
    parent_registry_id: SCHEDA_MADRE,
    ...extra,
  }
}

const famiglia = () => ({ id: UTENTE_MADRE, role: 'genitore', ruolo: 'genitore', scuola_id: SEDE_A })
const segreteria = () => ({ id: UTENTE_STAFF, role: 'segreteria', ruolo: 'segreteria', scuola_id: SEDE_A })

beforeEach(() => {
  vi.clearAllMocks()
  progressivo = 0
  h.user = famiglia()
  h.errori = {}
  h.letture = []
  h.ricerche = []
  h.tabelle = {
    pagamenti: [
      pagamento(P1, FIGLIO_1, SEDE_A),
      pagamento(P2, FIGLIO_1, SEDE_A),
      pagamento(P3, FIGLIO_2, SEDE_B),
      pagamento(P_ALTRUI, ESTRANEO, SEDE_A),
    ],
    fatture_emesse: [
      fattura(P1, SEDE_A),
      fattura(P2, SEDE_A),
      fattura(P3, SEDE_B),
      fattura(P_ALTRUI, SEDE_A),
    ],
    legame_genitori_alunni: [
      { genitore_id: UTENTE_MADRE, alunno_id: FIGLIO_1 },
      { genitore_id: UTENTE_MADRE, alunno_id: FIGLIO_2 },
    ],
    parents: [{ id: SCHEDA_MADRE, auth_user_id: UTENTE_MADRE }],
    student_parents: [],
    admin_settings: [
      { scuola_id: SEDE_A, fatture_visibilita_attiva_il: null },
      { scuola_id: SEDE_B, fatture_visibilita_attiva_il: null },
    ],
    utenti_scuole: [],
  }
  h.bucket = h.tabelle.fatture_emesse.map((f) => String(f.pdf_path))
})

describe('il contratto', () => {
  it('3 pagamenti propri: 3 chiavi, una lettura di `pagamenti`, una di `fatture_emesse`', async () => {
    const corpo = await corpoDi(P1, P2, P3)

    expect(corpo.success).toBe(true)
    expect(Object.keys(corpo.data)).toEqual([P1, P2, P3])
    expect(corpo.negati).toEqual([])
    expect([P1, P2, P3].map((p) => corpo.data[p].map((r) => r.numero))).toEqual([[1], [2], [3]])
    expect(quante('pagamenti')).toBe(1)
    expect(quante('fatture_emesse')).toBe(1)
    // Una verifica per alunno (due figli, tre pagamenti) e una visibilità per sede.
    expect(quante('legame_genitori_alunni')).toBe(2)
    expect(quante('admin_settings')).toBe(2)
    expect(quante('parents')).toBe(2)
  })

  it.each([
    ['famiglia', famiglia, [P1, P2, P3]],
    ['segreteria', segreteria, [P1, P2, P_ALTRUI]],
  ])('%s: ogni elenco è identico a quello della richiesta singola', async (_chi, utente, ids) => {
    h.user = utente()
    const blocco = await corpoDi(...ids)

    for (const id of ids) {
      const singolo = (await (await chiedi(`pagamento_id=${id}`)).json()) as { data: Riga[] }
      expect(singolo.data).toHaveLength(1)
      expect(blocco.data[id]).toStrictEqual(singolo.data)
    }
  })

  it('un pagamento ammesso senza fatture ha la sua chiave, vuota', async () => {
    h.tabelle.fatture_emesse = h.tabelle.fatture_emesse.filter((f) => f.pagamento_id !== P2)
    const corpo = await corpoDi(P1, P2)
    expect(corpo.data[P2]).toEqual([])
    expect(corpo.negati).toEqual([])
  })

  it('id ripetuti contati una volta, e la chiave è quella chiesta', async () => {
    const corpo = await corpoDi(...Array.from({ length: 60 }, () => P1), P2)
    expect(Object.keys(corpo.data)).toEqual([P1, P2])
    expect(corpo.data[P1]).toHaveLength(1)
  })

  it('50 id passano, 51 no', async () => {
    const tanti = Array.from({ length: 51 }, (_, i) => uuid('20000000', i + 1))

    expect((await inBlocco(...tanti.slice(0, 50))).status).toBe(200)
    h.letture = []
    expect((await inBlocco(...tanti)).status).toBe(400)
    expect(h.letture).toEqual([])
  })

  it.each([
    ['i due parametri insieme', `pagamento_id=${P1}&pagamento_ids=${P2}`],
    ['nessuno dei due', 'userId=x'],
    ['elenco vuoto', 'pagamento_ids='],
    ['un id che non è un uuid', `pagamento_ids=${P1},ciao`],
    ['virgola in coda', `pagamento_ids=${P1},`],
    ['parametro ripetuto', `pagamento_ids=${P1}&pagamento_ids=${P2}`],
  ])('400: %s, e il database non si tocca', async (_caso, query) => {
    expect((await chiedi(query)).status).toBe(400)
    expect(h.letture).toEqual([])
  })
})

describe('chi non può non vede, e gli altri sì', () => {
  it('altrui e inesistente finiscono in `negati`, indistinguibili; dell’altrui non esce niente', async () => {
    const res = await inBlocco(P1, P_ALTRUI, P_INESISTENTE, P3)
    const testo = await res.text()
    const corpo = JSON.parse(testo) as Corpo

    expect(res.status).toBe(200)
    expect(corpo.negati).toEqual([P_ALTRUI, P_INESISTENTE])
    expect(Object.keys(corpo)).toEqual(['success', 'data', 'negati'])
    expect(Object.keys(corpo.data)).toEqual([P1, P3])
    expect(testo).not.toContain(String(h.tabelle.fatture_emesse[3].id))
    expect(h.ricerche).not.toContain(P_ALTRUI)
  })

  it('tutti negati: nessuna lettura del registro e nessuna dello Storage', async () => {
    const corpo = await corpoDi(P_ALTRUI, P_INESISTENTE)
    expect(corpo.data).toEqual({})
    expect(corpo.negati).toEqual([P_ALTRUI, P_INESISTENTE])
    expect(quante('fatture_emesse')).toBe(0)
    expect(h.ricerche).toEqual([])
  })

  it('ogni pagamento rifiutato lascia la sua riga di log, come nella richiesta singola', async () => {
    const altro = uuid('10000000', 5)
    h.tabelle.pagamenti.push(pagamento(altro, ESTRANEO, SEDE_A))

    const corpo = await corpoDi(P_ALTRUI, altro)

    expect(corpo.negati).toEqual([P_ALTRUI, altro])
    const tentativi = log.logEvento.mock.calls
      .filter((c) => (c[2] as Riga).tipo === 'fattura-non-della-famiglia')
      .map((c) => (c[2] as Riga).pagamento_id)
    expect(tentativi.sort()).toEqual([P_ALTRUI, altro].sort())
  })

  it('un docente non genitore del bambino: tutto negato', async () => {
    h.user = { id: UTENTE_STAFF, role: 'educator', ruolo: 'educator', scuola_id: SEDE_A }
    const corpo = await corpoDi(P1, P2)
    expect(corpo.negati).toEqual([P1, P2])
    expect(corpo.data).toEqual({})
  })

  it('segreteria: lo stesso bambino con pagamenti in due sedi, passa solo quello della propria', async () => {
    // Il gate dello staff guarda la sede DEL PAGAMENTO: una verifica presa in prestito dall'altro pagamento
    // dello stesso alunno aprirebbe il plesso sbagliato.
    h.user = segreteria()
    const fuori = uuid('10000000', 6)
    h.tabelle.pagamenti.push(pagamento(fuori, FIGLIO_1, SEDE_B))
    h.tabelle.fatture_emesse.push(fattura(fuori, SEDE_B))

    for (const ids of [[P1, fuori], [fuori, P1]]) {
      const corpo = await corpoDi(...ids)
      expect(corpo.negati).toEqual([fuori])
      expect(Object.keys(corpo.data)).toEqual([P1])
    }
  })

  it('segretaria che è anche mamma: passa il figlio nell’altra sede, non un altro bambino di quella sede', async () => {
    h.user = { ...segreteria(), id: UTENTE_MADRE, ruoli: ['segreteria', 'genitore'] }
    const altraSede = uuid('10000000', 7)
    h.tabelle.pagamenti.push(pagamento(altraSede, ESTRANEO, SEDE_B))

    const corpo = await corpoDi(P3, altraSede, P_ALTRUI)

    expect(corpo.negati).toEqual([altraSede])
    expect(Object.keys(corpo.data)).toEqual([P3, P_ALTRUI])
  })
})

describe('la visibilità per documento', () => {
  const quote = (pagamentoId: string) => [
    fattura(pagamentoId, SEDE_A, { modalita_emissione: 'quote_separate', parent_registry_id: SCHEDA_MADRE, quota_adult_id: SCHEDA_MADRE }),
    fattura(pagamentoId, SEDE_A, { modalita_emissione: 'quote_separate', parent_registry_id: SCHEDA_PADRE, quota_adult_id: SCHEDA_PADRE }),
  ]

  it.each(['split', 'singolo'])('genitori separati (voce %s): solo le righe col proprio `parent_registry_id`', async (tipo) => {
    h.tabelle.pagamenti[0] = pagamento(P1, FIGLIO_1, SEDE_A, tipo)
    const [mia, altra] = quote(P1)
    h.tabelle.fatture_emesse = [mia, altra]
    h.bucket = [String(mia.pdf_path), String(altra.pdf_path)]

    const corpo = await corpoDi(P1, P2)

    expect(corpo.data[P1].map((r) => r.id)).toEqual([mia.id])
  })

  it('voce divisa e voce ordinaria nella stessa richiesta: ognuna con la sua regola', async () => {
    h.tabelle.pagamenti[0] = pagamento(P1, FIGLIO_1, SEDE_A, 'split')
    const delPadre = fattura(P1, SEDE_A, { parent_registry_id: SCHEDA_PADRE })
    const condivisa = fattura(P2, SEDE_A, { parent_registry_id: SCHEDA_PADRE })
    h.tabelle.fatture_emesse = [delPadre, condivisa]

    for (const ids of [[P1, P2], [P2, P1]]) {
      const corpo = await corpoDi(...ids)
      expect(corpo.data[P1]).toEqual([])
      expect(corpo.data[P2].map((r) => r.id)).toEqual([condivisa.id])
    }
  })

  it('`sdi_scarto_motivo`: assente per la famiglia, presente per la segreteria', async () => {
    const famigliaTesto = await (await inBlocco(P1, P2, P3)).text()
    expect(famigliaTesto).not.toContain('sdi_scarto_motivo')
    expect(famigliaTesto).not.toContain('00311')

    h.user = segreteria()
    const corpo = await corpoDi(P1, P2)
    expect(corpo.data[P1][0].sdi_scarto_motivo).toBe('00311 - motivo di prova')
  })

  it('una riga registrata su un’altra sede non esce, e resta un log', async () => {
    h.tabelle.fatture_emesse[0] = fattura(P1, SEDE_B)

    const corpo = await corpoDi(P1, P2)

    expect(corpo.data[P1]).toEqual([])
    expect(corpo.data[P2]).toHaveLength(1)
    expect(log.logEvento).toHaveBeenCalledWith(
      'fattura',
      'error',
      expect.objectContaining({ esito: 'registro-sede-incoerente', pagamento_id: P1, righe_fuori_sede: 1 }),
      undefined,
      expect.anything(),
    )
  })

  it('lo Storage si interroga solo per i pagamenti con righe visibili che hanno un PDF', async () => {
    h.tabelle.pagamenti[1] = pagamento(P2, FIGLIO_1, SEDE_A, 'split')
    h.tabelle.fatture_emesse = [
      fattura(P1, SEDE_A),
      fattura(P2, SEDE_A, { parent_registry_id: SCHEDA_PADRE }),
      fattura(P3, SEDE_B, { pdf_path: null }),
    ]
    h.bucket = h.tabelle.fatture_emesse.map((f) => String(f.pdf_path))

    const corpo = await corpoDi(P1, P2, P3)

    expect(h.ricerche).toEqual([P1])
    expect(corpo.data[P1][0].pdf_disponibile).toBe(true)
    expect(corpo.data[P3][0].pdf_disponibile).toBe(false)
  })

  it('oltre le 1000 righe non si perde niente', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => uuid('30000000', i + 1))
    h.tabelle.pagamenti = ids.map((id) => pagamento(id, FIGLIO_1, SEDE_A))
    // 21 quote distinte per pagamento: 1050 righe.
    h.tabelle.fatture_emesse = Array.from({ length: 21 }, (_, q) =>
      ids.map((id) => fattura(id, SEDE_A, { quota_adult_id: uuid('40000000', q + 1), pdf_path: null })),
    ).flat()

    const corpo = await corpoDi(...ids)

    expect(Object.values(corpo.data).map((righe) => righe.length)).toEqual(ids.map(() => 21))
  })
})

describe('un guasto è un 500, mai un «negato»', () => {
  const GUASTO = { code: '42501', message: 'permission denied' }

  it.each([
    ['pagamenti', famiglia],
    ['fatture_emesse', famiglia],
    ['admin_settings', famiglia],
    ['parents', famiglia],
  ])('lettura di `%s` fallita → 500 LETTURA_FALLITA', async (tabella, utente) => {
    h.user = utente()
    h.errori[tabella] = GUASTO

    const res = await inBlocco(P1, P2)
    const testo = await res.text()

    expect(res.status).toBe(500)
    expect(JSON.parse(testo).codice).toBe('LETTURA_FALLITA')
    expect(testo).not.toContain('permission denied')
    expect(testo).not.toContain('negati')
  })

  it('il legame genitore non leggibile → 500, non `negati`', async () => {
    h.errori.legame_genitori_alunni = GUASTO

    const res = await inBlocco(P1, P2)

    expect(res.status).toBe(500)
    expect((await res.json()).codice).toBe('FATTURA_ACCESSO_NON_VERIFICATO')
    expect(quante('fatture_emesse')).toBe(0)
  })

  it('schema del registro assente → ogni ammesso con elenco vuoto', async () => {
    h.errori.fatture_emesse = { code: '42P01', message: 'relation does not exist' }

    const corpo = await corpoDi(P1, P_ALTRUI)

    expect(corpo.data).toEqual({ [P1]: [] })
    expect(corpo.negati).toEqual([P_ALTRUI])
  })
})
