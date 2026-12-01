// IL GIRO DELLA MATTINA — sola lettura, lo lancia ogni mattina un lavoro periodico del motore di Oggi.
//
// Mette insieme, in un colpo, ciò che il campanello guarda ogni quarto d'ora (vivo, salute, backup, monitor
// esterno: le funzioni sono LE SUE, `scripts/campanello/valuta.mjs`) e ciò che il campanello non vede:
// il campanello stesso fermo, i controlli rifiutati da GitHub, la CI di `main` rossa, le segnalazioni
// ancora aperte, il repository diventato privato.
//
// Non apre segnalazioni, non manda email, non scrive niente: stampa un JSON. L'avviso lo manda chi lo
// lancia, e porta solo le chiavi dei problemi, mai i testi.
//
// Una lettura di GitHub che fallisce non ferma il giro: quel controllo diventa `non-letto`, i controlli sul
// sito vengono fatti lo stesso, e il problema è uno solo, `non-letto-github`.
//
// Uscita: 0 = nessun problema, 2 = almeno un problema, 1 = il programma stesso è caduto (il motore tratta
// ogni altro codice come «non riuscito»).

import { pathToFileURL } from 'node:url'
import { leggi } from '../campanello/lettura.mjs'
import {
    eGiroBackupAutomatico,
    valutaBackup,
    valutaMonitorEsterno,
    valutaSalute,
    valutaVivo,
} from '../campanello/valuta.mjs'
import { creaGhTerminale } from './gh-terminale.mjs'

const ORA_MS = 3_600_000
const ATTESA_TRA_TENTATIVI_VIVO_MS = 15_000
const ATTESA_TRA_LETTURE_SALUTE_MS = 45_000
const ORE_CAMPANELLO_FERMO = 2
const ORE_CONTROLLI_RIFIUTATI = 24

/** Il testo di un incidente del campanello: titolo e dettaglio. */
const testoIncidente = (inc) => `${inc.titolo}. ${inc.dettaglio}`

/** Un giro del giro della mattina. Tutte le dipendenze sono iniettabili, come nel campanello. */
export async function giro({
    urlBase = 'https://app.kidville.it',
    gh = creaGhTerminale(),
    fetchImpl = fetch,
    adesso = () => Date.now(),
    dormi = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
    const controlli = []
    const problemi = []
    const letturePerse = []
    const ora = adesso()

    const ok = (nome, dettaglio) => controlli.push({ nome, esito: 'ok', dettaglio })
    const problema = (nome, dettaglio) => {
        controlli.push({ nome, esito: 'problema', dettaglio })
        problemi.push({ chiave: nome, testo: dettaglio })
    }
    const verdetto = (nome, trovato, dettaglioOk) => (trovato ? problema(nome, trovato) : ok(nome, dettaglioOk))

    /** Un controllo che dipende da GitHub: se la lettura lancia, è `non-letto` (e un solo problema alla fine). */
    async function conGitHub(nome, f) {
        try {
            const r = await f()
            verdetto(nome, r.problema, r.ok)
        } catch (err) {
            const motivo = err instanceof Error ? err.message : String(err)
            controlli.push({ nome, esito: 'non-letto', dettaglio: `GitHub non letto: ${motivo.split('\n')[0].slice(0, 200)}` })
            letturePerse.push(nome)
        }
    }

    // IL VIVO: due tentativi a 15 secondi l'uno dall'altro. Un solo scatto di rete non è un guasto.
    let vivo = await leggi(`${urlBase}/api/health/vivo`, { fetchImpl })
    let incVivo = valutaVivo(vivo)
    if (incVivo) {
        await dormi(ATTESA_TRA_TENTATIVI_VIVO_MS)
        vivo = await leggi(`${urlBase}/api/health/vivo`, { fetchImpl })
        incVivo = valutaVivo(vivo)
    }
    verdetto('vivo', incVivo && testoIncidente(incVivo), 'il sito risponde (database e login)')

    // LA SALUTE: come nel campanello, conta solo ciò che c'è in DUE letture a 45 secondi l'una dall'altra.
    // Un `degraded` che dura un minuto è rumore. I dettagli sono quelli dell'endpoint pubblico.
    const primaSalute = valutaSalute(await leggi(`${urlBase}/api/health`, { fetchImpl }))
    let incSalute = []
    if (primaSalute.length > 0) {
        await dormi(ATTESA_TRA_LETTURE_SALUTE_MS)
        const chiavi = new Set(valutaSalute(await leggi(`${urlBase}/api/health`, { fetchImpl })).map((i) => i.chiave))
        incSalute = primaSalute.filter((i) => chiavi.has(i.chiave))
    }
    verdetto('salute', incSalute.length > 0 && incSalute.map(testoIncidente).join(' | '), 'tutti i controlli di salute sono ok')

    await conGitHub('backup', async () => {
        const giri = await gh.giriBackupRiusciti()
        const inc = valutaBackup({ giri, adesso: ora })
        return {
            problema: inc && testoIncidente(inc),
            ok: `${giri.filter(eGiroBackupAutomatico).length} giri automatici riusciti letti, l'ultimo è recente`,
        }
    })

    await conGitHub('monitor', async () => {
        const giri = await gh.giriDaFuori()
        const inc = valutaMonitorEsterno({ giri, adesso: ora })
        return { problema: inc && testoIncidente(inc), ok: 'il monitor esterno fa partire il campanello' }
    })

    await conGitHub('campanello', async () => {
        const ultimi = await gh.ultimiGiri('campanello.yml', 1)
        const quando = Date.parse(ultimi[0]?.created_at)
        if (!Number.isFinite(quando)) return { problema: 'Nessun giro letto di campanello.yml: il campanello non risulta mai partito.' }
        const ore = Math.floor((ora - quando) / ORA_MS)
        if (ora - quando > ORE_CAMPANELLO_FERMO * ORA_MS) {
            return { problema: `Il campanello è fermo da ${ore} ore (soglia ${ORE_CAMPANELLO_FERMO}). L'ultimo giro di campanello.yml è di ${ore} ore fa.` }
        }
        return { ok: `l'ultimo giro del campanello è di meno di ${ORE_CAMPANELLO_FERMO} ore fa` }
    })

    await conGitHub('controlli-rifiutati', async () => {
        const recenti = await gh.giriRecenti(100, { status: 'startup_failure' })
        const rifiutati = recenti.filter(
            (g) => g?.conclusion === 'startup_failure' && ora - Date.parse(g.created_at) <= ORE_CONTROLLI_RIFIUTATI * ORA_MS,
        )
        if (rifiutati.length === 0) return { ok: `nessun giro rifiutato da GitHub nelle ultime ${ORE_CONTROLLI_RIFIUTATI} ore` }
        const nomi = [...new Set(rifiutati.map((g) => g.name ?? g.path ?? 'flusso sconosciuto'))].join(', ')
        return { problema: `${rifiutati.length} giri rifiutati da GitHub (startup_failure) nelle ultime ${ORE_CONTROLLI_RIFIUTATI} ore: ${nomi}.` }
    })

    await conGitHub('ci-main', async () => {
        const giri = await gh.ultimiGiri('ci.yml', 10, { branch: 'main', status: 'completed' })
        const ultimo = giri.find((g) => g && g.conclusion)
        if (!ultimo) return { ok: 'nessun giro finito di ci.yml su main da giudicare' }
        // `timed_out` è un problema come `failure`; `cancelled` no (qualcuno ha fermato il giro apposta).
        if (ultimo.conclusion === 'failure' || ultimo.conclusion === 'timed_out') {
            return { problema: `L'ultimo giro finito di ci.yml su main non è andato a buon fine (${ultimo.conclusion}).` }
        }
        return { ok: `l'ultimo giro finito di ci.yml su main è ${ultimo.conclusion}` }
    })

    await conGitHub('segnalazioni', async () => {
        const aperte = await gh.elencaAperte()
        if (aperte.length === 0) return { ok: 'nessuna segnalazione aperta del campanello' }
        const titoli = aperte.map((s) => `#${s.numero} ${s.titolo}`).join(' | ')
        return { problema: `${aperte.length} segnalazioni aperte del campanello: ${titoli}` }
    })

    await conGitHub('privato', async () => {
        const v = await gh.visibilita()
        // Una risposta vuota o strana non dice niente: è una lettura mancata, non un «va bene».
        if (v !== 'public' && v !== 'private' && v !== 'internal') throw new Error(`visibilità del repository non leggibile (${v})`)
        if (v === 'private') return { problema: 'Il repository risulta privato (private): le prove su GitHub non girano più gratis.' }
        return { ok: `il repository è ${v}` }
    })

    if (letturePerse.length > 0) {
        problemi.push({
            chiave: 'non-letto-github',
            testo: `Non ho potuto leggere GitHub per: ${letturePerse.join(', ')}.`,
        })
    }

    return { quando: new Date(ora).toISOString(), problemi, controlli }
}

/** 0 se non ci sono problemi, 2 se ce ne sono. */
export function codiceUscita(esito) {
    return esito.problemi.length === 0 ? 0 : 2
}

async function main() {
    const urlBase = (process.env.URL_BASE || 'https://app.kidville.it').replace(/\/+$/, '')
    const esito = await giro({ urlBase })
    console.log(JSON.stringify(esito, null, 2))
    // exitCode e non exit(): così l'uscita standard si svuota tutta anche quando è un tubo.
    process.exitCode = codiceUscita(esito)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error(`il giro della mattina è caduto: ${err instanceof Error ? err.stack ?? err.message : String(err)}`)
        process.exitCode = 1
    })
}
