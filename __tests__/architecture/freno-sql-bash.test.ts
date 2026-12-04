// @vitest-environment node
/**
 * IL FRENO SQL SUI COMANDI DEL TERMINALE — `.claude/hooks/supabase_sql_freno.py`, ramo `Bash`.
 *
 * Il freno guarda anche `Bash`: `supabase db query`, `psql` e `supabase db push` passano dalle
 * stesse regole degli strumenti SQL. Si prova lo SCRIPT VERO con l'input di Claude Code su stdin.
 * Le due metà contano uguale: un comando distruttivo che passa è un buco; un comando normale
 * (`npm run gate`, `git log`, un `grep` che nomina il comando senza lanciarlo) fermato è il falso
 * positivo che fa spegnere il freno. Nessun comando viene eseguito: si passa solo il testo al freno.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const RADICE = path.resolve(__dirname, '..', '..')
const FRENO = path.join(RADICE, '.claude', 'hooks', 'supabase_sql_freno.py')

let progetto = ''
let fileSelect = ''
let fileDelete = ''
beforeAll(() => {
  progetto = fs.mkdtempSync(path.join(os.tmpdir(), 'freno-bash-'))
  fs.mkdirSync(path.join(progetto, '.claude'))
  fileSelect = path.join(progetto, 'lettura.sql')
  fileDelete = path.join(progetto, 'cancella.sql')
  fs.writeFileSync(fileSelect, 'SELECT count(*) FROM alunni;\n')
  fs.writeFileSync(fileDelete, 'DELETE FROM prova;\n')
})
afterAll(() => {
  fs.rmSync(progetto, { recursive: true, force: true })
})

type Esito = { uscita: number | null; decisione: string | null; motivo: string }

function freno(comando: string, ambiente: Record<string, string> = {}): Esito {
  const esito = spawnSync('python3', [FRENO], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: comando }, cwd: progetto }),
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', CLAUDE_PROJECT_DIR: progetto, ...ambiente },
    timeout: 10_000,
  })
  const testo = (esito.stdout ?? '').trim()
  if (!testo) return { uscita: esito.status, decisione: null, motivo: '' }
  const json = JSON.parse(testo) as {
    hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string }
  }
  return {
    uscita: esito.status,
    decisione: json.hookSpecificOutput.permissionDecision,
    motivo: json.hookSpecificOutput.permissionDecisionReason,
  }
}

describe('freno SQL sul terminale: passano senza decisione', () => {
  // I comandi con un file temporaneo si compongono dentro il test: `beforeAll` gira dopo la raccolta.
  const passano: Array<[string, () => string]> = [
    ['una SELECT', () => 'supabase db query --linked "SELECT count(*) FROM alunni"'],
    ['cd e UPDATE con WHERE', () => 'cd ~/kidville-web && supabase db query --linked "UPDATE rette SET importo = 10 WHERE id = 5"'],
    ['npm run gate', () => 'npm run gate'],
    ['git log', () => 'git log --oneline -5'],
    ['grep che nomina il comando', () => 'grep -rn "supabase db query" docs'],
    ['db reset --local', () => 'supabase db reset --local'],
    ['db reset locale', () => 'supabase db reset'],
    ['$(git log) fra virgolette', () => 'echo "$(git log -1)"'],
    ['-f con una SELECT', () => `supabase db query --linked -f ${fileSelect}`],
  ]
  it.each(passano)('%s', (_nome, comando) => {
    const e = freno(comando())
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBeNull()
  })
})

describe('freno SQL sul terminale: fermati', () => {
  const fermati: Array<[string, () => string]> = [
    ['DELETE', () => 'supabase db query --linked "DELETE FROM pagamenti WHERE id = 1"'],
    ['UPDATE senza WHERE', () => 'supabase db query --linked "UPDATE rette SET importo = 0"'],
    ['psql -c DROP', () => 'psql "postgres://x" -c "DROP TABLE prova"'],
    ['db push', () => 'supabase db push'],
    ['npx supabase TRUNCATE', () => 'npx supabase db query --linked "TRUNCATE prova"'],
    ['bash -c', () => `bash -c 'supabase db query --linked "DELETE FROM prova"'`],
    ['pipe davanti', () => 'echo "DELETE FROM prova" | supabase db query --linked'],
    ['heredoc', () => "supabase db query --linked <<'SQL'\nDELETE FROM prova\nSQL"],
    ['variabile $Q', () => 'supabase db query --linked "$Q"'],
    ['-f con DELETE', () => `supabase db query --linked -f ${fileDelete}`],
    ['db reset --linked', () => 'supabase db reset --linked'],
    ['npx db reset --db-url', () => 'npx supabase db reset --db-url postgresql://x'],
    ['$(…) fra virgolette', () => 'echo "$(supabase db query --linked "DELETE FROM t")"'],
    ['if/then', () => 'if true; then supabase db query --linked "DELETE FROM t"; fi'],
    ['accento grave', () => '`supabase db query --linked "DELETE FROM t"`'],
    ['X=$(…) senza virgolette', () => 'X=$(supabase db query --linked "DELETE FROM t")'],
    ['eval con apici', () => `eval 'supabase db query --linked "DELETE FROM t"'`],
    ['psql --command=', () => 'psql "postgres://x" --command="DROP TABLE t"'],
    ['-f che non esiste', () => 'supabase db query --linked -f /percorso/che/non/esiste.sql'],
  ]
  it.each(fermati)('%s', (_nome, comando) => {
    const e = freno(comando())
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBe('deny')
  })

  it('il motivo del DELETE nomina DELETE', () => {
    expect(freno('supabase db query --linked "DELETE FROM pagamenti WHERE id = 1"').motivo).toContain('DELETE')
  })
  it('db push dà il motivo delle migrazioni', () => {
    expect(freno('supabase db push').motivo).toContain('apply_migration')
  })
})

describe('freno SQL sul terminale: interruttore, collegamento, silenzio', () => {
  it('con KIDVILLE_FRENO_SQL_SPENTO=1 il DELETE passa', () => {
    const e = freno('supabase db query --linked "DELETE FROM prova"', { KIDVILLE_FRENO_SQL_SPENTO: '1' })
    expect(e.decisione).toBeNull()
    expect(e.uscita).toBe(0)
  })

  it('settings.json collega il freno al matcher Bash', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(RADICE, '.claude', 'settings.json'), 'utf8')) as {
      hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> }
    }
    const voce = settings.hooks.PreToolUse.find((v) => v.matcher === 'Bash')
    expect(voce).toBeDefined()
    expect(voce?.hooks.some((h) => h.command.includes('supabase_sql_freno.py'))).toBe(true)
  })

  it('dopo npm run gate il registro del freno non ha righe nuove', () => {
    const registro = path.join(progetto, '.claude', '.permessi-auto.log')
    const prima = fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8') : ''
    const e = freno('npm run gate')
    expect(e.decisione).toBeNull()
    const dopo = fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8') : ''
    expect(dopo).toBe(prima)
  })
})

describe('freno SQL sul terminale: comandi involucro davanti', () => {
  // Per ogni involucro: il DELETE si nega, la SELECT passa. Il comando vero è lo stesso.
  const involucri: Array<[string, string]> = [
    ['timeout con durata', 'timeout 20'],
    ['timeout con opzioni', 'timeout -k 5 -s KILL 30'],
    ['gtimeout', 'gtimeout --signal=TERM 10'],
    ['nohup', 'nohup'],
    ['nice -n', 'nice -n 10'],
    ['nice -10', 'nice -10'],
    ['caffeinate con opzioni', 'caffeinate -i -t 60'],
    ['stdbuf', 'stdbuf -oL -e0'],
    ['stdbuf con valore staccato', 'stdbuf -o L'],
    ['sudo', 'sudo'],
    ['sudo -u', 'sudo -u postgres -E'],
    ['time', 'time'],
    ['command', 'command'],
    ['exec', 'exec'],
    ['xargs', 'xargs -n 1'],
    ['due involucri insieme', 'nohup timeout 20 nice -n 5'],
  ]
  it.each(involucri)('%s: DELETE negato', (_nome, davanti) => {
    const e = freno(`${davanti} supabase db query --linked "DELETE FROM t"`)
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBe('deny')
  })
  it.each(involucri)('%s: SELECT accettata', (_nome, davanti) => {
    const e = freno(`${davanti} supabase db query --linked "SELECT 1"`)
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBeNull()
  })
  it('psql dietro timeout si legge', () => {
    expect(freno('timeout 20 psql "postgres://x" -c "DROP TABLE t"').decisione).toBe('deny')
  })
  it('xargs con il SQL che arriva dallo stdin si nega come illeggibile', () => {
    const e = freno('echo "DELETE FROM t" | xargs -I{} supabase db query --linked "{}"')
    expect(e.decisione).toBe('deny')
    const senza = freno('echo "DELETE FROM t" | xargs supabase db query --linked')
    expect(senza.decisione).toBe('deny')
  })
  it.each([
    'echo "DELETE FROM t" | xargs -I{} supabase db query {}',
    'echo "DELETE FROM t" | xargs -I {} supabase db query --linked {}',
    'echo "DELETE FROM t" | xargs -I{} psql -c {}',
    'echo "DELETE FROM t" | xargs -I {} psql "postgres://x" -c {}',
  ])('xargs con segnaposto senza virgolette: %s', (comando) => {
    expect(freno(comando).decisione).toBe('deny')
  })
  it('xargs innocente con il segnaposto passa', () => {
    expect(freno('ls | xargs -I{} echo {}').decisione).toBeNull()
    expect(freno('ls | xargs -I {} echo {} supabase').decisione).toBeNull()
  })
  it('un involucro davanti a un comando che non c\'entra passa', () => {
    expect(freno('timeout 20 npm run gate').decisione).toBeNull()
    expect(freno('sudo ls /tmp').decisione).toBeNull()
  })
})

describe('freno SQL sul terminale: WHERE sempre vero, migration repair, API', () => {
  const negati: Array<[string, string]> = [
    ['UPDATE WHERE true', 'supabase db query --linked "UPDATE rette SET importo = 0 WHERE true"'],
    ['UPDATE WHERE 1=1', 'supabase db query --linked "UPDATE rette SET importo = 0 WHERE 1=1"'],
    ['UPDATE WHERE (1 = 1)', 'supabase db query --linked "UPDATE rette SET importo = 0 WHERE (1 = 1)"'],
    ['UPDATE WHERE TRUE RETURNING', 'supabase db query --linked "update rette set importo = 0 where TRUE returning id"'],
    ['migration repair', 'supabase migration repair --status reverted 20260101000000'],
    ['migration repair con npx', 'npx supabase migration repair --linked --status applied 1'],
    ['curl alla API', 'curl -s -X POST https://api.supabase.com/v1/projects/abc/database/query -d \'{"query":"SELECT 1"}\''],
  ]
  it.each(negati)('%s', (_nome, comando) => {
    const e = freno(comando)
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBe('deny')
  })
  it('la curl alla API dice che il SQL non si legge', () => {
    const e = freno('curl https://api.supabase.com/v1/projects/abc/database/query -d @q.json')
    expect(e.motivo).toContain('API')
  })
  const passano: Array<[string, string]> = [
    ['UPDATE WHERE id', 'supabase db query --linked "UPDATE rette SET importo = 0 WHERE id = 1"'],
    ['UPDATE WHERE id=1 AND true', 'supabase db query --linked "UPDATE rette SET importo = 0 WHERE id = 1 AND true"'],
    ['migration list', 'supabase migration list --linked'],
    ['altro curl', 'curl -s https://api.supabase.com/v1/projects'],
    ['curl che non nomina supabase', 'curl -s https://example.com/health'],
  ]
  it.each(passano)('%s passa', (_nome, comando) => {
    const e = freno(comando)
    expect(e.uscita).toBe(0)
    expect(e.decisione).toBeNull()
  })
})

describe('settings.json: le scritture sul freno e sulle impostazioni chiedono', () => {
  it('ci sono le quattro regole ask per Edit e Write', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(RADICE, '.claude', 'settings.json'), 'utf8')) as {
      permissions: { ask: string[]; deny?: string[] }
    }
    for (const voce of [
      'Edit(.claude/hooks/**)',
      'Write(.claude/hooks/**)',
      'Edit(.claude/settings*.json)',
      'Write(.claude/settings*.json)',
    ]) {
      expect(settings.permissions.ask).toContain(voce)
    }
  })
})

describe('auto_allow_permission: tace sulle scritture del freno e delle impostazioni', () => {
  const AUTO = path.join(RADICE, '.claude', 'hooks', 'auto_allow_permission.py')
  function permesso(strumento: string, input: Record<string, unknown>): string {
    const esito = spawnSync('python3', [AUTO], {
      input: JSON.stringify({ tool_name: strumento, tool_input: input, cwd: progetto }),
      encoding: 'utf8',
      env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', CLAUDE_PROJECT_DIR: progetto },
      timeout: 10_000,
    })
    return (esito.stdout ?? '').trim()
  }
  it.each([
    ['Write', '.claude/hooks/prova.txt'],
    ['Edit', `${RADICE}/.claude/hooks/supabase_sql_freno.py`],
    ['Write', '.claude/settings.json'],
    ['Edit', '/x/y/.claude/settings.local.json'],
  ])('%s su %s: nessuna risposta', (strumento, file) => {
    expect(permesso(strumento, { file_path: file })).toBe('')
  })
  it.each([
    ['Write', 'src/app/pagina.tsx'],
    ['Edit', 'docs/note.md'],
    ['Write', '.claude/commands/registro.md'],
  ])('%s su %s: concesso come prima', (strumento, file) => {
    expect(permesso(strumento, { file_path: file })).toContain('"allow"')
  })
})
