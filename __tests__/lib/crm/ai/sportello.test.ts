import { describe, expect, it, vi } from 'vitest'
import { trovaGenitorePerTelefono } from '@/lib/crm/ai/sportello'
import { creaFintoSupabase, type DBFinto, type Riga, type RispostaRpc } from '../../../fixtures/finto-supabase'
import { SEDE_A, SEDE_B } from '../../../fixtures/sedi'

vi.mock('@/lib/logging/logger', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/logging/logger')>()),
  logEvento: vi.fn(),
  logErrore: vi.fn(),
}))

// Nomi e numeri inventati.
const ACCOUNT_1 = '20000000-0000-4000-8000-000000000001'
const ACCOUNT_2 = '20000000-0000-4000-8000-000000000002'
const PARENT_1 = '70000000-0000-4000-8000-000000000001'
const PARENT_2 = '70000000-0000-4000-8000-000000000002'
const ALUNNO_1 = '60000000-0000-4000-8000-000000000001'
const ALUNNO_2 = '60000000-0000-4000-8000-000000000002'
const ALUNNO_ALTRA_SEDE = '60000000-0000-4000-8000-0000000000b1'

const alunno = (id: string, nome: string, scuola = SEDE_A): Riga => ({ id, nome, cognome: 'Sintetico', scuola_id: scuola, stato: 'iscritto' })
const utente = (id: string, cellulare: string | null, campi: Riga = {}): Riga => ({
  id, cellulare, ruolo: 'genitore', attivo: true, scuola_id: SEDE_A, nome: 'Genitore', cognome: 'Sintetico', ...campi,
})

/** `figli_attivi` finta: per ogni account, le sue frequenze vive. */
function figliAttivi(perAccount: Record<string, { alunno: string; scuola: string }[]>) {
  return ({ p_utente }: Riga): RispostaRpc => ({
    data: (perAccount[String(p_utente)] ?? []).map((f, i) => ({
      alunno_id: f.alunno, frequenza_id: `f-${i}`, section_id: 's-1', scuola_id: f.scuola,
    })),
    error: null,
  })
}

function db(campi: Partial<DBFinto> = {}): DBFinto {
  return {
    utenti: [utente(ACCOUNT_1, '+39 333 000 0001')],
    alunni: [alunno(ALUNNO_1, 'Primo'), alunno(ALUNNO_2, 'Seconda'), alunno(ALUNNO_ALTRA_SEDE, 'Terzo', SEDE_B)],
    student_parents: [],
    parents: [],
    ...campi,
  }
}

function cerca(dati: DBFinto, telefono: string, figli = { [ACCOUNT_1]: [{ alunno: ALUNNO_1, scuola: SEDE_A }] }) {
  const client = creaFintoSupabase(dati, [], { rpc: { figli_attivi: figliAttivi(figli) } })
  return trovaGenitorePerTelefono(client, SEDE_A, telefono)
}

describe('trovaGenitorePerTelefono', () => {
  it('trova un genitore con tre modi di scrivere lo stesso numero', async () => {
    for (const telefono of ['3330000001', '+39 333 000 0001', '0039 333-0000001']) {
      expect(await cerca(db(), telefono)).toEqual({
        esito: 'uno', genitoreId: ACCOUNT_1, figli: [{ alunnoId: ALUNNO_1, nome: 'Primo' }],
      })
    }
  })

  it("lo trova anche dal numero della scheda anagrafica collegata all'account", async () => {
    const dati = db({
      utenti: [utente(ACCOUNT_1, null)],
      student_parents: [{ student_id: ALUNNO_1, parent_id: PARENT_1 }],
      parents: [{ id: PARENT_1, phone_numbers: ['333.000.0001'], auth_user_id: ACCOUNT_1, anonimizzato_il: null }],
    })
    expect(await cerca(dati, '3330000001')).toMatchObject({ esito: 'uno', genitoreId: ACCOUNT_1 })
  })

  it('account e scheda della stessa persona contano come uno', async () => {
    const dati = db({
      student_parents: [{ student_id: ALUNNO_1, parent_id: PARENT_1 }],
      parents: [{ id: PARENT_1, phone_numbers: ['3330000001'], auth_user_id: ACCOUNT_1, anonimizzato_il: null }],
    })
    expect(await cerca(dati, '3330000001')).toMatchObject({ esito: 'uno', genitoreId: ACCOUNT_1 })
  })

  it('due genitori con lo stesso numero danno «piu»', async () => {
    const dati = db({ utenti: [utente(ACCOUNT_1, '3330000001'), utente(ACCOUNT_2, '+393330000001')] })
    expect(await cerca(dati, '3330000001')).toEqual({ esito: 'piu' })
  })

  it('una scheda senza account con lo stesso numero di un account fa «piu»', async () => {
    const dati = db({
      student_parents: [{ student_id: ALUNNO_2, parent_id: PARENT_2 }],
      parents: [{ id: PARENT_2, phone_numbers: ['3330000001'], auth_user_id: null, anonimizzato_il: null }],
    })
    expect(await cerca(dati, '3330000001')).toEqual({ esito: 'piu' })
  })

  it('una scheda senza account da sola non basta: «nessuno»', async () => {
    const dati = db({
      utenti: [],
      student_parents: [{ student_id: ALUNNO_2, parent_id: PARENT_2 }],
      parents: [{ id: PARENT_2, phone_numbers: ['3330000001'], auth_user_id: null, anonimizzato_il: null }],
    })
    expect(await cerca(dati, '3330000001')).toEqual({ esito: 'nessuno' })
  })

  it('un figlio di un\'altra sede non compare', async () => {
    const figli = { [ACCOUNT_1]: [{ alunno: ALUNNO_1, scuola: SEDE_A }, { alunno: ALUNNO_ALTRA_SEDE, scuola: SEDE_B }] }
    expect(await cerca(db(), '3330000001', figli)).toEqual({
      esito: 'uno', genitoreId: ACCOUNT_1, figli: [{ alunnoId: ALUNNO_1, nome: 'Primo' }],
    })
  })

  it('senza figli attivi nella sede è «nessuno»', async () => {
    expect(await cerca(db(), '3330000001', { [ACCOUNT_1]: [{ alunno: ALUNNO_ALTRA_SEDE, scuola: SEDE_B }] }))
      .toEqual({ esito: 'nessuno' })
  })

  it('un account con la sede principale altrove ma un figlio attivo qui si trova', async () => {
    expect(await cerca(db({ utenti: [utente(ACCOUNT_1, '3330000001', { scuola_id: SEDE_B })] }), '3330000001'))
      .toMatchObject({ esito: 'uno', genitoreId: ACCOUNT_1 })
  })

  it('una scheda di un bambino non più iscritto non conta', async () => {
    const dati = db({
      utenti: [],
      alunni: [{ ...alunno(ALUNNO_1, 'Primo'), stato: 'ritirato' }],
      student_parents: [{ student_id: ALUNNO_1, parent_id: PARENT_2 }],
      parents: [{ id: PARENT_2, phone_numbers: ['3330000001'], auth_user_id: null, anonimizzato_il: null }],
    })
    const conAccount = { ...dati, utenti: [utente(ACCOUNT_1, '3330000001')] }
    expect(await cerca(conAccount, '3330000001')).toMatchObject({ esito: 'uno', genitoreId: ACCOUNT_1 })
  })

  it('un account disattivato o non genitore non conta', async () => {
    for (const altro of [{ attivo: false }, { ruolo: 'docente' }]) {
      expect(await cerca(db({ utenti: [utente(ACCOUNT_1, '3330000001', altro)] }), '3330000001'))
        .toEqual({ esito: 'nessuno' })
    }
  })

  it('una scheda anonimizzata non conta', async () => {
    const dati = db({
      utenti: [],
      student_parents: [{ student_id: ALUNNO_1, parent_id: PARENT_1 }],
      parents: [{ id: PARENT_1, phone_numbers: ['3330000001'], auth_user_id: ACCOUNT_1, anonimizzato_il: '2026-10-01T00:00:00Z' }],
    })
    expect(await cerca(dati, '3330000001')).toEqual({ esito: 'nessuno' })
  })

  it('un numero non valido o fisso corto è «nessuno» senza leggere niente', async () => {
    const lette: string[] = []
    const client = creaFintoSupabase(db(), lette, { rpc: { figli_attivi: figliAttivi({}) } })
    expect(await trovaGenitorePerTelefono(client, SEDE_A, 'ciao')).toEqual({ esito: 'nessuno' })
    expect(lette).toEqual([])
  })

  it('un guasto nella lettura non diventa «nessuno»', async () => {
    const client = creaFintoSupabase(db(), [], {
      errori: { utenti: { code: '57014', message: 'timeout' } },
      rpc: { figli_attivi: figliAttivi({}) },
    })
    expect(await trovaGenitorePerTelefono(client, SEDE_A, '3330000001')).toEqual({ esito: 'guasto' })
  })
})
