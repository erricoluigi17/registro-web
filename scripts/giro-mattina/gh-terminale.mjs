// LE LETTURE DI GITHUB DAL TERMINALE, per il giro della mattina.
//
// Stesse letture di `creaGitHub` (scripts/campanello/allarme.mjs): `giriBackupRiusciti`, `giriDaFuori`,
// `elencaAperte`, con gli stessi indirizzi. In più `ultimiGiri`, `giriRecenti` e `visibilita`. Qui però si
// legge con `gh api`, che usa il suo accesso già salvato sul Mac: questo file non legge, non stampa e non
// passa MAI una chiave o un token. Solo letture (GET): niente segnalazioni aperte o chiuse.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TITOLO_DA_FUORI } from '../campanello/allarme.mjs'

const GH = '/opt/homebrew/bin/gh'
const ETICHETTA = 'campanello'
const TEMPO_MAX_MS = 30_000
const esegueFile = promisify(execFile)

/** Il comando vero: `gh api <percorso>`, restituisce l'uscita standard. Lancia se `gh` esce con un errore. */
function eseguiVero(file, args) {
    return esegueFile(file, args, { timeout: TEMPO_MAX_MS, maxBuffer: 20 * 1024 * 1024 }).then((r) => r.stdout)
}

/** `?a=1&b=2` dai soli parametri valorizzati. */
function interrogazione(parametri) {
    const coppie = Object.entries(parametri).filter(([, v]) => v !== undefined && v !== null && v !== '')
    return coppie.length === 0 ? '' : `?${coppie.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}`
}

/**
 * `repo` = `proprietario/nome`. Per le prove: `esegui(file, args)` sostituisce il comando vero e `gh` il
 * percorso del programma.
 */
export function creaGhTerminale(repo = 'erricoluigi17/registro-web', { esegui = eseguiVero, gh = GH } = {}) {
    async function leggi(percorso) {
        let uscita
        try {
            uscita = await esegui(gh, ['api', percorso])
        } catch (err) {
            // Il dettaglio è la prima riga non vuota dello stderr di gh («non autenticato», «HTTP 401»…):
            // gh non vi stampa i token, ma per sicurezza si tolgono comunque quelli che somigliano a uno.
            const stderr = typeof err?.stderr === 'string' ? err.stderr : ''
            const riga = stderr.split('\n').map((r) => r.trim()).find((r) => r !== '')
            if (!riga) throw err
            throw new Error(riga.replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '***').slice(0, 200))
        }
        return uscita.trim() === '' ? null : JSON.parse(uscita)
    }

    async function giri(percorso) {
        const r = await leggi(percorso)
        return r?.workflow_runs ?? []
    }

    return {
        /** Le segnalazioni APERTE del campanello (le pull request non contano: hanno `pull_request`). */
        async elencaAperte() {
            const righe = await leggi(`repos/${repo}/issues?state=open&labels=${ETICHETTA}&per_page=100`)
            return (righe ?? [])
                .filter((r) => !r.pull_request)
                .map((r) => ({ numero: r.number, titolo: r.title, ultimoAggiornamento: r.updated_at }))
        },

        /** I giri RIUSCITI del backup, dal più recente (come in `creaGitHub`). */
        async giriBackupRiusciti() {
            return giri(`repos/${repo}/actions/workflows/backup-notturno.yml/runs?status=success&per_page=30`)
        },

        /** I giri del campanello partiti dal monitor esterno (Cloudflare), dal più recente. */
        async giriDaFuori() {
            const tutti = await giri(`repos/${repo}/actions/workflows/campanello.yml/runs?event=workflow_dispatch&per_page=50`)
            return tutti.filter((g) => typeof g?.display_title === 'string' && g.display_title.includes(TITOLO_DA_FUORI))
        },

        /** Gli ultimi `quanti` giri di un flusso, dal più recente. `filtri`: `branch`, `status`, `event`. */
        async ultimiGiri(fileFlusso, quanti = 1, filtri = {}) {
            return giri(`repos/${repo}/actions/workflows/${fileFlusso}/runs${interrogazione({ ...filtri, per_page: quanti })}`)
        },

        /** Gli ultimi `quanti` giri di tutti i flussi, dal più recente. `filtri`: per esempio `status=startup_failure`. */
        async giriRecenti(quanti = 50, filtri = {}) {
            return giri(`repos/${repo}/actions/runs${interrogazione({ ...filtri, per_page: quanti })}`)
        },

        /** `public` o `private`. */
        async visibilita() {
            const r = await leggi(`repos/${repo}`)
            return r?.visibility ?? (r?.private === true ? 'private' : 'sconosciuta')
        },
    }
}
