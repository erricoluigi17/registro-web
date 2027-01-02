/** Com'è andato il sollecito di un modulo: lo dice la rotta, lo traduce il semaforo dei consensi. */
export const ESITI_SOLLECITO = ['inviato', 'gia_inviato', 'gia_firmato', 'senza_account', 'notifiche_spente'] as const;

export type EsitoSollecito = (typeof ESITI_SOLLECITO)[number];
