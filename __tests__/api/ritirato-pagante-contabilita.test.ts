import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as XLSX from 'xlsx'
import type { DBFinto } from '../fixtures/finto-supabase'
import { NOME_SEDE_A, SEDE_A } from '../fixtures/sedi'

/**
 * IL RITIRATO CHE PAGA FINO A FINE ANNO, visto dalla contabilità: sta nella classe da cui viene e porta l'etichetta «ritirato»;
 * il ritirato qualunque resta dov'era. E sul database senza le colonne nuove (la CI) tutto risponde come prima.
 */
const h = vi.hoisted(() => ({
  requireStaff: vi.fn(), requireUser: vi.fn(), db: {} as DBFinto,
  errori: {} as Record<string, { code: string }>, rette: vi.fn(),
}))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: h.requireStaff, requireUser: h.requireUser }))
vi.mock('@/lib/supabase/server-client', async () => {
  const { creaFintoSupabase } = await import('../fixtures/finto-supabase')
  const c = () => creaFintoSupabase(h.db, [], { errori: h.errori, rpc: { alunni_con_rette_da_incassare: (a) => h.rette(a) } })
  return { createAdminClient: async () => c(), createClient: async () => c() }
})

import { GET as elenco } from '@/app/api/admin/students/route'
import { GET as esporta } from '@/app/api/pagamenti/export/route'
import { GET as aCarico } from '@/app/api/pagamenti/rette-a-carico/route'
import { GET as famiglia } from '@/app/api/parent/students/route'

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const [SEZ_1, SEZ_2, ISCRITTO, PAGANTE, RITIRATO, FRATELLO, GENITORE] = [1, 2, 11, 12, 13, 14, 21].map(uuid)

const alunno = (id: string, extra: Record<string, unknown> = {}) => ({
  id, scuola_id: SEDE_A, nome: 'Prova', cognome: id.slice(6, 8), data_nascita: null, codice_fiscale: null, gender: 'M',
  classe_sezione: null, section_id: null, stato: 'ritirato', note_mediche: null, allergies: null, allergeni: null,
  archiviato_il: '2026-11-10T10:00:00Z', archiviato_classe_sezione: null, spazio_liberato_il: null, anonimizzato_il: null,
  retta_a_carico_di: null, ...extra,
})
const frequenza = (alunno_id: string, retta_dopo_ritiro: boolean, anno_sede_id = 'anno-26') => ({
  id: `f-${alunno_id}`, alunno_id, scuola_id: SEDE_A, anno_sede_id, stato: 'ritirato', retta_dopo_ritiro,
  retta_dopo_ritiro_section_id: retta_dopo_ritiro ? SEZ_1 : null,
})
const voce = (id: string, a: Record<string, unknown>) => ({
  id, scuola_id: SEDE_A, alunno_id: a.id, descrizione: `Retta ${id}`, importo: 150, importo_pagato: 0, scadenza: '2027-01-05',
  periodo_competenza: '2027-01-01', stato: 'da_pagare', tipo: 'singolo', fattura_stato: null, categoria_id: null,
  alunni: a, payment_categories: { nome: 'Retta' },
})

beforeEach(() => {
  vi.clearAllMocks()
  h.errori = {}
  h.requireStaff.mockResolvedValue({ user: { id: 'seg-1', role: 'segreteria', scuola_id: SEDE_A } })
  h.requireUser.mockResolvedValue({ user: { id: GENITORE, role: 'genitore' }, response: null })
  h.rette.mockReturnValue({ data: [], error: null })
  const alunni = [
    alunno(ISCRITTO, { stato: 'iscritto', section_id: SEZ_1, classe_sezione: 'Prima', archiviato_il: null }),
    alunno(PAGANTE), alunno(RITIRATO),
    alunno(FRATELLO, { stato: 'iscritto', section_id: SEZ_2, classe_sezione: 'Seconda', archiviato_il: null, retta_a_carico_di: PAGANTE }),
  ]
  h.db = {
    schools: [{ id: SEDE_A, nome: NOME_SEDE_A }], scuole: [{ id: SEDE_A, nome: NOME_SEDE_A, attiva: true, config: {} }],
    utenti: [{ id: 'seg-1', ruolo: 'segreteria', scuola_id: SEDE_A }], utenti_scuole: [{ utente_id: 'seg-1', scuola_id: SEDE_A }],
    sections: [{ id: SEZ_1, name: 'Prima' }, { id: SEZ_2, name: 'Seconda' }],
    anni_sede: [{ id: 'anno-26', stato: 'corrente' }, { id: 'anno-25', stato: 'chiuso' }],
    alunni, frequenze: [frequenza(PAGANTE, true), frequenza(RITIRATO, false)],
    pagamenti: alunni.slice(0, 3).map((a, i) => voce(`p-${i}`, a)),
    legame_genitori_alunni: [{ genitore_id: GENITORE, alunno_id: PAGANTE }], parents: [], student_parents: [],
  }
})

type Riga = { id: string; ritirato?: boolean; classe_sezione?: string | null; section_id?: string | null; paga_fino_fine_anno?: boolean }
const chiedi = async (qs: string) => {
  const res = await elenco(new Request(`http://localhost/api/admin/students?${qs}`) as never)
  return { stato: res.status, righe: (await res.json()) as Riga[] }
}
const SCHEMA_VECCHIO = { frequenze: { code: '42703' } }

describe('GET /api/admin/students', () => {
  it('«iscritti + ritirati paganti»: entra solo chi paga, con la classe da cui viene e l’etichetta', async () => {
    const { righe } = await chiedi('stato=iscritto&con_ritirati_paganti=1')
    expect(righe.map((r) => r.id).sort()).toEqual([ISCRITTO, PAGANTE, FRATELLO])
    expect(righe.find((r) => r.id === PAGANTE)).toMatchObject({ ritirato: true, section_id: SEZ_1, classe_sezione: 'Prima' })
    expect(righe.find((r) => r.id === ISCRITTO)?.ritirato).toBeUndefined()
  })

  it('senza il parametro l’elenco degli iscritti è quello di sempre', async () => {
    expect((await chiedi('stato=iscritto')).righe.map((r) => r.id).sort()).toEqual([ISCRITTO, FRATELLO])
  })

  it('un anno chiuso non conta più: l’interruttore vale solo per l’anno del ritiro', async () => {
    h.db.frequenze = [frequenza(PAGANTE, true, 'anno-25')]
    expect((await chiedi('stato=iscritto&con_ritirati_paganti=1')).righe.map((r) => r.id).sort()).toEqual([ISCRITTO, FRATELLO])
  })

  it('fra i non iscritti si vede chi paga ancora', async () => {
    const { righe } = await chiedi('elenco=non_iscritti')
    expect(righe.find((r) => r.id === PAGANTE)?.paga_fino_fine_anno).toBe(true)
    expect(righe.find((r) => r.id === RITIRATO)?.paga_fino_fine_anno).toBe(false)
  })

  it('database non migrato: 200, con i soli iscritti; lettura caduta: 500, non un elenco monco', async () => {
    h.errori = SCHEMA_VECCHIO
    const vecchio = await chiedi('stato=iscritto&con_ritirati_paganti=1')
    expect([vecchio.stato, vecchio.righe.length]).toEqual([200, 2])
    h.errori = { frequenze: { code: '57014' } }
    expect((await chiedi('stato=iscritto&con_ritirati_paganti=1')).stato).toBe(500)
  })
})

describe('GET /api/pagamenti/export', () => {
  const righe = async (qs: string) => {
    const res = await esporta(new NextRequest(`http://localhost/api/pagamenti/export?tipo=scadenzario&${qs}`))
    expect(res.status).toBe(200)
    const foglio = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' })
    return XLSX.utils.sheet_to_json<Record<string, string>>(foglio.Sheets[foglio.SheetNames[0]])
  }

  it('il filtro per classe tiene il ritirato che paga, e la colonna Sezione dice da dove viene', async () => {
    const trovate = await righe(`section_ids=${SEZ_1}`)
    expect(trovate.map((r) => r.Descrizione).sort()).toEqual(['Retta p-0', 'Retta p-1'])
    expect(trovate.find((r) => r.Descrizione === 'Retta p-1')?.Sezione).toBe('Prima (ritirato)')
  })

  it('un’altra classe non lo vede', async () => {
    expect((await righe(`section_ids=${SEZ_2}`)).map((r) => r.Descrizione)).not.toContain('Retta p-1')
  })

  it('database non migrato: il filtro per classe resta quello di prima', async () => {
    h.errori = SCHEMA_VECCHIO
    expect((await righe(`section_ids=${SEZ_1}`)).map((r) => r.Descrizione)).toEqual(['Retta p-0'])
  })
})

describe('GET /api/pagamenti/rette-a-carico', () => {
  const pagante = async () => {
    const res = await aCarico(new NextRequest('http://localhost/api/pagamenti/rette-a-carico'))
    expect(res.status).toBe(200)
    return JSON.stringify(await res.json())
  }

  it('chi paga per il fratello è ritirato ma paga ancora: nessun avviso; a interruttore spento l’avviso c’è', async () => {
    expect(await pagante()).toContain('"iscritto":true')
    h.db.frequenze = [frequenza(PAGANTE, false)]
    expect(await pagante()).toContain('"iscritto":false')
  })
})

describe('GET /api/parent/students — la home di chi ha solo un ritirato', () => {
  const corpo = async () => (await famiglia(new Request(`http://localhost/api/parent/students?userId=${GENITORE}`))).json()
  const rette = (continua: boolean) => h.rette.mockReturnValue({ data: [{ alunno_id: PAGANTE, rette_aperte: 1, continua_a_pagare: continua }], error: null })

  it('interruttore acceso: nessun figlio attivo, e la home sa che le rette continuano', async () => {
    rette(true)
    expect(await corpo()).toMatchObject({ data: [], in_attesa: true, retta_continua: true })
  })

  it('solo rette vecchie da saldare: la risposta è quella di sempre', async () => {
    rette(false)
    expect(await corpo()).not.toHaveProperty('retta_continua')
  })

  it('funzione assente o guasta: la home risponde lo stesso, senza il riquadro', async () => {
    for (const code of ['PGRST202', '57014']) {
      h.rette.mockReturnValue({ data: null, error: { code, message: 'x' } })
      const c = await corpo()
      expect(c.in_attesa).toBe(true)
      expect(c).not.toHaveProperty('retta_continua')
    }
  })

  it('una famiglia con un figlio iscritto non chiede niente in più', async () => {
    h.db.legame_genitori_alunni = [{ genitore_id: GENITORE, alunno_id: ISCRITTO }]
    expect((await corpo()).data).toHaveLength(1)
    expect(h.rette).not.toHaveBeenCalled()
  })
})
