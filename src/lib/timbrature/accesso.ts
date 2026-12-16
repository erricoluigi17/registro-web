import type { RegoleSede } from './dati'

/**
 * Chi vede il quadro mensile di una sede e riceve l'avviso del mattino: il responsabile indicato nelle
 * regole di QUELLA sede. Nessun ruolo basta da solo (anche la direzione deve essere indicata): il quadro dei
 * ritardi di una persona non è per tutti.
 */
export function eResponsabile(regole: RegoleSede, utenteId: string): boolean {
  return regole.responsabileId !== null && regole.responsabileId === utenteId
}
