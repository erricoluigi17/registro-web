// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { funzione, migrazione, normalizzato, permessi, sezione } from './sql-da-migrazioni'

/**
 * GALLERIA · PUBBLICAZIONE PROGRAMMATA · Task 2 (database) · chi viene AVVISATO.
 *
 * Banco di `storici-galleria-notifiche-sql.test.ts`: le tabelle minime, le funzioni di oggi (la coda degli avvisi e il
 * trigger di ritiro, con la `notifiche_galleria_accoda` dell'ultima definizione), poi la SEZIONE 7 della migrazione.
 * `notifiche_galleria_ritira` è sostituita da una spia che registra le chiamate: qui interessa SE e CON QUALE GIORNO
 * il trigger la chiama, non che cosa fa. Solo uuid inventati.
 */

const SUFFISSO = '_galleria_programmata_schema.sql'
const FILE_STORICI = '20261015183000_storici_stampe_rettifiche.sql'

const sede = 'a0000000-0000-4000-8000-000000000001'
const autore = 'b0000000-0000-4000-8000-000000000001'
const genitore = 'c0000000-0000-4000-8000-000000000001'
const media = 'd0000000-0000-4000-8000-000000000001'
const giorno = '2000-01-14'
const politica = { giornoCompetenza: giorno, giornoOperazioneRoma: giorno, sopprimiGenitori: false }

let db: PGlite
let testo: string

async function accoda(id = media) {
  return (await db.query<{ n: number }>('select notifiche_galleria_accoda($1,$2,$3,$4,$5,30) as n', [sede, autore, id, [genitore], politica])).rows[0].n
}

async function nNotifiche() {
  return Number((await db.query<{ n: string }>('select count(*) as n from notifiche')).rows[0].n)
}

async function ritiri() {
  return (await db.query<{ media_id: string; giorno: string }>(
    `select media_id, giorno::text as giorno from ritiri_registrati order by n`)).rows
}

/** Un media di prova: `created_at`, `pubblicata_il` e `programmata_per` sono frammenti SQL (costanti di test). */
async function inserisci(c: { creata: string; pubblicata?: string; programmata?: string }) {
  await db.query(
    `insert into galleria_media_v2(id,scuola_id,uploaded_by,created_at,pubblicata_il,programmata_per)
     values($1,$2,$3,${c.creata},${c.pubblicata ?? 'null'},${c.programmata ?? 'null'})`,
    [media, sede, autore])
}

beforeAll(async () => {
  testo = migrazione(SUFFISSO)
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table galleria_media_v2(id uuid primary key,scuola_id uuid,uploaded_by uuid,eliminato_il timestamptz,
      politica_operazione jsonb,giorno_competenza date,created_at timestamptz default '2000-01-14T12:00:00Z');
    create table video_intents(id uuid primary key default gen_random_uuid());
    create table notifiche(id uuid primary key default gen_random_uuid(),utente_id uuid,tipo text,titolo text,corpo text,link text,
      entita_tipo text,entita_id uuid,creato_il timestamptz default now(),letta_il timestamptz,push_inviata_il timestamptz,
      invio_programmato_il timestamptz,giorno_competenza date,politica_operazione jsonb,push_presa_scade_il timestamptz);
    create table app_log(id uuid primary key default gen_random_uuid(),creato_il timestamptz not null default now(),
      giorno date not null default (now() at time zone 'UTC')::date,livello text,evento text,sorgente text,messaggio text,
      fingerprint text,occorrenze int not null default 1,visto_l_ultima timestamptz not null default now(),contesto jsonb);
    create unique index app_log_impronta_giorno_key on app_log(fingerprint,giorno);
  `)
  // Le funzioni di OGGI: la coda e il trigger di ritiro (blocco di 20261015183000) e l'ultima `notifiche_galleria_accoda`.
  const storici = migrazione(FILE_STORICI)
  const inizio = storici.indexOf('-- BEGIN notifiche galleria con provenienza')
  const fine = storici.indexOf('-- END notifiche galleria con provenienza')
  expect(inizio).toBeGreaterThanOrEqual(0)
  expect(fine).toBeGreaterThan(inizio)
  await db.exec(storici.slice(inizio, fine))
  await db.exec(`${funzione(migrazione('_battiti_app_log_che_contano.sql'), 'notifiche_galleria_accoda')}`)
  // La spia: registra ogni chiamata al ritiro, con il giorno che il trigger ha calcolato.
  await db.exec(`
    create table ritiri_registrati(n serial primary key, media_id uuid, giorno date);
    create or replace function public.notifiche_galleria_ritira(p_scuola_id uuid,p_uploaded_by uuid,p_media_id uuid,p_giorno date)
    returns integer language plpgsql as $$
    begin insert into ritiri_registrati(media_id,giorno) values(p_media_id,p_giorno); return 0; end $$;
  `)
  // Le colonne nuove (SEZIONE 1): le funzioni di oggi le ignorano, e il trigger vecchio non le guarda.
  await db.exec(sezione(testo, 1))
}, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('truncate notifiche,galleria_media_v2,app_log,ritiri_registrati')
})

describe('con le funzioni di OGGI (controllo negativo: senza la SEZIONE 7 il guaio c\'è)', () => {
  it('5 · un media ancora programmato fa accodare l\'avviso (e questo è ciò che la SEZIONE 7 deve impedire)', async () => {
    await inserisci({ creata: 'now()', programmata: "now() + interval '1 day'" })
    expect(await accoda()).toBe(1)
    expect(await nNotifiche()).toBe(1)
  })

  it('6 · il cestino di un media uscito oggi, ma caricato tre giorni fa, chiama il ritiro con il giorno del caricamento', async () => {
    await inserisci({ creata: "now() - interval '3 days'", pubblicata: 'now()' })
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect((await ritiri()).length).toBe(1)
  })
})

describe('con le funzioni della SEZIONE 7', () => {
  beforeAll(async () => {
    await db.exec(sezione(testo, 7))
  }, 30_000)

  it('5 · un media con programmata_per non accoda niente e restituisce 0; dopo il rilascio accoda come oggi', async () => {
    await inserisci({ creata: 'now()', programmata: "now() + interval '1 day'" })
    expect(await accoda()).toBe(0)
    expect(await nNotifiche()).toBe(0)
    // Nemmeno una riga di log di «accodato» per un contenuto che non è uscito.
    expect(Number((await db.query<{ n: string }>('select count(*) as n from app_log')).rows[0].n)).toBe(0)

    // Il giro lo fa uscire: programmata_per NULL e pubblicata_il valorizzata.
    await db.exec('update galleria_media_v2 set programmata_per = null, pubblicata_il = now()')
    expect(await accoda()).toBe(1)
    expect(await nNotifiche()).toBe(1)
  })

  it('5b · anche un media programmato ma già scaduto e ancora fermo non accoda (finché non esce)', async () => {
    await inserisci({ creata: 'now()', programmata: "now() - interval '1 hour'" })
    await db.exec(`update galleria_media_v2 set trattenuta_il = now(), trattenuta_motivo = 'liberatoria'`)
    expect(await accoda()).toBe(0)
    expect(await nNotifiche()).toBe(0)
  })

  it('un media mai programmato accoda come sempre; uno nel cestino no', async () => {
    await inserisci({ creata: 'now()' })
    expect(await accoda()).toBe(1)
    await db.exec('truncate notifiche')
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect(await accoda()).toBe(0)
  })

  it('6 · cestino di un media uscito OGGI (caricato tre giorni fa): non chiama il ritiro, per lui il giorno è oggi', async () => {
    await inserisci({ creata: "now() - interval '3 days'", pubblicata: 'now()' })
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect(await ritiri()).toEqual([])
  })

  it('6 · cestino di un media uscito in un giorno passato: chiama il ritiro con il giorno dell\'uscita, non del caricamento', async () => {
    await inserisci({ creata: "now() - interval '5 days'", pubblicata: "now() - interval '2 days'" })
    const atteso = (await db.query<{ g: string }>(
      `select ((now() - interval '2 days') at time zone 'Europe/Rome')::date::text as g`)).rows[0].g
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect(await ritiri()).toEqual([{ media_id: media, giorno: atteso }])
  })

  it('6 · un media mai programmato (pubblicata_il NULL) resta com\'è: il giorno è quello del caricamento', async () => {
    await inserisci({ creata: "now() - interval '3 days'" })
    const atteso = (await db.query<{ g: string }>(
      `select ((now() - interval '3 days') at time zone 'Europe/Rome')::date::text as g`)).rows[0].g
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect(await ritiri()).toEqual([{ media_id: media, giorno: atteso }])
  })

  it('6 · la competenza dichiarata (giorno_competenza) vince ancora su tutto', async () => {
    await inserisci({ creata: "now() - interval '5 days'", pubblicata: "now() - interval '2 days'" })
    await db.exec(`update galleria_media_v2 set giorno_competenza = '2000-01-14'`)
    await db.exec('update galleria_media_v2 set eliminato_il = now()')
    expect(await ritiri()).toEqual([{ media_id: media, giorno: '2000-01-14' }])
  })

  it('permessi: nessuno tranne service_role può eseguire le due funzioni', async () => {
    const firme = [
      'public.notifiche_galleria_accoda(uuid,uuid,uuid,uuid[],jsonb,integer)',
      'public.storici_galleria_ritira_alla_modifica()',
    ]
    for (const firma of firme) {
      const r = await db.query<{ anon: boolean; auth: boolean; servizio: boolean }>(
        `select has_function_privilege('anon', $1::regprocedure, 'EXECUTE') as anon,
                has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') as auth,
                has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') as servizio`, [firma])
      expect(r.rows[0], firma).toEqual({ anon: false, auth: false, servizio: true })
    }
  })
})

describe('le due funzioni sono copie fedeli di quelle di oggi, tranne le righe cambiate apposta', () => {
  it('notifiche_galleria_accoda: una riga in più (programmata_per), il resto uguale', () => {
    const vecchia = funzione(migrazione('_battiti_app_log_che_contano.sql'), 'notifiche_galleria_accoda')
    const nuova = funzione(sezione(testo, 7), 'notifiche_galleria_accoda')
    const righe = normalizzato(nuova).split('\n')
    const aggiunte = righe.filter((r) => r.includes('programmata_per'))
    expect(aggiunte).toHaveLength(1)
    expect(aggiunte[0]).toMatch(/^\s*if origine->>'programmata_per' is not null then return 0; end if;$/)
    expect(righe.filter((r) => !r.includes('programmata_per')).join('\n')).toBe(normalizzato(vecchia))
    // La riga nuova sta subito dopo quella del cestino, prima del ciclo sui destinatari.
    expect(nuova).toMatch(/eliminato_il' is not null[^\n]*return 0; end if;\s*(?:--[^\n]*\s*)*if origine->>'programmata_per' is not null then return 0; end if;\s*(?:--[^\n]*\s*)*for utente in/)
  })

  it('notifiche_galleria_accoda: stessi permessi', () => {
    const vecchi = permessi(migrazione('_battiti_app_log_che_contano.sql'), 'notifiche_galleria_accoda')
    expect(vecchi).toContain('service_role')
    expect(permessi(sezione(testo, 7), 'notifiche_galleria_accoda')).toBe(vecchi)
  })

  it('storici_galleria_ritira_alla_modifica: solo l\'ultimo termine del coalesce cambia', () => {
    const vecchia = funzione(migrazione(FILE_STORICI), 'storici_galleria_ritira_alla_modifica')
    const nuova = funzione(sezione(testo, 7), 'storici_galleria_ritira_alla_modifica')
    expect(vecchia.split("(old.created_at at time zone 'Europe/Rome')::date")).toHaveLength(2)
    expect(nuova).not.toContain("(old.created_at at time zone 'Europe/Rome')::date")
    const tornata = normalizzato(nuova).replace(
      "(coalesce(old.pubblicata_il, old.created_at) at time zone 'Europe/Rome')::date",
      "(old.created_at at time zone 'Europe/Rome')::date")
    expect(tornata).toBe(normalizzato(vecchia))
  })

  it('storici_galleria_ritira_alla_modifica: stessi permessi, e il trigger non si ricrea', () => {
    const vecchi = permessi(migrazione(FILE_STORICI), 'storici_galleria_ritira_alla_modifica')
    expect(vecchi).toContain('service_role')
    expect(permessi(sezione(testo, 7), 'storici_galleria_ritira_alla_modifica')).toBe(vecchi)
    expect(sezione(testo, 7).toLowerCase()).not.toContain('create trigger storici_galleria_ritira_alla_modifica')
  })
})
