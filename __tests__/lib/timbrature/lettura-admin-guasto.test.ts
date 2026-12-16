// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SEDE_A } from '../../fixtures/sedi'
import { creaFintoSupabase } from '../../fixtures/finto-supabase'
import { dbTimbrature, RESPONSABILE } from '../../fixtures/timbrature-admin'

const log = vi.hoisted(() => [] as Array<{ livello: string }>)
vi.mock('@/lib/logging/logger', async (originale) => {
  const vero = await originale<typeof import('@/lib/logging/logger')>()
  return { ...vero, logErrore: () => { log.push({ livello: 'error' }) } }
})

import { direzioneDellaSede, nomiSedi, nomiUtenti, personaDellaSede } from '@/lib/timbrature/lettura-admin'

// Un errore su `utenti`, `utenti_scuole` o `schools` (tabelle che esistono già) è un guasto, mai «funzione-assente».
describe('lettura-admin: errori su tabelle che esistono già', () => {
  beforeEach(() => { log.length = 0 })
  const err = { code: '42703', message: 'colonna mancante' }
  const client = (errori: Record<string, typeof err>) => creaFintoSupabase(dbTimbrature(), [], { errori }) as never

  it.each([
    ['nomiUtenti', 'utenti', (db: never) => nomiUtenti(db, [RESPONSABILE])],
    ['nomiSedi', 'schools', (db: never) => nomiSedi(db, [SEDE_A])],
    ['personaDellaSede', 'utenti', (db: never) => personaDellaSede(db, SEDE_A, RESPONSABILE)],
    ['direzioneDellaSede (utenti)', 'utenti', (db: never) => direzioneDellaSede(db, SEDE_A)],
    ['direzioneDellaSede (utenti_scuole)', 'utenti_scuole', (db: never) => direzioneDellaSede(db, SEDE_A)],
  ])('%s con 42703 su %s: motivo «errore» e riga di log', async (_n, tabella, chiama) => {
    const r = await chiama(client({ [tabella]: err }))
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.motivo).toBe('errore')
    expect(log.length).toBeGreaterThan(0)
  })
})
