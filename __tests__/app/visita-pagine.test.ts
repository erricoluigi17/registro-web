import { describe, expect, it } from 'vitest'
import * as visita from '@/app/visita/route'
import * as grazie from '@/app/visita/grazie/route'
import * as informativa from '@/app/visita/privacy/route'

/**
 * Le due pagine sono Route Handler statici: Next le rende una volta alla build e le serve uguali a tutti. Qui si
 * prova quello che il telefono riceve: HTML, mai indicizzato, e lo stesso contenuto a ogni richiesta (niente che
 * dipenda da chi chiede: sede ed età le legge lo script del browser dal link).
 */
const chiedi = (h: typeof visita.GET, percorso: string) => h(new Request('https://app.invalid' + percorso))

describe.each([
  { nome: '/visita', modulo: visita, cerca: 'Richiedi informazioni' },
  { nome: '/visita/grazie', modulo: grazie, cerca: 'Vi scriviamo su WhatsApp' },
  { nome: '/visita/privacy', modulo: informativa, cerca: 'La visita fissata' },
])('pagina $nome', ({ nome, modulo, cerca }) => {
  it('è statica', () => {
    expect(modulo.dynamic).toBe('force-static')
  })

  it('risponde 200 in HTML, senza indicizzazione', async () => {
    const r = await chiedi(modulo.GET, nome)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(r.headers.get('x-robots-tag')).toBe('noindex')
    const html = await r.text()
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain(cerca)
  })

  it('i parametri del link non cambiano la risposta del server', async () => {
    const a = await (await chiedi(modulo.GET, nome)).text()
    const b = await (await chiedi(modulo.GET, nome + '?sede=cesa&per=nido&nome=<script>')).text()
    expect(b).toBe(a)
  })
})
