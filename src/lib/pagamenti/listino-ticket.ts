/**
 * Il listino dei ticket mensa di UNA sede, e quanto si paga per una quantità di ticket.
 *
 * Il listino è `admin_settings.ticket_pacchetti`, una riga per sede: `[{ label, pezzi, costo }]`.
 *
 *   · `costo` è il prezzo dell'INTERA voce, mai di un pasto: «TICKET MENSA, 20 pezzi, 60 €».
 *     Prenderlo per un prezzo unitario è l'errore che ha accreditato 1 ticket per 60 €.
 *   · la voce con `pezzi = 1` è il TICKET SINGOLO. Non ha una colonna sua: così il prezzo del
 *     singolo non ha richiesto nessuna modifica al database.
 *
 * Qui si PROPONE e basta (decisione del titolare, 15/12/2026): l'importo resta correggibile
 * dalla segreteria e il server non rifiuta una vendita perché è diverso dal listino.
 *
 * I conti si fanno in centesimi interi: 3 × 0,10 in virgola mobile fa 0,30000000000000004.
 */

export interface VoceListino { label: string; pezzi: number; costo: number }

/** Il nome con cui si SALVA la voce da un pezzo: è un dato della sede, non un testo da tradurre. */
export const ETICHETTA_SINGOLO = 'Ticket singolo'

/** I limiti di una voce: li usano il modulo delle impostazioni e il controllo del server. */
export const PEZZI_MASSIMI = 1000
export const COSTO_MASSIMO = 100_000

export interface Proposta {
  /** Importo totale in euro. */
  totale: number
  /** I pacchetti interi usati, dal più grande. */
  pacchetti: { label: string; pezzi: number; volte: number }[]
  /** Quanti ticket restano al prezzo del singolo. */
  singoli: number
}

const centesimi = (euro: number) => Math.round(euro * 100)

/** Numero scritto nel JSON. `null`, `''` e assente NON sono zero: sono un prezzo che manca. */
const numero = (v: unknown): number => (v === null || v === undefined || v === '' ? Number.NaN : Number(v))

/**
 * Il JSON salvato, ridotto alle voci usabili: pezzi interi da 1 in su e un costo che c'è.
 * Il singolo viene per primo; i pacchetti restano nell'ordine in cui la sede li ha scritti.
 */
export function leggiListino(grezzo: unknown): VoceListino[] {
  if (!Array.isArray(grezzo)) return []
  const voci = grezzo.flatMap((v): VoceListino[] => {
    if (!v || typeof v !== 'object') return []
    const r = v as { label?: unknown; pezzi?: unknown; costo?: unknown }
    const pezzi = numero(r.pezzi)
    const costo = numero(r.costo)
    if (!Number.isInteger(pezzi) || pezzi < 1 || !Number.isFinite(costo) || costo < 0) return []
    return [{ label: typeof r.label === 'string' ? r.label : '', pezzi, costo }]
  })
  return [...voci.filter((v) => v.pezzi === 1), ...voci.filter((v) => v.pezzi > 1)]
}

/**
 * L'importo di listino per `quantita` ticket: prima i pacchetti interi, dal più grande, poi i
 * singoli per quello che resta. `null` se il listino non copre quella quantità (nessuna voce, o
 * un avanzo senza il prezzo del singolo): in quel caso l'importo si scrive a mano.
 */
export function proponiImporto(listino: VoceListino[], quantita: number): Proposta | null {
  if (!Number.isInteger(quantita) || quantita < 1) return null
  const singolo = listino.find((v) => v.pezzi === 1)
  // A parità di pezzi vince il meno caro.
  const pacchetti = listino.filter((v) => v.pezzi > 1).sort((a, b) => b.pezzi - a.pezzi || a.costo - b.costo)

  let resto = quantita
  let totale = 0
  const usati: Proposta['pacchetti'] = []
  for (const p of pacchetti) {
    const volte = Math.floor(resto / p.pezzi)
    if (volte === 0) continue
    usati.push({ label: p.label, pezzi: p.pezzi, volte })
    totale += volte * centesimi(p.costo)
    resto -= volte * p.pezzi
  }
  if (resto > 0) {
    if (!singolo) return null
    totale += resto * centesimi(singolo.costo)
  }
  return { totale: totale / 100, pacchetti: usati, singoli: resto }
}

/**
 * Che importo scrivere quando si tocca QUELLA voce: `null` se è già ciò che il listino propone.
 * Due voci possono avere gli stessi pezzi («20 pasti» a 60 €, «20 pasti fratelli» a 50 €): la
 * proposta prende la meno cara, ma chi ha toccato la prima vuole il prezzo della prima.
 */
export function importoDellaVoce(listino: VoceListino[], voce: VoceListino): string | null {
  return proponiImporto(listino, voce.pezzi)?.totale === voce.costo ? null : String(voce.costo)
}

/**
 * Una quantità MAGGIORE che costa uguale o meno, se c'è: con 4 € il singolo e 60 € il pacchetto
 * da 20, chi ne compra 18 pagherebbe 72 €. Si dice alla segreteria, l'importo non cambia da solo.
 */
export function quantitaConveniente(
  listino: VoceListino[],
  quantita: number,
): { quantita: number; totale: number } | null {
  const attuale = proponiImporto(listino, quantita)
  if (!attuale) return null
  let migliore: { quantita: number; totale: number } | null = null
  for (const p of listino) {
    if (p.pezzi <= 1) continue
    const q = Math.ceil(quantita / p.pezzi) * p.pezzi
    if (q <= quantita) continue
    const altra = proponiImporto(listino, q)
    if (!altra || altra.totale > attuale.totale) continue
    if (!migliore || altra.totale < migliore.totale) migliore = { quantita: q, totale: altra.totale }
  }
  return migliore
}

/**
 * Il costo di UN ticket per la riga «quantità × costo unitario» di «Componi il pagamento».
 * `''` quando non esiste al centesimo (21 ticket = 64 €) o manca la proposta: il server ammette
 * due decimali, e un costo arrotondato darebbe una riga che non quadra col bonifico.
 */
export function costoUnitarioProposto(listino: VoceListino[], quantita: number): string {
  const p = proponiImporto(listino, quantita)
  if (!p) return ''
  const tot = centesimi(p.totale)
  if (tot <= 0 || tot % quantita !== 0) return ''
  return String(tot / quantita / 100)
}
