// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione, senzaCommentiSql } from '../lib/sql-da-migrazioni'

/**
 * TIMBRATURE DELLE INSEGNANTI · Task 2 (database).
 *
 * Esegue su un Postgres vero (PGlite) la migrazione `*_timbrature_insegnanti.sql`, intera. Lo schema attorno è
 * MINIMO e scritto a mano: `schools`, `utenti` e `app_log` con le sole colonne che la migrazione tocca.
 * Solo uuid inventati: il repository è pubblico.
 */

const SUFFISSO = '_timbrature_insegnanti.sql'

const SEDE = '11111111-1111-4111-8111-111111111111'
const SEDE_PROVA = 'e2e00000-0000-4000-8000-000000000001'
const MARIA = 'aaaaaaaa-0000-4000-8000-000000000001'
const ANNA = 'aaaaaaaa-0000-4000-8000-000000000002'
const SEGRETERIA = 'aaaaaaaa-0000-4000-8000-000000000009'

const TABELLE = [
  'timbrature_regole', 'timbrature_orari_sede', 'timbrature_schermi', 'turni_personale', 'timbrature_personale',
  'variazioni_personale', 'ritardi_decisioni', 'timbrature_chiusure', 'informative_personale_viste',
]

let db: PGlite

async function schema(): Promise<void> {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    -- I permessi di default di Supabase: senza, un REVOKE dimenticato nella migrazione non si vedrebbe.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE TABLE public.schools (id uuid PRIMARY KEY);
    CREATE TABLE public.utenti (id uuid PRIMARY KEY);
    CREATE TABLE public.app_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      giorno date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
      livello text NOT NULL,
      evento text NOT NULL,
      sorgente text NOT NULL DEFAULT 'server',
      messaggio text NOT NULL,
      fingerprint text NOT NULL,
      occorrenze int NOT NULL DEFAULT 1,
      visto_l_ultima timestamptz NOT NULL DEFAULT now(),
      contesto jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE UNIQUE INDEX app_log_impronta_giorno_key ON public.app_log (fingerprint, giorno);
  `)
  await db.exec(migrazione(SUFFISSO))
}

async function righe<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}

// Una pausa prima di ogni chiamata: l'orologio di PGlite va al millisecondo, e due timbrature nello stesso istante
// si ordinerebbero a caso (su Postgres vero i microsecondi bastano).
const registra = async (utente: string, verso: string, metodo = 'qr', sede = SEDE) => {
  await new Promise((r) => setTimeout(r, 5))
  return righe<{ id: string, avvenuta_il: string, gia_registrata: boolean }>(
    'SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [utente, sede, verso, metodo])
}

/** L'inizio del giorno di Roma di oggi: i casi si costruiscono a partire da qui, non da «N minuti fa». */
const INIZIO = `(date_trunc('day', now() AT TIME ZONE 'Europe/Rome') AT TIME ZONE 'Europe/Rome')`
const minuti = (n: number) => `${INIZIO} + interval '${n} minutes'`
const MESI_FA = (n: number) => `now() - interval '${n} months'`

/** Una timbratura già nel registro, all'istante `quando` (espressione SQL). */
async function inserisci(utente: string, verso: string, quando: string, extra: { annulla?: string, soloAnnulla?: boolean, sede?: string } = {}): Promise<string> {
  const r = await righe<{ id: string }>(
    `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, avvenuta_il, metodo, registrata_da, motivo, annulla_id, solo_annulla)
     VALUES ($1, $2, $3, ${quando}, 'manuale', $4, 'dimenticata', $5, $6) RETURNING id`,
    [utente, extra.sede ?? SEDE, verso, SEGRETERIA, extra.annulla ?? null, extra.soloAnnulla ?? false])
  return r[0].id
}

/** Minuti trascorsi dalla mezzanotte di Roma. I casi del giorno stanno nei primi minuti: servono almeno 8 minuti di giorno. */
async function minutiDaMezzanotte(): Promise<number> {
  const r = await righe<{ m: number }>(`SELECT (extract(epoch FROM now() - ${INIZIO}) / 60)::int AS m`)
  return r[0].m
}

async function errore(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

beforeAll(async () => {
  db = new PGlite()
  await schema()
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.exec(`
    DELETE FROM public.app_log;
    ALTER TABLE public.timbrature_personale DISABLE TRIGGER USER;
    ALTER TABLE public.ritardi_decisioni DISABLE TRIGGER USER;
    DELETE FROM public.timbrature_personale WHERE annulla_id IS NOT NULL;
    DELETE FROM public.timbrature_personale;
    DELETE FROM public.ritardi_decisioni;
    ALTER TABLE public.timbrature_personale ENABLE TRIGGER USER;
    ALTER TABLE public.ritardi_decisioni ENABLE TRIGGER USER;
    DELETE FROM public.variazioni_personale;
    DELETE FROM public.turni_personale;
    DELETE FROM public.timbrature_chiusure;
    DELETE FROM public.timbrature_regole;
    DELETE FROM public.timbrature_orari_sede;
    DELETE FROM public.utenti;
    DELETE FROM public.schools;
    INSERT INTO public.schools (id) VALUES ('${SEDE}'), ('${SEDE_PROVA}');
    INSERT INTO public.utenti (id) VALUES ('${MARIA}'), ('${ANNA}'), ('${SEGRETERIA}');
  `)
})

describe('timbratura_registra', () => {
  it('una doppia chiamata ravvicinata dà una riga sola', async () => {
    const a = await registra(MARIA, 'entrata')
    const b = await registra(MARIA, 'entrata')
    expect(a[0].gia_registrata).toBe(false)
    expect(b[0].gia_registrata).toBe(true)
    expect(b[0].id).toBe(a[0].id)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(1)
  })

  it('entrata, uscita, rientro sono tre righe', async () => {
    await registra(MARIA, 'entrata')
    await registra(MARIA, 'uscita')
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(3)
  })

  it('lo stesso verso dopo più di 2 minuti è GIA_TIMBRATO', async (ctx) => {
    if ((await minutiDaMezzanotte()) < 8) ctx.skip() // nei primi minuti dopo la mezzanotte di Roma «+1 minuto» è nel futuro
    await inserisci(MARIA, 'entrata', minuti(1))
    expect(await errore(registra(MARIA, 'entrata'))).toContain('GIA_TIMBRATO')
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(1)
  })

  it('un\'entrata ieri senza uscita non impedisce di entrare oggi', async () => {
    await inserisci(MARIA, 'entrata', `${INIZIO} - interval '1 hour'`)
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(2)
  })

  it('le persone non si pestano i piedi', async () => {
    await registra(MARIA, 'entrata')
    const r = await registra(ANNA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('una riga manuale con l\'ora nel futuro è rifiutata, e comunque non nasconde la timbratura vera', async (ctx) => {
    if ((await minutiDaMezzanotte()) > 24 * 60 - 10) ctx.skip() // negli ultimi minuti del giorno «+5 minuti» è domani
    expect(await errore(inserisci(MARIA, 'entrata', `now() + interval '5 minutes'`))).toContain('timbrature_personale_ora_non_futura_chk')
    // anche una riga già nel registro con l'ora avanti (scritta prima del vincolo) non conta: ricerca solo fino a `now()`
    await db.exec('ALTER TABLE public.timbrature_personale DROP CONSTRAINT timbrature_personale_ora_non_futura_chk')
    await inserisci(MARIA, 'entrata', `now() + interval '5 minutes'`)
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
    await db.exec(`ALTER TABLE public.timbrature_personale ADD CONSTRAINT timbrature_personale_ora_non_futura_chk
      CHECK (avvenuta_il <= registrata_il + interval '1 minute') NOT VALID`)
  })

  it('un annullo senza sostituzione, senza ora, prende quella dell\'originale (anche di ieri)', async () => {
    const ieri = await inserisci(MARIA, 'entrata', `${INIZIO} - interval '1 hour'`)
    const r = await righe<{ id: string, avvenuta_il: string }>(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da, motivo, annulla_id, solo_annulla)
       VALUES ($1, $2, 'entrata', 'manuale', $3, 'errore_di_timbratura', $4, true) RETURNING id, avvenuta_il`,
      [MARIA, SEDE, SEGRETERIA, ieri])
    const orig = await righe<{ avvenuta_il: string }>('SELECT avvenuta_il FROM public.timbrature_personale WHERE id = $1', [ieri])
    expect(r[0].avvenuta_il).toEqual(orig[0].avvenuta_il)
  })

  it('l\'annullo di una timbratura di oggi la toglie dalle valide', async (ctx) => {
    if ((await minutiDaMezzanotte()) < 8) ctx.skip()
    const a = await inserisci(MARIA, 'entrata', minuti(2))
    await db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da, motivo, annulla_id, solo_annulla)
       VALUES ($1, $2, 'entrata', 'manuale', $3, 'errore_di_timbratura', $4, true)`, [MARIA, SEDE, SEGRETERIA, a])
    expect((await registra(MARIA, 'entrata'))[0].gia_registrata).toBe(false)
  })

  it('la correzione ha un orario PRECEDENTE e un verso diverso: vale la riga che nessuno ha sostituito', async (ctx) => {
    if ((await minutiDaMezzanotte()) < 8) ctx.skip()
    const a = await inserisci(MARIA, 'entrata', minuti(4))
    await inserisci(MARIA, 'uscita', minuti(3), { annulla: a })
    // l'ultima valida è l'uscita (più vecchia dell'originale): un'entrata si può registrare, e non è un doppione
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('una catena di tre correzioni: vale solo l\'ultima', async (ctx) => {
    if ((await minutiDaMezzanotte()) < 8) ctx.skip()
    const a = await inserisci(MARIA, 'entrata', minuti(6))
    const b = await inserisci(MARIA, 'entrata', minuti(5), { annulla: a })
    await inserisci(MARIA, 'uscita', minuti(4), { annulla: b })
    expect(await errore(registra(MARIA, 'uscita'))).toContain('GIA_TIMBRATO')
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('una timbratura solo annullata non conta più', async (ctx) => {
    if ((await minutiDaMezzanotte()) < 8) ctx.skip()
    const a = await inserisci(MARIA, 'entrata', minuti(2))
    await inserisci(MARIA, 'entrata', minuti(3), { annulla: a, soloAnnulla: true })
    const r = await registra(MARIA, 'entrata')
    expect(r[0].gia_registrata).toBe(false)
  })

  it('il blocco consultivo viene PRIMA della lettura dell\'ultima timbratura', () => {
    const corpo = senzaCommentiSql(funzione(migrazione(SUFFISSO), 'timbratura_registra'))
    const blocco = corpo.indexOf('pg_advisory_xact_lock')
    const lettura = corpo.indexOf('FROM public.timbrature_personale t')
    expect(blocco).toBeGreaterThan(0)
    expect(lettura).toBeGreaterThan(blocco)
  })

  it('l\'ora si prende con clock_timestamp() DOPO il blocco e si usa dappertutto: non resta un now() nel corpo', () => {
    const corpo = senzaCommentiSql(funzione(migrazione(SUFFISSO), 'timbratura_registra'))
    expect(corpo).not.toMatch(/\bnow\s*\(/i)
    const blocco = corpo.indexOf('pg_advisory_xact_lock')
    const ora = corpo.search(/clock_timestamp\s*\(/i)
    expect(ora).toBeGreaterThan(blocco)
    expect(corpo.indexOf('FROM public.timbrature_personale t')).toBeGreaterThan(ora)
  })

  it('in una transazione cominciata prima, la riga di chi è arrivato al blocco prima si vede: niente doppia entrata', async () => {
    await db.transaction(async (tx) => {
      await tx.query('SELECT now()') // l'orologio della transazione si ferma qui
      await new Promise((r) => setTimeout(r, 40))
      // La «prima richiesta» ha scritto la sua entrata DOPO l'inizio di questa transazione.
      await tx.query(
        `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, avvenuta_il, registrata_il, metodo)
         VALUES ($1, $2, 'entrata', clock_timestamp(), clock_timestamp(), 'qr')`, [MARIA, SEDE])
      await new Promise((r) => setTimeout(r, 5))
      const r = await tx.query<{ gia_registrata: boolean }>('SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [MARIA, SEDE, 'entrata', 'qr'])
      expect(r.rows[0].gia_registrata).toBe(true)
      const n = await tx.query('SELECT 1 FROM public.timbrature_personale WHERE utente_id = $1', [MARIA])
      expect(n.rows).toHaveLength(1)
    })
  })

  it('l\'ora della riga è quella dopo il blocco (non l\'inizio della transazione) e registrata_il non la precede', async () => {
    await db.transaction(async (tx) => {
      const inizio = (await tx.query<{ t: string }>(`SELECT now()::text AS t`)).rows[0].t
      await new Promise((r) => setTimeout(r, 40))
      const r = await tx.query<{ id: string }>('SELECT * FROM public.timbratura_registra($1, $2, $3, $4)', [MARIA, SEDE, 'entrata', 'qr'])
      const riga = (await tx.query<{ dopo: boolean, uguali: boolean }>(
        `SELECT avvenuta_il > $2::timestamptz AS dopo, registrata_il = avvenuta_il AS uguali FROM public.timbrature_personale WHERE id = $1`,
        [r.rows[0].id, inizio])).rows[0]
      expect(riga.dopo).toBe(true)
      expect(riga.uguali).toBe(true)
    })
  })

  it('rifiuta verso e metodo non ammessi (anche «manuale»)', async () => {
    expect(await errore(registra(MARIA, 'pausa'))).toContain('TIMBRATURA_NON_VALIDA')
    expect(await errore(registra(MARIA, 'entrata', 'manuale'))).toContain('TIMBRATURA_NON_VALIDA')
  })
})

describe('il registro non si modifica', () => {
  it('una modifica di riga è rifiutata', async () => {
    const id = await inserisci(MARIA, 'entrata', 'now()')
    expect(await errore(db.query('UPDATE public.timbrature_personale SET verso = $1 WHERE id = $2', ['uscita', id])))
      .toContain('TIMBRATURA_NON_MODIFICABILE')
  })

  it('una decisione non si modifica e non si cancella se recente', async () => {
    await db.query(
      `INSERT INTO public.ritardi_decisioni (utente_id, scuola_id, giorno, esito, decisa_da)
       VALUES ($1, $2, current_date, 'comunicato', $3)`, [MARIA, SEDE, SEGRETERIA])
    expect(await errore(db.query(`UPDATE public.ritardi_decisioni SET esito = 'non_comunicato'`)))
      .toContain('TIMBRATURA_NON_MODIFICABILE')
    expect(await errore(db.query('DELETE FROM public.ritardi_decisioni'))).toContain('TIMBRATURA_NON_CANCELLABILE')
  })

  it('la cancellazione di una riga recente è rifiutata', async () => {
    await inserisci(MARIA, 'entrata', `now()`)
    expect(await errore(db.query('DELETE FROM public.timbrature_personale'))).toContain('TIMBRATURA_NON_CANCELLABILE')
  })

  it('la sede di prova si cancella anche se recente; una riga vecchia anche', async () => {
    await inserisci(MARIA, 'entrata', 'now()', { sede: SEDE_PROVA })
    await inserisci(ANNA, 'entrata', MESI_FA(13))
    await db.query('DELETE FROM public.timbrature_personale')
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(0)
  })

  it('la correzione lascia leggibile l\'originale', async () => {
    const a = await inserisci(MARIA, 'entrata', `now() - interval '10 seconds'`)
    await inserisci(MARIA, 'entrata', `now() - interval '5 seconds'`, { annulla: a })
    const r = await righe<{ id: string }>('SELECT id FROM public.timbrature_personale WHERE id = $1', [a])
    expect(r).toHaveLength(1)
  })

  it('una seconda correzione della stessa riga è rifiutata', async () => {
    const a = await inserisci(MARIA, 'entrata', `now() - interval '10 seconds'`)
    await inserisci(MARIA, 'entrata', `now() - interval '5 seconds'`, { annulla: a })
    expect(await errore(inserisci(MARIA, 'entrata', `now() - interval '4 seconds'`, { annulla: a }))).toMatch(/unique|duplicate/i)
  })

  it('una correzione di un\'altra persona è rifiutata (chiave composta)', async () => {
    const a = await inserisci(MARIA, 'entrata', `now() - interval '10 seconds'`)
    expect(await errore(inserisci(ANNA, 'entrata', `now() - interval '5 seconds'`, { annulla: a })))
      .toContain('timbrature_personale_annulla_fk')
  })

  it('una correzione di un altro giorno è rifiutata: CORREZIONE_ALTRO_GIORNO', async () => {
    const ieri = await inserisci(MARIA, 'entrata', `${INIZIO} - interval '1 hour'`)
    expect(await errore(inserisci(MARIA, 'entrata', 'now()', { annulla: ieri }))).toContain('CORREZIONE_ALTRO_GIORNO')
    const oggi = await inserisci(MARIA, 'entrata', 'now()')
    expect(await errore(inserisci(MARIA, 'entrata', `${INIZIO} - interval '2 hours'`, { annulla: oggi }))).toContain('CORREZIONE_ALTRO_GIORNO')
  })

  it('il registro non si svuota con TRUNCATE (trigger per istruzione), né le decisioni', async () => {
    await inserisci(MARIA, 'entrata', 'now()')
    expect(await errore(db.exec('TRUNCATE public.timbrature_personale'))).toContain('TIMBRATURA_NON_SVUOTABILE')
    expect(await errore(db.exec('TRUNCATE public.ritardi_decisioni'))).toContain('TIMBRATURA_NON_SVUOTABILE')
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(1)
  })

  it('una timbratura manuale senza motivo è rifiutata, e un motivo senza «manuale» pure', async () => {
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, registrata_da) VALUES ($1, $2, 'entrata', 'manuale', $3)`,
      [MARIA, SEDE, SEGRETERIA]))).toContain('timbrature_personale_manuale_chk')
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, motivo) VALUES ($1, $2, 'entrata', 'qr', 'dimenticata')`,
      [MARIA, SEDE]))).toContain('timbrature_personale_manuale_chk')
  })

  it('solo_annulla richiede annulla_id', async () => {
    expect(await errore(db.query(
      `INSERT INTO public.timbrature_personale (utente_id, scuola_id, verso, metodo, solo_annulla) VALUES ($1, $2, 'entrata', 'qr', true)`,
      [MARIA, SEDE]))).toContain('timbrature_personale_solo_annulla_chk')
  })
})

describe('orari e tolleranza', () => {
  const orario = (inizio: string, fine: string, tolleranza = 10) =>
    db.query(`INSERT INTO public.timbrature_orari_sede (scuola_id, dal, inizio, fine, tolleranza_min) VALUES ($1, current_date, $2, $3, $4)`,
      [SEDE, inizio, fine, tolleranza])

  beforeEach(async () => {
    await db.exec('DELETE FROM public.timbrature_orari_sede; DELETE FROM public.turni_personale')
  })

  it('un orario in minuti interi passa; 24:00 e i secondi no', async () => {
    await orario('08:00', '16:30')
    await db.exec('DELETE FROM public.timbrature_orari_sede')
    expect(await errore(orario('08:00', '24:00:00'))).toContain('timbrature_orari_sede_fine_minuti_chk')
    expect(await errore(orario('08:00:30', '16:00'))).toContain('timbrature_orari_sede_inizio_minuti_chk')
    expect(await errore(orario('08:00', '16:00:00.5'))).toContain('timbrature_orari_sede_fine_minuti_chk')
  })

  it('anche turni e ora concordata sono in minuti interi', async () => {
    const turno = (inizio: string, fine: string) => db.query(
      `INSERT INTO public.turni_personale (utente_id, scuola_id, giorno_settimana, inizio, fine, dal) VALUES ($1, $2, 1, $3, $4, current_date)`,
      [MARIA, SEDE, inizio, fine])
    expect(await errore(turno('09:00', '24:00:00'))).toContain('turni_personale_fine_minuti_chk')
    expect(await errore(turno('09:00:15', '17:00'))).toContain('turni_personale_inizio_minuti_chk')
    await turno('09:00', '17:00')
    const ora = (v: string) => db.query(
      `INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, ora, registrata_da) VALUES ($1, $2, 'entrata_concordata', current_date, current_date, $3, $4)`,
      [MARIA, SEDE, v, SEGRETERIA])
    expect(await errore(ora('24:00:00'))).toContain('variazioni_personale_ora_minuti_chk')
    expect(await errore(ora('09:30:10'))).toContain('variazioni_personale_ora_minuti_chk')
    await ora('09:30')
  })

  it('la tolleranza sta fra 1 e 60 minuti', async () => {
    expect(await errore(orario('08:00', '16:00', 0))).toContain('timbrature_orari_sede_tolleranza_chk')
    expect(await errore(orario('08:00', '16:00', 61))).toContain('timbrature_orari_sede_tolleranza_chk')
    await orario('08:00', '16:00', 1)
  })
})

describe('aggiunte allo schema (spenta_dal, chiusure annullate, entrata concordata unica)', () => {
  beforeEach(async () => {
    await db.exec('DELETE FROM public.timbrature_regole; DELETE FROM public.timbrature_chiusure')
  })

  it('spenta_dal è ammessa solo a sede spenta', async () => {
    const regole = (attiva: boolean, spenta: string | null) => db.query(
      'INSERT INTO public.timbrature_regole (scuola_id, attiva, attiva_dal, spenta_dal) VALUES ($1, $2, current_date - 30, $3)', [SEDE, attiva, spenta])
    expect(await errore(regole(true, '2026-12-01'))).toContain('timbrature_regole_spenta_chk')
    await regole(false, '2026-12-01')
    await db.exec('DELETE FROM public.timbrature_regole')
    await regole(true, null)
  })

  it('una chiusura si annulla con la firma: o tutti e due i campi o nessuno', async () => {
    const chiusura = (da: string | null, il: string | null) => db.query(
      'INSERT INTO public.timbrature_chiusure (scuola_id, dal, al, annullata_da, annullata_il) VALUES ($1, current_date, current_date, $2, $3)', [SEDE, da, il])
    expect(await errore(chiusura(SEGRETERIA, null))).toContain('timbrature_chiusure_annullo_chk')
    expect(await errore(chiusura(null, '2026-12-01T10:00:00Z'))).toContain('timbrature_chiusure_annullo_chk')
    await chiusura(null, null)
    await chiusura(SEGRETERIA, '2026-12-01T10:00:00Z')
    expect(await errore(chiusura(ANNA.replace('0002', '0077'), '2026-12-01T10:00:00Z'))).toContain('foreign key')
  })

  it('due entrate concordate attive per la stessa persona e lo stesso giorno non nascono; annullata o altro tipo sì', async () => {
    const variazione = (tipo: string, dal: string, annullata = false) => db.query(
      `INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, ora, registrata_da, annullata_da, annullata_il)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8)`,
      [MARIA, SEDE, tipo, dal, tipo === 'entrata_concordata' ? '09:30' : null, SEGRETERIA, annullata ? SEGRETERIA : null, annullata ? '2026-12-01T10:00:00Z' : null])
    await variazione('entrata_concordata', '2026-12-10')
    expect(await errore(variazione('entrata_concordata', '2026-12-10'))).toContain('variazioni_personale_entrata_concordata_unica')
    await variazione('entrata_concordata', '2026-12-10', true)
    await variazione('entrata_concordata', '2026-12-11')
    await variazione('assenza', '2026-12-10')
    await variazione('assenza', '2026-12-10')
  })
})

describe('chiusura ai ruoli del client', () => {
  it('anon e authenticated non hanno privilegi su nessuna delle nove tabelle, RLS attiva', async () => {
    for (const t of TABELLE) {
      for (const ruolo of ['anon', 'authenticated']) {
        for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
          const r = await righe<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', [ruolo, `public.${t}`, p])
          expect(r[0].ok, `${ruolo} ${p} su ${t}`).toBe(false)
        }
      }
      const rls = await righe<{ relrowsecurity: boolean }>('SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass', [`public.${t}`])
      expect(rls[0].relrowsecurity, `RLS su ${t}`).toBe(true)
    }
    const pol = await righe('SELECT 1 FROM pg_policies WHERE schemaname = $1', ['public'])
    expect(pol).toHaveLength(0)
  })

  it('service_role può leggere e scrivere ma non svuotare, né agganciare trigger o chiavi', async () => {
    for (const t of TABELLE) {
      for (const [p, atteso] of [['SELECT', true], ['INSERT', true], ['UPDATE', true], ['DELETE', true], ['TRUNCATE', false], ['REFERENCES', false], ['TRIGGER', false]] as const) {
        const r = await righe<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', ['service_role', `public.${t}`, p])
        expect(r[0].ok, `service_role ${p} su ${t}`).toBe(atteso)
      }
    }
  })

  it('le funzioni le esegue solo il server', async () => {
    for (const f of ['timbratura_registra(uuid, uuid, text, text)', 'assenza_accorcia(uuid, uuid, date, uuid)', 'timbrature_pulizia()']) {
      for (const ruolo of ['anon', 'authenticated']) {
        const r = await righe<{ ok: boolean }>('SELECT has_function_privilege($1, $2::regprocedure, $3) AS ok', [ruolo, `public.${f}`, 'EXECUTE'])
        expect(r[0].ok, `${ruolo} su ${f}`).toBe(false)
      }
      const s = await righe<{ ok: boolean }>('SELECT has_function_privilege($1, $2::regprocedure, $3) AS ok', ['service_role', `public.${f}`, 'EXECUTE'])
      expect(s[0].ok).toBe(true)
    }
  })
})

describe('timbrature_pulizia', () => {
  it('toglie ciò che ha 13 mesi e lascia ciò che ne ha 11', async () => {
    await inserisci(MARIA, 'entrata', MESI_FA(13))
    await inserisci(ANNA, 'entrata', MESI_FA(11))
    await db.query(
      `INSERT INTO public.ritardi_decisioni (utente_id, scuola_id, giorno, esito, decisa_da) VALUES
         ($1, $2, current_date - 400, 'comunicato', $3), ($1, $2, current_date - 330, 'comunicato', $3)`,
      [MARIA, SEDE, SEGRETERIA])
    await db.query(
      `INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, registrata_da) VALUES
         ($1, $2, 'assenza', current_date - 405, current_date - 400, $3), ($1, $2, 'assenza', current_date - 405, current_date - 330, $3)`,
      [MARIA, SEDE, SEGRETERIA])

    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia).toEqual({ timbrature: 1, decisioni: 1, variazioni: 1 })
    const resta = await righe<{ utente_id: string }>('SELECT utente_id FROM public.timbrature_personale')
    expect(resta.map((r) => r.utente_id)).toEqual([ANNA])
    expect(await righe('SELECT 1 FROM public.ritardi_decisioni')).toHaveLength(1)
    expect(await righe('SELECT 1 FROM public.variazioni_personale')).toHaveLength(1)

    const log = await righe<{ contesto: { campi: Record<string, unknown> } }>(
      `SELECT contesto FROM public.app_log WHERE fingerprint = 'cron:timbrature-pulizia'`)
    expect(log).toHaveLength(1)
    expect(log[0].contesto.campi).toMatchObject({ timbrature: 1, decisioni: 1, variazioni: 1 })
  })

  it('rispetta il legame annulla_id: una riga vecchia indicata da una recente resta', async () => {
    // Le tre righe sono dello stesso giorno solo per costruzione: il trigger del giorno si spegne per preparare il caso.
    await db.exec('ALTER TABLE public.timbrature_personale DISABLE TRIGGER timbrature_personale_correzione_stesso_giorno')
    const vecchia = await inserisci(MARIA, 'entrata', MESI_FA(13))
    const mezzana = await inserisci(MARIA, 'uscita', `${MESI_FA(13)} + interval '5 minutes'`, { annulla: vecchia })
    await inserisci(MARIA, 'entrata', MESI_FA(11), { annulla: mezzana })
    await db.exec('ALTER TABLE public.timbrature_personale ENABLE TRIGGER timbrature_personale_correzione_stesso_giorno')
    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia.timbrature).toBe(0)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(3)
  })

  it('tiene anche la riga vecchia che CORREGGE una riga tenuta', async () => {
    await db.exec('ALTER TABLE public.timbrature_personale DISABLE TRIGGER timbrature_personale_correzione_stesso_giorno')
    const tenuta = await inserisci(MARIA, 'entrata', MESI_FA(11))
    await inserisci(MARIA, 'uscita', MESI_FA(13), { annulla: tenuta })
    await db.exec('ALTER TABLE public.timbrature_personale ENABLE TRIGGER timbrature_personale_correzione_stesso_giorno')
    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia.timbrature).toBe(0)
    expect(await righe('SELECT 1 FROM public.timbrature_personale')).toHaveLength(2)
  })

  it('una catena tutta vecchia sparisce insieme', async () => {
    // All'inizio del giorno di Roma di 13 mesi fa: le due righe stanno sempre nello stesso giorno.
    const giorno13 = `(date_trunc('day', (${MESI_FA(13)}) AT TIME ZONE 'Europe/Rome') AT TIME ZONE 'Europe/Rome')`
    const a = await inserisci(MARIA, 'entrata', giorno13)
    await inserisci(MARIA, 'uscita', `${giorno13} + interval '5 minutes'`, { annulla: a })
    const esito = await righe<{ timbrature_pulizia: Record<string, number> }>('SELECT public.timbrature_pulizia()')
    expect(esito[0].timbrature_pulizia.timbrature).toBe(2)
  })
})

describe('assenza_accorcia', () => {
  const accorcia = (id: string, al: string, sede = SEDE, da = SEGRETERIA) =>
    righe<{ id: string, tipo: string, dal: string, al: string }>('SELECT * FROM public.assenza_accorcia($1, $2, $3, $4)', [sede, id, al, da])
  const assenza = async (extra: { sede?: string, tipo?: string, annullata?: boolean } = {}) => {
    const tipo = extra.tipo ?? 'assenza'
    const r = await righe<{ id: string }>(
      `INSERT INTO public.variazioni_personale (utente_id, scuola_id, tipo, dal, al, ora, registrata_da, annullata_da, annullata_il)
       VALUES ($1, $2, $3, '2026-11-09', '2026-11-13', $4, $5, $6, $7) RETURNING id`,
      [MARIA, extra.sede ?? SEDE, tipo, tipo === 'assenza' ? null : '09:00', SEGRETERIA, extra.annullata ? SEGRETERIA : null, extra.annullata ? new Date().toISOString() : null])
    return r[0].id
  }
  const tutte = () => righe<{ id: string, dal: string, al: string, annullata_il: string | null, annullata_da: string | null, registrata_da: string }>(
    `SELECT id, dal::text AS dal, al::text AS al, annullata_il, annullata_da, registrata_da FROM public.variazioni_personale ORDER BY registrata_il, al`)

  it('annulla la vecchia (firmata) e ne scrive una nuova con lo stesso dal e il nuovo al, nella stessa chiamata', async () => {
    const id = await assenza()
    const r = await accorcia(id, '2026-11-10')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ tipo: 'assenza' })
    const righeTutte = await tutte()
    expect(righeTutte).toHaveLength(2)
    const vecchia = righeTutte.find((x) => x.id === id)!
    expect(vecchia.annullata_il).not.toBeNull()
    expect(vecchia.annullata_da).toBe(SEGRETERIA)
    expect(vecchia.al).toBe('2026-11-13') // la riga vecchia resta leggibile
    const nuova = righeTutte.find((x) => x.id === r[0].id)!
    expect(nuova).toMatchObject({ dal: '2026-11-09', al: '2026-11-10', annullata_il: null, registrata_da: SEGRETERIA })
  })

  it('una seconda chiamata sulla stessa riga trova la vecchia già annullata: VARIAZIONE_GIA_ANNULLATA, nessuna riga in più', async () => {
    const id = await assenza()
    await accorcia(id, '2026-11-10')
    expect(await errore(accorcia(id, '2026-11-10'))).toContain('VARIAZIONE_GIA_ANNULLATA')
    expect(await errore(accorcia(id, '2026-11-09'))).toContain('VARIAZIONE_GIA_ANNULLATA')
    expect(await tutte()).toHaveLength(2)
  })

  it('una riga annullata in partenza, di un\'altra sede, o che non è un\'assenza: niente cambia', async () => {
    const annullata = await assenza({ annullata: true })
    const altra = await assenza({ sede: SEDE_PROVA })
    const concordata = await assenza({ tipo: 'entrata_concordata' })
    expect(await errore(accorcia(annullata, '2026-11-10'))).toContain('VARIAZIONE_GIA_ANNULLATA')
    expect(await errore(accorcia(altra, '2026-11-10'))).toContain('VARIAZIONE_NON_TROVATA') // la sede dichiarata è un\'altra
    expect(await errore(accorcia(concordata, '2026-11-10'))).toContain('VARIAZIONE_NON_TROVATA')
    expect(await errore(accorcia('99999999-9999-4999-8999-999999999999', '2026-11-10'))).toContain('VARIAZIONE_NON_TROVATA')
    expect(await tutte()).toHaveLength(3)
  })

  it('rifiuta un al prima del dal (INTERVALLO_NON_VALIDO) e un al che non accorcia (DATA_NON_MODIFICABILE)', async () => {
    const id = await assenza()
    expect(await errore(accorcia(id, '2026-11-08'))).toContain('INTERVALLO_NON_VALIDO')
    expect(await errore(accorcia(id, '2026-11-13'))).toContain('DATA_NON_MODIFICABILE')
    expect(await errore(accorcia(id, '2026-11-20'))).toContain('DATA_NON_MODIFICABILE')
    expect(await tutte()).toHaveLength(1)
    expect((await tutte())[0].annullata_il).toBeNull()
    // Il giorno stesso del dal è ammesso: l'assenza dura un giorno.
    expect((await accorcia(id, '2026-11-09'))[0]).toMatchObject({ tipo: 'assenza' })
  })

  it('parametri mancanti: errore, niente scritto', async () => {
    const id = await assenza()
    expect(await errore(righe('SELECT * FROM public.assenza_accorcia($1, $2, NULL, $3)', [SEDE, id, SEGRETERIA]))).toContain('ASSENZA_NON_VALIDA')
    expect(await tutte()).toHaveLength(1)
  })

  it('un errore nell\'inserimento della nuova lascia intatta la vecchia (tutto o niente)', async () => {
    const id = await assenza()
    await db.exec(`
      CREATE FUNCTION public.prova_rifiuta_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PROVA_INSERT_RIFIUTATO'; END $$;
      CREATE TRIGGER prova_rifiuta_insert BEFORE INSERT ON public.variazioni_personale FOR EACH ROW EXECUTE FUNCTION public.prova_rifiuta_insert();
    `)
    try {
      expect(await errore(accorcia(id, '2026-11-10'))).toContain('PROVA_INSERT_RIFIUTATO')
    } finally {
      await db.exec('DROP TRIGGER prova_rifiuta_insert ON public.variazioni_personale; DROP FUNCTION public.prova_rifiuta_insert()')
    }
    const t = await tutte()
    expect(t).toHaveLength(1)
    expect(t[0].annullata_il).toBeNull()
    expect(t[0].annullata_da).toBeNull()
  })

  it('legge la vecchia con FOR UPDATE, prima di annullarla (due chiusure insieme si mettono in fila)', () => {
    const corpo = senzaCommentiSql(funzione(migrazione(SUFFISSO), 'assenza_accorcia'))
    const blocco = corpo.search(/FOR UPDATE/i)
    expect(blocco).toBeGreaterThan(0)
    expect(corpo.search(/UPDATE public\.variazioni_personale/i)).toBeGreaterThan(blocco)
    expect(corpo).not.toMatch(/ON CONFLICT/i)
  })
})
