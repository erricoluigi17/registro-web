import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { dataCivile } from '@/i18n/config'
import { RUOLI_DIREZIONE } from '@/lib/auth/predicati-ruolo'
import { withRoute } from '@/lib/logging/with-route'
import { parseBody, parseQuery } from '@/lib/validation/http'
import { direzioneDellaSede, leggiTutte } from '@/lib/timbrature/lettura-admin'
import {
  contestoSede,
  dataOraNonAmmessa,
  gate,
  guasto,
  guastoDb,
  logRiga,
  personaNonDellaSede,
  responsabileNonNominato,
  soloResponsabile,
  rispostaOk,
} from '@/lib/timbrature/route-sede'
import { dataZ, oraZ, sedeZ, sommaGiorni, uuidZ } from '@/lib/timbrature/schemi'

/**
 * `GET/PUT /api/admin/timbrature/regole` — le regole della sede. Mai il segreto dello schermo: sta in un'altra tabella
 * che qui non si legge. `PUT` solo direzione. Orario e tolleranza si cambiano da oggi in poi (una riga per data di
 * inizio, così i giorni vecchi non si ricalcolano). Accendere scrive `attiva_dal` = oggi e, se manca, la prima riga di
 * orario; senza responsabile non si accende (l'avviso del mattino non avrebbe destinatario). `responsabile_id` lo cambia
 * solo il responsabile in carica, o la direzione se è vuoto, e deve essere una persona della direzione.
 */
const queryGet = z.object({ scuola_id: sedeZ })
const orarioSchema = z
  .object({
    dal: dataZ,
    inizio: oraZ,
    fine: oraZ,
    giorni: z.array(z.number().int().min(1).max(6)).min(1).max(6),
    tolleranza_min: z.number().int().min(1).max(60),
  })
  .refine((o) => o.fine > o.inizio, { message: 'La fine segue l’inizio', path: ['fine'] })
const putSchema = z.object({
  scuola_id: sedeZ,
  attiva: z.boolean().optional(),
  prova_fino_al: dataZ.nullable().optional(),
  qr_secondi: z.number().int().min(5).max(60).optional(),
  cifre_secondi: z.number().int().min(5).max(60).optional(),
  responsabile_id: uuidZ.nullable().optional(),
  orario: orarioSchema.optional(),
})

const OP_GET = 'admin/timbrature/regole:GET'
const OP_PUT = 'admin/timbrature/regole:PUT'

const hhmm = (v: unknown): string => String(v).slice(0, 5)
const conSecondi = (ora: string) => `${ora}:00`

export const GET = withRoute('admin/timbrature/regole:GET', async (request: NextRequest) => {
  const g = await gate(request)
  if ('response' in g) return g.response
  const q = parseQuery(request, queryGet)
  if ('response' in q) return q.response
  const c = await contestoSede(request, g.user, q.data.scuola_id, OP_GET)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, user } = c.ctx

  const orari = await leggiTutte(() =>
    db.from('timbrature_orari_sede').select('id, dal, inizio, fine, giorni, tolleranza_min').eq('scuola_id', scuolaId),
  )
  if (!orari.ok) return guasto(OP_GET, orari)
  const direzione = await direzioneDellaSede(db, scuolaId)
  if (!direzione.ok) return guasto(OP_GET, direzione)
  const responsabile = direzione.data.find((p) => p.id === regole.responsabileId) ?? null

  return rispostaOk({
    regole: {
      scuolaId,
      attiva: regole.attiva,
      attivaDal: regole.attivaDal,
      provaFinoAl: regole.provaFinoAl,
      qrSecondi: regole.qrSecondi,
      cifreSecondi: regole.cifreSecondi,
      responsabileId: regole.responsabileId,
    },
    orari: orari.data
      .map((r) => ({
        id: String(r.id),
        dal: String(r.dal),
        inizio: hhmm(r.inizio),
        fine: hhmm(r.fine),
        giorni: ((r.giorni as unknown[]) ?? []).map(Number),
        tolleranzaMin: Number(r.tolleranza_min),
      }))
      .sort((a, b) => (a.dal < b.dal ? 1 : a.dal > b.dal ? -1 : 0)),
    responsabile,
    direzione: direzione.data,
    sonoResponsabile: regole.responsabileId === user.id,
    puoModificare: (RUOLI_DIREZIONE as readonly string[]).includes(String(g.user.role)),
  })
})

export const PUT = withRoute('admin/timbrature/regole:PUT', async (request: NextRequest) => {
  const g = await gate(request, { soloDirezione: true })
  if ('response' in g) return g.response
  const b = await parseBody(request, putSchema)
  if ('response' in b) return b.response
  const c = await contestoSede(request, g.user, b.data.scuola_id, OP_PUT)
  if ('response' in c) return c.response
  const { db, scuolaId, regole, adesso, user } = c.ctx
  const v = b.data
  const oggi = dataCivile(adesso)

  // ── responsabile: lo cambia solo chi lo è, o la direzione se è vuoto ──
  if (v.responsabile_id !== undefined && v.responsabile_id !== regole.responsabileId) {
    if (regole.responsabileId !== null && regole.responsabileId !== user.id) {
      logRiga(OP_PUT, 'rifiutato-non-responsabile', scuolaId)
      return soloResponsabile()
    }
    if (v.responsabile_id !== null) {
      const direzione = await direzioneDellaSede(db, scuolaId)
      if (!direzione.ok) return guasto(OP_PUT, direzione)
      if (!direzione.data.some((p) => p.id === v.responsabile_id)) {
        logRiga(OP_PUT, 'rifiutato-responsabile-non-direzione', scuolaId)
        return personaNonDellaSede()
      }
    }
  }
  const responsabileFinale = v.responsabile_id !== undefined ? v.responsabile_id : regole.responsabileId
  const accensione = v.attiva === true && !regole.attiva
  if ((v.attiva === true || v.responsabile_id === null) && (v.attiva ?? regole.attiva) && responsabileFinale === null) {
    logRiga(OP_PUT, 'rifiutato-senza-responsabile', scuolaId)
    return responsabileNonNominato(409)
  }

  // ── date: il passato non si riscrive ──
  if (v.orario && v.orario.dal < oggi) return dataOraNonAmmessa()
  if (
    v.prova_fino_al !== undefined &&
    v.prova_fino_al !== null &&
    v.prova_fino_al < sommaGiorni(oggi, -1) &&
    v.prova_fino_al !== regole.provaFinoAl
  ) {
    return dataOraNonAmmessa()
  }

  // ── orari ──
  const esistenti = await db.from('timbrature_orari_sede').select('id, dal').eq('scuola_id', scuolaId)
  if (esistenti.error) return guastoDb(OP_PUT, esistenti.error)
  const orari = (esistenti.data ?? []) as Array<{ id: string; dal: string }>
  const daScrivere: NonNullable<typeof v.orario>[] = []
  if (accensione && orari.length === 0 && v.orario?.dal !== oggi) {
    daScrivere.push({ dal: oggi, inizio: '08:00', fine: '16:00', giorni: [1, 2, 3, 4, 5], tolleranza_min: 10 })
  }
  if (v.orario) daScrivere.push(v.orario)
  for (const o of daScrivere) {
    const campi = {
      inizio: conSecondi(o.inizio),
      fine: conSecondi(o.fine),
      giorni: o.giorni,
      tolleranza_min: o.tolleranza_min,
    }
    const presente = orari.find((r) => r.dal === o.dal)
    const r = presente
      ? await db.from('timbrature_orari_sede').update(campi).eq('id', presente.id).eq('scuola_id', scuolaId)
      : await db.from('timbrature_orari_sede').insert({ ...campi, scuola_id: scuolaId, dal: o.dal, creato_da: user.id })
    if (r.error) return guastoDb(OP_PUT, r.error)
  }

  // ── regole ──
  const campi: Record<string, unknown> = { aggiornata_da: user.id, aggiornata_il: adesso.toISOString() }
  if (v.attiva !== undefined) campi.attiva = v.attiva
  if (accensione) campi.attiva_dal = oggi
  if (v.prova_fino_al !== undefined) campi.prova_fino_al = v.prova_fino_al
  if (v.qr_secondi !== undefined) campi.qr_secondi = v.qr_secondi
  if (v.cifre_secondi !== undefined) campi.cifre_secondi = v.cifre_secondi
  if (v.responsabile_id !== undefined) campi.responsabile_id = v.responsabile_id
  const riga = await db.from('timbrature_regole').select('scuola_id').eq('scuola_id', scuolaId)
  if (riga.error) return guastoDb(OP_PUT, riga.error)
  const scrittura =
    ((riga.data ?? []) as unknown[]).length > 0
      ? await db.from('timbrature_regole').update(campi).eq('scuola_id', scuolaId)
      : await db.from('timbrature_regole').insert({ ...campi, scuola_id: scuolaId })
  if (scrittura.error) return guastoDb(OP_PUT, scrittura.error)

  logRiga(OP_PUT, accensione ? 'sede-accesa' : v.attiva === false ? 'sede-spenta' : 'regole-aggiornate', scuolaId, 1)
  return rispostaOk({ success: true })
})
