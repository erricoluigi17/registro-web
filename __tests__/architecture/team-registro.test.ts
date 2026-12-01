// @vitest-environment node
/**
 * IL TEAM DEL REGISTRO (team 8) — la prova d'insieme.
 *
 * Il Capo è il comando `/registro`; gli aiutanti stanno in `.claude/agents/`; i collaudatori
 * restano nel cassetto `.claude/agenti-ship-cycle/` e li chiama chi ne ha bisogno. Questa prova
 * tiene insieme i pezzi: modelli, sezioni obbligatorie, permessi, percorsi citati, nessun
 * segreto e nessun indirizzo mail nei file, e la regola dell'unione in CLAUDE.md e AGENTS.md.
 * Un file che manca fa fallire la sua prova con un messaggio leggibile, non l'intero file.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const RADICE = path.resolve(__dirname, '..', '..')

function leggi(rel: string): string | null {
  const p = path.join(RADICE, rel)
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null
}

/** Legge un file o fallisce con un messaggio chiaro. */
function richiedi(rel: string): string {
  const t = leggi(rel)
  if (t === null) throw new Error(`manca il file ${rel}`)
  return t
}

/** Le righe `chiave: valore` dell'intestazione fra i due `---`. */
function intestazione(testo: string): Record<string, string> {
  const m = testo.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const out: Record<string, string> = {}
  if (!m) return out
  for (const riga of m[1].split(/\r?\n/)) {
    const r = riga.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (r) out[r[1]] = r[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const AGENTI: Record<string, string> = {
  cercaguasti: 'sonnet',
  'analista-dati': 'sonnet',
  'capo-rilasci': 'sonnet',
  'scrittore-di-piani': 'opus',
  'esecutore-opus': 'sonnet',
}
const NUOVI = ['cercaguasti', 'analista-dati', 'capo-rilasci']
const COMANDO = '.claude/commands/registro.md'
const SEI_FILE = [...Object.keys(AGENTI).map((a) => `.claude/agents/${a}.md`), COMANDO]

describe('team registro: gli agenti', () => {
  for (const [nome, modello] of Object.entries(AGENTI)) {
    it(`${nome} esiste con model: ${modello}`, () => {
      const t = richiedi(`.claude/agents/${nome}.md`)
      expect(intestazione(t).model, `model di ${nome}`).toBe(modello)
    })
  }

  it('esecutore-opus ha effort: high', () => {
    const t = richiedi('.claude/agents/esecutore-opus.md')
    expect(intestazione(t).effort).toBe('high')
  })

  for (const nome of NUOVI) {
    it(`${nome} ha le sezioni «Cosa non fai mai» e «Dove ti fermi»`, () => {
      const t = richiedi(`.claude/agents/${nome}.md`)
      expect(t).toMatch(/^## Cosa non fai mai\s*$/m)
      expect(t).toMatch(/^## Dove ti fermi\s*$/m)
    })
  }
})

describe('team registro: il comando /registro', () => {
  it('esiste con model: sonnet e disable-model-invocation: true', () => {
    const h = intestazione(richiedi(COMANDO))
    expect(h.model).toBe('sonnet')
    expect(h['disable-model-invocation']).toBe('true')
  })

  it('ha le sezioni «Cosa non fai mai» e «Dove ti fermi»', () => {
    const t = richiedi(COMANDO)
    expect(t).toMatch(/^## Cosa non fai mai\s*$/m)
    expect(t).toMatch(/^## Dove ti fermi\s*$/m)
  })
})

describe('team registro: permessi', () => {
  const settings = leggi('.claude/settings.json') ?? ''
  for (const a of NUOVI) {
    it(`settings.json permette Agent(${a})`, () => {
      expect(settings).toContain(`"Agent(${a})"`)
    })
  }
})

describe('team registro: i collaudatori restano nel cassetto', () => {
  const nelCassetto = fs
    .readdirSync(path.join(RADICE, '.claude', 'agenti-ship-cycle'))
    .filter((f) => /^tester-opus-.*\.md$/.test(f))
  const inAgenti = fs.existsSync(path.join(RADICE, '.claude', 'agents'))
    ? fs.readdirSync(path.join(RADICE, '.claude', 'agents')).filter((f) => /^tester-opus-/.test(f))
    : []

  it('gli 11 tester-opus-*.md sono in .claude/agenti-ship-cycle/', () => {
    expect(nelCassetto).toHaveLength(11)
  })
  it('nessun tester-opus-* sta in .claude/agents/', () => {
    expect(inAgenti).toEqual([])
  })
})

describe('team registro: percorsi, segreti, indirizzi (sei file)', () => {
  const PREFISSI = ['docs/', 'scripts/', '.claude/', 'supabase/', '.github/']
  const SEGNAPOSTO = ['<', '>', '*', '{', '}', '…', 'AAAA', 'NN']

  for (const rel of SEI_FILE) {
    describe(rel, () => {
      it('ogni percorso fra accenti gravi esiste', () => {
        const t = richiedi(rel)
        const mancanti: string[] = []
        for (const m of t.matchAll(/`([^`\n]+)`/g)) {
          let p = m[1].trim()
          if (!PREFISSI.some((x) => p.startsWith(x))) continue
          if (SEGNAPOSTO.some((s) => p.includes(s))) continue
          if (/\s/.test(p)) continue
          p = p.replace(/:\d+(-\d+)?$/, '').replace(/:$/, '')
          if (!fs.existsSync(path.join(RADICE, p))) mancanti.push(p)
        }
        expect(mancanti, `percorsi inesistenti in ${rel}`).toEqual([])
      })

      it('non contiene chiavi né indirizzi mail', () => {
        const t = richiedi(rel)
        expect(t).not.toContain('sb_secret_')
        expect(t).not.toContain('eyJhbGci')
        expect(t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) ?? []).toEqual([])
      })
    })
  }
})

describe('team registro: la regola dell unione', () => {
  for (const f of ['CLAUDE.md', 'AGENTS.md']) {
    it(`${f}: non più «il merge lo fa il titolare», sì «dopo il sì scritto del titolare»`, () => {
      const t = richiedi(f).replace(/\*/g, '')
      expect(t).not.toContain('il merge lo fa il titolare')
      expect(t).toContain('dopo il sì scritto del titolare')
    })
  }
})
