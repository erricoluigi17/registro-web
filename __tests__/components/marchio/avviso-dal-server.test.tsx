// Un messaggio già presente quando la pagina arriva dal server: l'HTML deve combaciare, e poi l'avviso si vede.
import { afterEach, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { Avviso } from '@/components/marchio/Avviso'

let radice: Root | undefined
afterEach(() => { act(() => radice?.unmount()); document.body.innerHTML = '' })

it('si idrata senza differenze e poi compare', async () => {
  const scatola = document.createElement('div')
  const vero = globalThis.document
  vi.stubGlobal('document', undefined)
  const html = renderToString(<Avviso messaggio="Modifica salvata" tipo="fatto" />)
  vi.stubGlobal('document', vero)
  vi.unstubAllGlobals()
  // Un vicino dopo l'avviso: è così che una differenza si vede.
  scatola.innerHTML = `${html}<p>dopo</p>`
  document.body.append(scatola)
  const errori: unknown[] = []
  let alPrimoGiro: string | null = null
  const Spia = () => { alPrimoGiro ??= document.querySelector('[role="status"]')?.textContent ?? 'assente'; return <p>dopo</p> }
  await act(async () => {
    radice = hydrateRoot(scatola, <><Avviso messaggio="Modifica salvata" tipo="fatto" /><Spia /></>, { onRecoverableError: (e) => errori.push(e) })
  })
  expect(errori).toEqual([])
  expect(alPrimoGiro).toBe('assente')
  expect(document.querySelector('[role="status"]')?.textContent).toBe('Modifica salvata')
})
