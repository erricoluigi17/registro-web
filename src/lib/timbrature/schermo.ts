import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logEvento } from '@/lib/logging/logger'
import { isScuolaE2E } from '@/lib/scuole/reali'
import { PREFISSO_QR } from './costanti'
import {
  codiceSchermo,
  codiceValido,
  finestraDi,
  type Canale,
} from './codice'
import { codiceErrore, fallimento, leggiRegole, type Esito, type RegoleSede } from './dati'

/**
 * Lo schermo all'ingresso: abbinamento, riconoscimento e valori correnti dei codici.
 * La credenziale (32 byte casuali) sta solo nel cookie del PC della segreteria; nel database c'è la sola impronta
 * SHA-256, e un segreto HMAC diverso da cui nascono QR e cifre. Modello: `src/lib/crm/ai/token.ts`.
 */

export const COOKIE_SCHERMO = 'kv_schermo'
export const DURATA_COOKIE_SCHERMO_S = 365 * 24 * 3600
/** 32 byte in base64url = 43 caratteri: qualunque altra forma non è una credenziale, senza toccare il database. */
export const FORMA_CREDENZIALE = /^[A-Za-z0-9_-]{43}$/
/** `visto_il` si aggiorna al massimo una volta al minuto: la pagina chiede i codici ogni 10 secondi. */
const INTERVALLO_VISTO_MS = 60_000

export function improntaCredenziale(credenziale: string): string {
  return createHash('sha256').update(credenziale).digest('hex')
}

export function generaCredenzialeSchermo(): { credenziale: string; impronta: string; segreto: string } {
  const credenziale = randomBytes(32).toString('base64url')
  return { credenziale, impronta: improntaCredenziale(credenziale), segreto: randomBytes(32).toString('base64url') }
}

/** Abbina (o ri-abbina) lo schermo della sede: il nuovo abbinamento sostituisce il precedente, che smette di valere. */
export async function abbinaSchermo(
  db: SupabaseClient,
  p: { scuolaId: string; abbinatoDa: string; adesso: Date },
): Promise<Esito<{ credenziale: string }>> {
  const nuova = generaCredenzialeSchermo()
  const riga = {
    impronta: nuova.impronta,
    segreto: nuova.segreto,
    abbinato_da: p.abbinatoDa,
    abbinato_il: p.adesso.toISOString(),
    visto_il: null,
  }
  // Prima si sostituisce la riga della sede (il vecchio abbinamento smette di valere), altrimenti la si crea.
  // Niente `upsert`: due schede aperte che abbinano insieme non devono rompersi sulla chiave primaria.
  for (let tentativo = 0; tentativo < 2; tentativo++) {
    const upd = await db.from('timbrature_schermi').update(riga).eq('scuola_id', p.scuolaId).select('scuola_id')
    if (upd.error) return fallimento(upd.error)
    if ((upd.data ?? []).length > 0) return { ok: true, data: { credenziale: nuova.credenziale } }
    const ins = await db.from('timbrature_schermi').insert({ scuola_id: p.scuolaId, ...riga })
    if (!ins.error) return { ok: true, data: { credenziale: nuova.credenziale } }
    if (codiceErrore(ins.error) !== '23505') return fallimento(ins.error)
    // Un'altra richiesta ha creato la riga un attimo prima: si riprova con l'aggiornamento.
  }
  return fallimento({ code: '23505', message: 'abbinamento concorrente' })
}

export async function scollegaSchermo(db: SupabaseClient, scuolaId: string): Promise<Esito<{ eraAbbinato: boolean }>> {
  const { data, error } = await db.from('timbrature_schermi').delete().eq('scuola_id', scuolaId).select('scuola_id')
  if (error) return fallimento(error)
  return { ok: true, data: { eraAbbinato: (data ?? []).length > 0 } }
}

export interface SchermoRiconosciuto {
  scuolaId: string
  segreto: string
  vistoIl: string | null
}

/** Cerca lo schermo dalla credenziale del cookie. Forma sbagliata o impronta sconosciuta = `null`. */
export async function schermoDaCredenziale(
  db: SupabaseClient,
  credenziale: string | undefined | null,
): Promise<Esito<SchermoRiconosciuto | null>> {
  if (!credenziale || !FORMA_CREDENZIALE.test(credenziale)) return { ok: true, data: null }
  const { data, error } = await db
    .from('timbrature_schermi')
    .select('scuola_id, segreto, visto_il')
    .eq('impronta', improntaCredenziale(credenziale))
    .maybeSingle()
  if (error) return fallimento(error)
  if (!data) return { ok: true, data: null }
  const r = data as { scuola_id: string; segreto: string; visto_il: string | null }
  return { ok: true, data: { scuolaId: r.scuola_id, segreto: r.segreto, vistoIl: r.visto_il } }
}

/** Aggiorna `visto_il` solo se è passato più di un minuto. Un errore si logga e non rompe la risposta. */
export async function segnaVisto(db: SupabaseClient, schermo: SchermoRiconosciuto, adesso: Date): Promise<boolean> {
  if (schermo.vistoIl && adesso.getTime() - Date.parse(schermo.vistoIl) < INTERVALLO_VISTO_MS) return false
  const { error } = await db
    .from('timbrature_schermi')
    .update({ visto_il: adesso.toISOString() })
    .eq('scuola_id', schermo.scuolaId)
  if (error) {
    logEvento('timbrature', 'warn', {
      operazione: 'schermo/codice:GET',
      esito: 'visto-non-aggiornato',
      error_code: codiceErrore(error),
      scuola_id: schermo.scuolaId,
    })
    return false
  }
  return true
}

export interface ValoriSchermo {
  /** Già completo del prefisso: è la stringa che il QR deve contenere. */
  qr: string
  cifre: string
  qrScadeTraMs: number
  cifreScadeTraMs: number
}

/** Solo i valori della finestra attuale: mai un valore futuro, mai il segreto. */
export function valoriSchermo(segreto: string, regole: Pick<RegoleSede, 'qrSecondi' | 'cifreSecondi'>, adesso: Date): ValoriSchermo {
  const fq = finestraDi(regole.qrSecondi, adesso)
  const fc = finestraDi(regole.cifreSecondi, adesso)
  const t = adesso.getTime()
  return {
    qr: PREFISSO_QR + codiceSchermo(segreto, 'qr', fq),
    cifre: codiceSchermo(segreto, 'cifre', fc),
    qrScadeTraMs: (fq + 1) * regole.qrSecondi * 1000 - t,
    cifreScadeTraMs: (fc + 1) * regole.cifreSecondi * 1000 - t,
  }
}

const eDiProva = (scuolaId: string): boolean => isScuolaE2E({ id: scuolaId, nome: '' })

/**
 * Di quale sede è questo codice? Prima la sede madre dell'insegnante, poi le altre sedi accese (si può timbrare
 * ovunque, ma solo fra sedi vere o solo fra sedi di prova). `codice` arriva SENZA il prefisso del QR. Nessun codice riconosciuto = `data: null`.
 */
export async function verificaCodice(
  db: SupabaseClient,
  p: { canale: Canale; codice: string; sedeMadre: string; adesso: Date },
): Promise<Esito<{ scuolaId: string } | null>> {
  const regole = await leggiRegole(db)
  if (!regole.ok) return regole
  // Conta solo una sede ACCESA (la madre compresa) e dello stesso «mondo» della madre: la sede di prova della CI
  // non timbra per un insegnante vero, e una sede vera non timbra per uno di prova.
  const madreDiProva = eDiProva(p.sedeMadre)
  const candidate = regole.data
    .filter((r) => r.attiva && eDiProva(r.scuolaId) === madreDiProva)
    .sort((a, b) => Number(b.scuolaId === p.sedeMadre) - Number(a.scuolaId === p.sedeMadre))
  if (candidate.length === 0) return { ok: true, data: null }

  const { data, error } = await db
    .from('timbrature_schermi')
    .select('scuola_id, segreto')
    .in('scuola_id', candidate.map((r) => r.scuolaId))
  if (error) return fallimento(error)
  const segreti = new Map(((data ?? []) as Array<{ scuola_id: string; segreto: string }>).map((r) => [r.scuola_id, r.segreto]))

  for (const r of candidate) {
    const segreto = segreti.get(r.scuolaId)
    if (!segreto) continue
    const secondi = p.canale === 'qr' ? r.qrSecondi : r.cifreSecondi
    if (codiceValido(segreto, p.canale, p.codice, secondi, p.adesso)) return { ok: true, data: { scuolaId: r.scuolaId } }
  }
  return { ok: true, data: null }
}
