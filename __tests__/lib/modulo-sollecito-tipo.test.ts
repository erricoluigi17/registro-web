import { describe, it, expect } from 'vitest'
import it_ from '../../messages/it/etichette.json'
import en from '../../messages/en/etichette.json'
import { TIPI_NOTIFICA, tipoCanonico } from '@/lib/notifiche/tipi'

/** Il sollecito a mano ha un interruttore suo: quello del promemoria automatico dice altro. */
describe('tipo di notifica «modulo_sollecito»', () => {
  it('è una notifica per i genitori e non è un alias', () => {
    expect(TIPI_NOTIFICA.modulo_sollecito?.gruppo).toBe('genitore')
    expect(tipoCanonico('modulo_sollecito')).toBe('modulo_sollecito')
  })

  it.each([['it', it_], ['en', en]])('ha etichetta e descrizione in %s', (_lingua, testi) => {
    const t = testi as Record<string, string>
    expect(t.notifica_modulo_sollecito_label).toBeTruthy()
    expect(t.notifica_modulo_sollecito_desc).toBeTruthy()
  })
})
