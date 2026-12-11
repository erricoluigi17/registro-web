import { describe, it, expect, vi, beforeEach } from 'vitest'

// =============================================================================
// «VIVA» VUOL DIRE «NON NEL CESTINO E GIÀ USCITA» — i cinque versi di cestino.ts.
//
// Dopo la pubblicazione programmata `soloVive` esclude anche i contenuti con
// `programmata_per` valorizzata. Chi deve vederli lo dichiara con un nome nuovo
// (`viveAncheProgrammate`, `soloProgrammate`, `leggiViveAncheProgrammate`).
//
// Il degrado è a scalini perché su `42703` non si sa QUALE colonna manca: si toglie
// prima il filtro nuovo, poi anche quello del cestino. Su un errore che non è
// «colonna assente» NON si rilegge mai senza filtro: sarebbe un fail-open.
// =============================================================================

const logEvento = vi.fn()
vi.mock('@/lib/logging/logger', () => ({
    logEvento: (...a: unknown[]) => logEvento(...a),
    logErrore: vi.fn(),
    logOk: vi.fn(),
}))

const { soloVive, viveAncheProgrammate, soloProgrammate, leggiVive, leggiViveAncheProgrammate } =
    await import('@/lib/gallery/cestino')

import type { FiltroVive } from '@/lib/gallery/cestino'

type Esito = { data: { id: string }[] | null; error: { code?: string } | null }

/** Un finto builder che annota i filtri e consuma una coda di esiti (uno per costruzione). */
class FintoBuilder {
    readonly filtri: unknown[][] = []
    constructor(private readonly esito: Esito) {}
    is(c: string, v: boolean | null) { this.filtri.push(['is', c, v]); return this }
    not(c: string, o: string, v: unknown) { this.filtri.push(['not', c, o, v]); return this }
    lt(c: string, v: unknown) { this.filtri.push(['lt', c, v]); return this }
    then<A = Esito, B = never>(
        ok?: ((v: Esito) => A | PromiseLike<A>) | null,
        ko?: ((r: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
        return Promise.resolve(this.esito).then(ok, ko)
    }
}

const ok: Esito = { data: [{ id: 'a' }], error: null }
const colonnaAssente: Esito = { data: null, error: { code: '42703' } }

/** Costruisce a ogni chiamata un builder nuovo con l'esito successivo della coda. */
function coda(esiti: Esito[]) {
    const costruiti: FintoBuilder[] = []
    const costruisci = (filtro: FiltroVive) => {
        const b = new FintoBuilder(esiti[Math.min(costruiti.length, esiti.length - 1)])
        costruiti.push(b)
        return filtro(b as never) as unknown as FintoBuilder
    }
    return { costruiti, costruisci }
}

beforeEach(() => logEvento.mockClear())

describe('i tre versi che filtrano', () => {
    it('soloVive: non nel cestino E già uscita', () => {
        const b = new FintoBuilder(ok)
        soloVive(b as never)
        expect(b.filtri).toEqual([
            ['is', 'eliminato_il', null],
            ['is', 'programmata_per', null],
        ])
    })

    it('viveAncheProgrammate: solo non nel cestino (il senso di soloVive fino a oggi)', () => {
        const b = new FintoBuilder(ok)
        viveAncheProgrammate(b as never, 'motivo di prova abbastanza lungo da sembrare vero')
        expect(b.filtri).toEqual([['is', 'eliminato_il', null]])
    })

    it('soloProgrammate: non nel cestino E con la data di uscita valorizzata', () => {
        const b = new FintoBuilder(ok)
        soloProgrammate(b as never)
        expect(b.filtri).toEqual([
            ['is', 'eliminato_il', null],
            ['not', 'programmata_per', 'is', null],
        ])
    })
})

describe('leggiVive: tre scalini', () => {
    it('esito buono: una sola costruzione, con tutti e due i filtri, nessun warn', async () => {
        const { costruiti, costruisci } = coda([ok])
        const r = await leggiVive((vive) => costruisci(vive), 'prova:GET')
        expect(r).toBe(ok)
        expect(costruiti).toHaveLength(1)
        expect(costruiti[0].filtri).toEqual([
            ['is', 'eliminato_il', null],
            ['is', 'programmata_per', null],
        ])
        expect(logEvento).not.toHaveBeenCalled()
    })

    it('42703 poi buono: la seconda costruzione ha il solo filtro del cestino, e un warn', async () => {
        const { costruiti, costruisci } = coda([colonnaAssente, ok])
        const r = await leggiVive((vive) => costruisci(vive), 'prova:GET')
        expect(r).toBe(ok)
        expect(costruiti).toHaveLength(2)
        expect(costruiti[1].filtri).toEqual([['is', 'eliminato_il', null]])
        expect(logEvento).toHaveBeenCalledTimes(1)
        expect(logEvento).toHaveBeenCalledWith('galleria', 'warn', {
            operazione: 'prova:GET',
            esito: 'degrado-programmate-colonna-assente',
            error_code: '42703',
        })
    })

    it('42703 due volte poi buono: la terza costruzione è senza filtri, e due warn', async () => {
        const { costruiti, costruisci } = coda([colonnaAssente, colonnaAssente, ok])
        const r = await leggiVive((vive) => costruisci(vive), 'prova:GET')
        expect(r).toBe(ok)
        expect(costruiti).toHaveLength(3)
        expect(costruiti[2].filtri).toEqual([])
        expect(logEvento.mock.calls.map((c) => (c[2] as { esito: string }).esito)).toEqual([
            'degrado-programmate-colonna-assente',
            'degrado-cestino-colonna-assente',
        ])
    })

    it('un errore che non è «colonna assente» torna intatto, senza ripiego', async () => {
        const errore: Esito = { data: null, error: { code: '500' } }
        const { costruiti, costruisci } = coda([errore])
        const r = await leggiVive((vive) => costruisci(vive), 'prova:GET')
        expect(r).toBe(errore)
        expect(costruiti).toHaveLength(1)
        expect(logEvento).not.toHaveBeenCalled()
    })

    it('un 42501 al secondo scalino non scende al terzo: mai senza filtro per un permesso', async () => {
        const negato: Esito = { data: null, error: { code: '42501' } }
        const { costruiti, costruisci } = coda([colonnaAssente, negato])
        const r = await leggiVive((vive) => costruisci(vive), 'prova:GET')
        expect(r).toBe(negato)
        expect(costruiti).toHaveLength(2)
    })
})

describe('leggiViveAncheProgrammate: i due scalini di sempre', () => {
    const motivo = 'una docente che ha solo contenuti programmati resta della sua classe'

    it('esito buono: una costruzione col solo filtro del cestino', async () => {
        const { costruiti, costruisci } = coda([ok])
        const r = await leggiViveAncheProgrammate((vive) => costruisci(vive), 'prova:GET', motivo)
        expect(r).toBe(ok)
        expect(costruiti).toHaveLength(1)
        expect(costruiti[0].filtri).toEqual([['is', 'eliminato_il', null]])
    })

    it('42703 poi buono: la seconda costruzione è senza filtri, con il warn di oggi', async () => {
        const { costruiti, costruisci } = coda([colonnaAssente, ok])
        const r = await leggiViveAncheProgrammate((vive) => costruisci(vive), 'prova:GET', motivo)
        expect(r).toBe(ok)
        expect(costruiti).toHaveLength(2)
        expect(costruiti[1].filtri).toEqual([])
        expect(logEvento).toHaveBeenCalledWith('galleria', 'warn', {
            operazione: 'prova:GET',
            esito: 'degrado-cestino-colonna-assente',
            error_code: '42703',
        })
    })

    it('un errore diverso torna intatto, senza ripiego', async () => {
        const errore: Esito = { data: null, error: { code: '500' } }
        const { costruiti, costruisci } = coda([errore])
        const r = await leggiViveAncheProgrammate((vive) => costruisci(vive), 'prova:GET', motivo)
        expect(r).toBe(errore)
        expect(costruiti).toHaveLength(1)
    })
})
