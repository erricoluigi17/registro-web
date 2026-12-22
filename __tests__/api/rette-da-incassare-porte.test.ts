// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import type { DBFinto, Scrittura } from '../fixtures/finto-supabase'

/**
 * RETTE DA INCASSARE: cinque porte, una regola sola (titolare, 2026-12-22). La regola è la funzione SQL, provata in
 * `__tests__/db/retta-dopo-ritiro.test.ts`: qui si prova che ogni porta la CHIEDE, si FERMA prima di scrivere, e distingue
 * «non ce ne sono» da «non ho potuto guardare» e da «la funzione qui non esiste» (la CI).
 */
const SEDE = '11111111-1111-4111-8111-111111111111'
const ALTRA_SEDE = '22222222-2222-4222-8222-222222222222'
const ALUNNO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const ALTROVE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const GENITORE = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
const RICHIESTA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'

type Rpc = { data: unknown; error: unknown }
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>, scritture: [] as unknown[],
  rette: { data: [], error: null } as { data: unknown; error: unknown }, chiesti: [] as string[][],
}))
vi.mock('@/lib/auth/require-staff', () => ({
  requireStaff: async () => ({ user: { id: 'u-1', role: 'admin', scuola_id: '11111111-1111-4111-8111-111111111111' } }),
}))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase } = await import('../fixtures/finto-supabase')
  return {
    createAdminClient: async () => creaFintoSupabase(h.db, [], {
      scritture: h.scritture as Scrittura[],
      rpc: {
        alunni_con_rette_da_incassare: (args: Record<string, unknown>) => { h.chiesti.push(args.p_alunni as string[]); return h.rette as never },
        elimina_alunno_definitivo: () => ({ data: { ok: false, code: 'rette_da_incassare' }, error: null }),
      },
    }),
  }
})

import { POST as ELIMINA } from '@/app/api/admin/students/elimina/route'
import { POST as SPAZIO } from '@/app/api/admin/students/libera-spazio/route'
import { POST as ERASE } from '@/app/api/admin/gdpr/erase/route'
import { GET as CANDIDATI } from '@/app/api/admin/gdpr/candidates/route'
import { GET as ELENCO, POST as EVADI } from '@/app/api/admin/gdpr/richieste/route'

const BLOCCATO: Rpc = { data: [{ alunno_id: ALUNNO, rette_aperte: 3, continua_a_pagare: true }], error: null }
const richiesta = (body?: unknown) => new Request('http://localhost/api/prova', body === undefined ? {} : {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}) as unknown as NextRequest

const alunno = (id: string, scuola: string) => ({
  id, scuola_id: scuola, nome: 'Finto', cognome: 'Prova', stato: 'ritirato', section_id: null, anonimizzato_il: null,
  documento_path: null, codice_fiscale: null, fiscal_code: null, spazio_liberato_il: null, archiviato_il: '2026-11-10T09:00:00Z',
})
beforeEach(() => {
  h.scritture = []; h.chiesti = []; h.rette = BLOCCATO
  h.db = {
    schools: [{ id: SEDE }, { id: ALTRA_SEDE }], utenti_scuole: [], utenti_sezioni: [], audit_scritture_docente: [], frequenze: [], anni_sede: [],
    alunni: [alunno(ALUNNO, SEDE), alunno(ALTROVE, ALTRA_SEDE)],
    student_parents: [{ student_id: ALUNNO, parent_id: GENITORE }],
    parents: [{ id: GENITORE, first_name: 'Finto', last_name: 'Prova', documento_path: null, auth_user_id: null }],
    richieste_cancellazione: [{ id: RICHIESTA, parent_id: GENITORE, stato: 'pending', scuola_id: SEDE, creata_il: '2026-12-01T09:00:00Z' }],
  } as DBFinto
})
/** Le scritture che contano: il log d'audit di un rifiuto non è una modifica dei dati. */
const datiToccati = () => (h.scritture as Scrittura[]).filter((s) => s.tabella !== 'audit_scritture_docente')

const PORTE: [string, () => Promise<Response>][] = [
  ['elimina, anteprima', () => ELIMINA(richiesta({ alunno_id: ALUNNO, mode: 'dryrun' }))],
  ['elimina, esecuzione con i pagamenti', () => ELIMINA(richiesta({ alunno_id: ALUNNO, mode: 'execute', scelta: 'elimina_con_pagamenti' }))],
  ['libera spazio, anteprima', () => SPAZIO(richiesta({ alunno_id: ALUNNO, mode: 'dryrun' }))],
  ['libera spazio, esecuzione', () => SPAZIO(richiesta({ alunno_id: ALUNNO, mode: 'execute', confirm: 'PROVA FINTO' }))],
  ['oblio, anteprima', () => ERASE(richiesta({ alunno_id: ALUNNO, mode: 'dryrun' }))],
  ['oblio, esecuzione', () => ERASE(richiesta({ alunno_id: ALUNNO, mode: 'execute', confirm: 'PROVA FINTO' }))],
  ['richiesta della famiglia, anteprima', () => EVADI(richiesta({ id: RICHIESTA, mode: 'dryrun' }))],
  ['richiesta della famiglia, evasione', () => EVADI(richiesta({ id: RICHIESTA, mode: 'execute', confirm: 'ANONIMIZZA' }))],
]

describe.each(PORTE)('%s', (_nome, chiama) => {
  it('con rette da incassare: 409 col motivo, e niente è cambiato', async () => {
    const res = await chiama()
    const corpo = await res.json()
    expect(corpo).toMatchObject({ codice: 'RETTE_DA_INCASSARE', rette: 3, continua_a_pagare: true })
    expect(res.status).toBe(409)
    expect(h.chiesti[0]).toContain(ALUNNO)
    expect(datiToccati()).toEqual([])
  })
  it('se non si è potuto guardare ci si ferma: 500, e niente è cambiato', async () => {
    h.rette = { data: null, error: { code: '57014', message: 'timeout' } }
    expect((await chiama()).status).toBe(500)
    expect(datiToccati()).toEqual([])
  })
  it('senza rette, o senza la funzione (la CI), non è questo che la ferma', async () => {
    for (const r of [{ data: [], error: null }, { data: null, error: { code: 'PGRST202', message: 'assente' } }]) {
      h.rette = r
      const corpo = await (await chiama()).json().catch(() => ({}))
      expect(corpo.codice).not.toBe('RETTE_DA_INCASSARE')
    }
  })
})

describe('gli elenchi lo dicono prima', () => {
  it('candidati all’oblio: il bambino resta in elenco, col segno', async () => {
    const elenco = await (await CANDIDATI(richiesta())).json()
    expect(elenco.find((a: { id: string }) => a.id === ALUNNO)).toMatchObject({ rette_da_incassare: true })
    h.rette = { data: [], error: null }
    expect((await (await CANDIDATI(richiesta())).json())[0]).toMatchObject({ rette_da_incassare: false })
  })
  it('candidati: una lettura caduta ferma l’elenco', async () => {
    h.rette = { data: null, error: { code: '57014' } }
    expect((await CANDIDATI(richiesta())).status).toBe(500)
  })
  it('richieste delle famiglie: quanti figli la tengono ferma; se non si è letto, `null` e non zero', async () => {
    expect((await (await ELENCO(richiesta())).json())[0]).toMatchObject({ alunni_rette_da_incassare: 1 })
    h.rette = { data: null, error: { code: '57014' } }
    expect((await (await ELENCO(richiesta())).json())[0]).toMatchObject({ alunni_rette_da_incassare: null })
  })
})

it('conta anche il figlio di un’altra sede: il debito è della stessa famiglia', async () => {
  h.db.student_parents = [{ student_id: ALUNNO, parent_id: GENITORE }, { student_id: ALTROVE, parent_id: GENITORE }]
  h.rette = { data: [{ alunno_id: ALTROVE, rette_aperte: 1, continua_a_pagare: false }], error: null }
  expect((await EVADI(richiesta({ id: RICHIESTA, mode: 'execute', confirm: 'ANONIMIZZA' }))).status).toBe(409)
  expect(h.chiesti[0]).toEqual([ALUNNO, ALTROVE])
  expect(h.db.richieste_cancellazione[0].stato, 'la richiesta resta in attesa').toBe('pending')
})
