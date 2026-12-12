// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { indirizzoGrazie, slugDellaSede } from '@/lib/landing/richiesta'

/** Il ritorno dalla sede del database allo slug della pagina (serve alla visita fissata) e l'indirizzo di grazie. */
describe('slugDellaSede', () => {
  it.each([
    [{ id: '90000000-0000-4000-8000-000000000001', nome: 'Kidville Giugliano' }, 'giugliano'],
    [{ id: '90000000-0000-4000-8000-000000000002', nome: ' kidville aversa ' }, 'aversa'],
    [{ id: '90000000-0000-4000-8000-000000000003', nome: 'Kidville Cesa' }, 'cesa'],
    [{ id: 'e2e00000-0000-4000-8000-0000000000de', nome: 'Kidville Demo' }, 'prova'],
    [{ id: '90000000-0000-4000-8000-000000000009', nome: 'Altra scuola' }, null],
  ])('%o → %s', (sede, slug) => {
    expect(slugDellaSede(sede)).toBe(slug)
  })
})

describe('indirizzoGrazie', () => {
  it('senza prova non porta t', () => {
    expect(indirizzoGrazie('cesa', 'nido', 'abc')).toBe('/visita/grazie?sede=cesa&per=nido&r=abc')
  })
  it('con la prova aggiunge t=1, che la pagina di grazie legge', () => {
    expect(indirizzoGrazie('prova', undefined, 'abc', true)).toBe('/visita/grazie?sede=prova&r=abc&t=1')
  })
})
