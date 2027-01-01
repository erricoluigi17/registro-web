/**
 * UN'ATTESA DI DATI HA UN DISEGNO SOLO: `Scheletro`, con la fascia gialla.
 *
 * `animate-pulse` (il riquadro grigio che lampeggia) resta solo dove il lampeggio NON è un'attesa:
 * un «dal vivo», una scadenza, un allarme. I cinque file stanno qui sotto col loro motivo; se uno
 * smette di usarlo va tolto dall'elenco, altrimenti l'eccezione resta aperta per il prossimo.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const RADICE = process.cwd()

const AMMESSI: Record<string, string> = {
  'src/components/ui/cockpit.tsx': 'pallino «dal vivo»',
  'src/app/(dashboard)/teacher/tasks/page.tsx': 'numero dei compiti urgenti',
  'src/components/features/teacher/tasks/TaskCard.tsx': 'scadenze e urgenze di un compito',
  'src/components/features/admin/mensa/MensaReport.tsx': 'allarme allergie',
  'src/components/features/teacher/attendance/MonthlyAttendanceTable.tsx': 'pallino «dal vivo»',
}

function sorgenti(dir: string): string[] {
  return readdirSync(dir).flatMap((voce) => {
    const percorso = join(dir, voce)
    if (statSync(percorso).isDirectory()) return sorgenti(percorso)
    return /\.(tsx?|css)$/.test(voce) ? [percorso] : []
  })
}

// Senza commenti: un file non deve restare «in regola» (né finire fuori) per una frase che ne parla.
const senzaCommenti = (testo: string) => testo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const TUTTI = sorgenti(join(RADICE, 'src'))
const CON_LAMPEGGIO = TUTTI.filter((f) => senzaCommenti(readFileSync(f, 'utf8')).includes('animate-pulse'))
  .map((f) => relative(RADICE, f).split('\\').join('/'))

describe('scheletri di marchio', () => {
  it('il lock guarda davvero i sorgenti', () => {
    expect(TUTTI.length).toBeGreaterThan(500)
  })

  it('`animate-pulse` solo nei file dove il lampeggio non è un’attesa', () => {
    expect(CON_LAMPEGGIO.filter((f) => !(f in AMMESSI)).sort()).toEqual([])
  })

  it('ogni eccezione è ancora usata', () => {
    expect(Object.keys(AMMESSI).filter((f) => !CON_LAMPEGGIO.includes(f))).toEqual([])
  })
})
