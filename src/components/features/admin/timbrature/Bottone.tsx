import { Btn } from '@/components/ui/Btn'
import { cx } from '@/lib/ui/cx'

/**
 * Il pulsante di questa pagina: almeno 44 px di altezza (area di tocco, vale anche per `size="sm"`) e testo che va a capo
 * invece di uscire dal pulsante: a 375 px «Non comunicato» e «Inserisci a mano» stanno in una colonna.
 * Lock: `__tests__/architecture/admin-timbrature-area-di-tocco.test.ts`.
 */
export function Bottone({ className, ...rest }: React.ComponentProps<typeof Btn>) {
  return <Btn className={cx('!h-auto min-h-[44px] !whitespace-normal !px-3 py-2 text-center leading-tight', className)} {...rest} />
}
