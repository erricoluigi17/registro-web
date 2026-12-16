// @vitest-environment node

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'

/**
 * `supabase/ci/utenti_archiviato_il_solo_ci.sql` dà al database della CI la sola colonna `utenti.archiviato_il`
 * che le timbrature leggono. Deve essere l'istruzione della migrazione originale, alla lettera, e rilanciabile.
 */
const leggi = (percorso: string) => readFileSync(join(process.cwd(), percorso), 'utf8')
const SQL_CI = leggi('supabase/ci/utenti_archiviato_il_solo_ci.sql')
const ORIGINALE = leggi('supabase/migrations/20260920001032_docente_archiviato_e_cancella_fascicolo.sql')

const ISTRUZIONE = 'ALTER TABLE public.utenti\n  ADD COLUMN IF NOT EXISTS archiviato_il timestamptz;'

describe('utenti.archiviato_il · il file per il database della CI', () => {
  it('l’istruzione è quella della migrazione originale, alla lettera', () => {
    expect(ORIGINALE).toContain(ISTRUZIONE)
    expect(SQL_CI).toContain(ISTRUZIONE)
  })

  it('non contiene altro che commenti e quell’istruzione', () => {
    const senzaCommenti = SQL_CI.split('\n').filter((r) => !r.trim().startsWith('--')).join('\n').trim()
    expect(senzaCommenti).toBe(ISTRUZIONE)
  })

  it('si applica due volte di fila e la colonna c’è', async () => {
    const db = new PGlite()
    await db.exec('CREATE TABLE public.utenti (id uuid PRIMARY KEY);')
    await db.exec(SQL_CI)
    await db.exec(SQL_CI)
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'utenti' AND column_name = 'archiviato_il'`,
    )
    expect(r.rows[0].n).toBe(1)
  })
})
