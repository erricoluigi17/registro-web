import { describe, it, expect } from 'vitest'
import { giro, codiceUscita } from '../../scripts/giro-mattina/giro.mjs'
import { creaGhTerminale } from '../../scripts/giro-mattina/gh-terminale.mjs'

/**
 * IL GIRO DELLA MATTINA, con un GitHub, una rete e un orologio finti.
 * Le decisioni («è un incidente?») sono quelle del campanello, già provate in `campanello-valuta.test.ts`:
 * qui si prova che il giro le metta insieme e dia le chiavi giuste.
 */

const ORA = 3_600_000
const ADESSO = Date.parse('2026-12-02T07:00:00Z')
const BASE = 'https://app.kidville.it'
const prima = (ore: number) => new Date(ADESSO - ore * ORA).toISOString()

const VIVO_OK = { stato: 'ok', controlli: [] }
const SALUTE_OK = { stato: 'ok', controlli: [{ nome: 'cron', esito: 'ok' }] }

/** Una rete finta: ogni indirizzo ha una lista di risposte, usate una dopo l'altra (l'ultima si ripete). */
function reteFinta(risposte: Record<string, Array<{ http: number; corpo: unknown } | 'cade'>>) {
    const chiamate: string[] = []
    const fetchImpl = async (url: string) => {
        chiamate.push(url)
        const lista = risposte[url] ?? []
        const n = chiamate.filter((c) => c === url).length
        const r = lista[Math.min(n - 1, lista.length - 1)]
        if (!r || r === 'cade') throw new Error('rete caduta')
        return { status: r.http, headers: new Headers(), text: async () => JSON.stringify(r.corpo) }
    }
    return { fetchImpl: fetchImpl as unknown as typeof fetch, chiamate }
}

function reteOk() {
    return reteFinta({
        [`${BASE}/api/health/vivo`]: [{ http: 200, corpo: VIVO_OK }],
        [`${BASE}/api/health`]: [{ http: 200, corpo: SALUTE_OK }],
    })
}

type Opz = {
    campanello?: unknown[]
    rifiutati?: unknown[]
    ci?: unknown[]
    backup?: unknown[]
    daFuori?: unknown[]
    aperte?: unknown[]
    visibilita?: string
    rompe?: string
}

/** Un GitHub in memoria con l'interfaccia di `creaGhTerminale`. Di base: tutto in ordine. */
function ghFinto(o: Opz = {}) {
    const guasto = (nome: string) => {
        if (o.rompe === nome || o.rompe === 'tutto') throw new Error('gh: non autenticato')
    }
    return {
        async giriBackupRiusciti() {
            guasto('backup')
            return o.backup ?? [{ conclusion: 'success', event: 'schedule', updated_at: prima(5) }]
        },
        async giriDaFuori() {
            guasto('daFuori')
            return o.daFuori ?? [{ created_at: prima(0.2) }]
        },
        async elencaAperte() {
            guasto('aperte')
            return o.aperte ?? []
        },
        async ultimiGiri(file: string) {
            if (file === 'campanello.yml') {
                guasto('campanello')
                return o.campanello ?? [{ created_at: prima(0.3), conclusion: 'success' }]
            }
            guasto('ci')
            return o.ci ?? [{ created_at: prima(2), conclusion: 'success', status: 'completed' }]
        },
        async giriRecenti() {
            guasto('rifiutati')
            return o.rifiutati ?? [{ created_at: prima(1), conclusion: 'success' }]
        },
        async visibilita() {
            guasto('visibilita')
            return o.visibilita ?? 'public'
        },
    }
}

async function lancia(o: Opz = {}, rete = reteOk()) {
    const dormite: number[] = []
    const esito = await giro({
        urlBase: BASE,
        gh: ghFinto(o),
        fetchImpl: rete.fetchImpl,
        adesso: () => ADESSO,
        dormi: async (ms: number) => {
            dormite.push(ms)
        },
    })
    return { esito, dormite, chiavi: esito.problemi.map((p: { chiave: string }) => p.chiave) }
}

describe('giro della mattina', () => {
    it('tutto in ordine: nessun problema, codice 0, tutti i controlli ok', async () => {
        const { esito, chiavi } = await lancia()
        expect(chiavi).toEqual([])
        expect(codiceUscita(esito)).toBe(0)
        expect(esito.controlli.map((c: { nome: string }) => c.nome)).toEqual([
            'vivo', 'salute', 'backup', 'monitor', 'campanello', 'controlli-rifiutati', 'ci-main', 'segnalazioni', 'privato',
        ])
        expect(esito.controlli.every((c: { esito: string }) => c.esito === 'ok')).toBe(true)
        expect(esito.quando).toBe('2026-12-02T07:00:00.000Z')
    })

    it('campanello fermo da 3 ore: problema campanello', async () => {
        const { chiavi } = await lancia({ campanello: [{ created_at: prima(3), conclusion: 'success' }] })
        expect(chiavi).toEqual(['campanello'])
    })

    it('campanello fermo da 1 ora: nessun problema', async () => {
        const { chiavi } = await lancia({ campanello: [{ created_at: prima(1), conclusion: 'success' }] })
        expect(chiavi).toEqual([])
    })

    it('startup_failure di 5 ore fa: problema controlli-rifiutati; di 30 ore fa: nessuno', async () => {
        const recente = await lancia({ rifiutati: [{ created_at: prima(5), conclusion: 'startup_failure' }] })
        expect(recente.chiavi).toEqual(['controlli-rifiutati'])
        const vecchio = await lancia({ rifiutati: [{ created_at: prima(30), conclusion: 'startup_failure' }] })
        expect(vecchio.chiavi).toEqual([])
    })

    it('ci su main: failure è un problema, success no, un giro non finito non conta', async () => {
        const rotto = await lancia({ ci: [{ created_at: prima(2), conclusion: 'failure', status: 'completed' }] })
        expect(rotto.chiavi).toEqual(['ci-main'])
        const inCorso = await lancia({
            ci: [
                { created_at: prima(0.1), conclusion: null, status: 'in_progress' },
                { created_at: prima(2), conclusion: 'success', status: 'completed' },
            ],
        })
        expect(inCorso.chiavi).toEqual([])
    })

    it('ci su main: timed_out è un problema, cancelled no', async () => {
        const scaduto = await lancia({ ci: [{ created_at: prima(2), conclusion: 'timed_out', status: 'completed' }] })
        expect(scaduto.chiavi).toEqual(['ci-main'])
        const fermato = await lancia({ ci: [{ created_at: prima(2), conclusion: 'cancelled', status: 'completed' }] })
        expect(fermato.chiavi).toEqual([])
    })

    it('repository privato: problema privato', async () => {
        const { chiavi } = await lancia({ visibilita: 'private' })
        expect(chiavi).toEqual(['privato'])
    })

    it('backup e monitor vecchi: problemi backup e monitor', async () => {
        const { chiavi } = await lancia({
            backup: [{ conclusion: 'success', event: 'schedule', updated_at: prima(40) }],
            daFuori: [{ created_at: prima(5) }],
        })
        expect(chiavi).toEqual(['backup', 'monitor'])
    })

    it('vivo giù due volte: problema vivo, con 15 secondi di attesa fra i due tentativi', async () => {
        const rete = reteFinta({
            [`${BASE}/api/health/vivo`]: [{ http: 503, corpo: {} }],
            [`${BASE}/api/health`]: [{ http: 200, corpo: SALUTE_OK }],
        })
        const { chiavi, dormite } = await lancia({}, rete)
        expect(chiavi).toEqual(['vivo'])
        expect(dormite).toEqual([15_000])
        expect(rete.chiamate.filter((u) => u.endsWith('/vivo'))).toHaveLength(2)
    })

    it('vivo giù una volta e poi su: nessun problema', async () => {
        const rete = reteFinta({
            [`${BASE}/api/health/vivo`]: [{ http: 503, corpo: {} }, { http: 200, corpo: VIVO_OK }],
            [`${BASE}/api/health`]: [{ http: 200, corpo: SALUTE_OK }],
        })
        const { chiavi } = await lancia({}, rete)
        expect(chiavi).toEqual([])
    })

    it('salute giù due volte: problema salute, riletta dopo 45 secondi', async () => {
        const rotta = { http: 200, corpo: { stato: 'degraded', controlli: [{ nome: 'cron', esito: 'degraded', dettaglio: 'muto' }] } }
        const rete = reteFinta({
            [`${BASE}/api/health/vivo`]: [{ http: 200, corpo: VIVO_OK }],
            [`${BASE}/api/health`]: [rotta],
        })
        const { chiavi, dormite } = await lancia({}, rete)
        expect(chiavi).toEqual(['salute'])
        expect(dormite).toEqual([45_000])
        expect(rete.chiamate.filter((u) => u.endsWith('/api/health'))).toHaveLength(2)
    })

    it('salute giù una volta e poi su: nessun problema', async () => {
        const rotta = { http: 200, corpo: { stato: 'degraded', controlli: [{ nome: 'cron', esito: 'degraded', dettaglio: 'muto' }] } }
        const rete = reteFinta({
            [`${BASE}/api/health/vivo`]: [{ http: 200, corpo: VIVO_OK }],
            [`${BASE}/api/health`]: [rotta, { http: 200, corpo: SALUTE_OK }],
        })
        const { chiavi, dormite } = await lancia({}, rete)
        expect(chiavi).toEqual([])
        expect(dormite).toEqual([45_000])
    })

    it('visibilità sconosciuta: privato non-letto e problema non-letto-github', async () => {
        const { esito, chiavi } = await lancia({ visibilita: 'sconosciuta' })
        expect(chiavi).toEqual(['non-letto-github'])
        expect(esito.controlli.find((c: { nome: string }) => c.nome === 'privato').esito).toBe('non-letto')
    })

    it('salute con un controllo rotto: problema salute', async () => {
        const rete = reteFinta({
            [`${BASE}/api/health/vivo`]: [{ http: 200, corpo: VIVO_OK }],
            [`${BASE}/api/health`]: [{ http: 200, corpo: { stato: 'degraded', controlli: [{ nome: 'cron', esito: 'degraded', dettaglio: 'muto' }] } }],
        })
        const { chiavi } = await lancia({}, rete)
        expect(chiavi).toEqual(['salute'])
    })

    it('gh che lancia un errore: letture non-letto, un solo problema non-letto-github, i controlli sul sito fatti lo stesso', async () => {
        const rete = reteOk()
        const { esito, chiavi } = await lancia({ rompe: 'tutto' }, rete)
        expect(chiavi).toEqual(['non-letto-github'])
        const per = (n: string) => esito.controlli.find((c: { nome: string }) => c.nome === n)
        for (const n of ['backup', 'monitor', 'campanello', 'controlli-rifiutati', 'ci-main', 'segnalazioni', 'privato']) {
            expect(per(n).esito).toBe('non-letto')
        }
        expect(per('vivo').esito).toBe('ok')
        expect(per('salute').esito).toBe('ok')
        expect(rete.chiamate).toContain(`${BASE}/api/health/vivo`)
        expect(codiceUscita(esito)).toBe(2)
    })

    it('una sola lettura di gh che fallisce: solo quel controllo è non-letto', async () => {
        const { esito, chiavi } = await lancia({ rompe: 'ci' })
        expect(chiavi).toEqual(['non-letto-github'])
        expect(esito.controlli.filter((c: { esito: string }) => c.esito === 'non-letto').map((c: { nome: string }) => c.nome)).toEqual(['ci-main'])
    })

    it('segnalazioni aperte: il testo ha il numero e i titoli', async () => {
        const { esito, chiavi } = await lancia({
            aperte: [
                { numero: 7, titolo: '[backup-vecchio] Il backup è fermo da 40 ore' },
                { numero: 8, titolo: '[app-giu] Il sito non risponde' },
            ],
        })
        expect(chiavi).toEqual(['segnalazioni'])
        const testo = esito.problemi[0].testo as string
        expect(testo).toContain('2')
        expect(testo).toContain('Il backup è fermo da 40 ore')
        expect(testo).toContain('Il sito non risponde')
    })

    it('codiceUscita: 0 senza problemi, 2 con problemi', () => {
        expect(codiceUscita({ quando: '', problemi: [], controlli: [] })).toBe(0)
        expect(codiceUscita({ quando: '', problemi: [{ chiave: 'x', testo: 'y' }], controlli: [] })).toBe(2)
    })

    it('nessun testo del risultato contiene sb_secret_ o @', async () => {
        const casi = [
            await lancia(),
            await lancia({ rompe: 'tutto', visibilita: 'private', campanello: [{ created_at: prima(9) }] }),
            await lancia({ aperte: [{ numero: 1, titolo: '[x] titolo' }], backup: [] }),
        ]
        for (const { esito } of casi) {
            const json = JSON.stringify(esito)
            expect(json).not.toContain('sb_secret_')
            expect(json).not.toContain('@')
        }
    })
})

describe('gh-terminale', () => {
    it('legge con gh api, senza passare chiavi, e traduce le risposte', async () => {
        const chiamate: Array<{ file: string; args: string[] }> = []
        const gh = creaGhTerminale('proprietario/nome', {
            esegui: async (file: string, args: string[]) => {
                chiamate.push({ file, args })
                const percorso = args[1]
                if (percorso === 'repos/proprietario/nome') return JSON.stringify({ visibility: 'public' })
                if (percorso.includes('/issues?')) return JSON.stringify([{ number: 3, title: 't', updated_at: 'u' }, { number: 4, title: 'pr', pull_request: {} }])
                return JSON.stringify({ workflow_runs: [{ id: 1 }] })
            },
        })
        expect(await gh.visibilita()).toBe('public')
        expect(await gh.elencaAperte()).toEqual([{ numero: 3, titolo: 't', ultimoAggiornamento: 'u' }])
        expect(await gh.ultimiGiri('ci.yml', 2, { branch: 'main', status: 'completed' })).toEqual([{ id: 1 }])
        expect(await gh.giriRecenti(10)).toEqual([{ id: 1 }])
        expect(await gh.giriBackupRiusciti()).toEqual([{ id: 1 }])
        expect(chiamate.every((c) => c.file === '/opt/homebrew/bin/gh' && c.args[0] === 'api')).toBe(true)
        expect(chiamate.map((c) => c.args.join(' ')).join('\n')).not.toMatch(/token|Authorization|sb_secret_/i)
        expect(chiamate.find((c) => c.args[1].includes('ci.yml'))!.args[1]).toContain('branch=main')
    })

    it('quando gh fallisce, il dettaglio è la prima riga non vuota dello stderr, senza token', async () => {
        const gh = creaGhTerminale('proprietario/nome', {
            esegui: async () => {
                const errore = new Error('Command failed: /opt/homebrew/bin/gh api x\n\ngh: lungo testo') as Error & { stderr: string }
                errore.stderr = '\n  \ngh auth login: non autenticato (token ghp_abcdef123456 scaduto)\naltra riga\n'
                throw errore
            },
        })
        const motivo = await gh.visibilita().then(() => '', (e: Error) => e.message)
        expect(motivo).toBe('gh auth login: non autenticato (token *** scaduto)')
        expect(motivo).not.toMatch(/ghp_/)
    })

    it('senza stderr l\'errore resta quello originale', async () => {
        const gh = creaGhTerminale('proprietario/nome', {
            esegui: async () => {
                throw new Error('spawn gh ENOENT')
            },
        })
        await expect(gh.visibilita()).rejects.toThrow('spawn gh ENOENT')
    })
})
