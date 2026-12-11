-- CRM · «Non comunicare a Meta e Google» e il «No» ai cookie dato dopo l'invio (pagina /visita, 11/12/2026).
--
-- Due strade per una famiglia che non vuole che la sua visita fissata arrivi a Meta e a Google:
--  · la segreteria mette sulla scheda la spunta «Non comunicare a Meta e Google» (`non_comunicare_annunci`), quando la
--    famiglia lo chiede per telefono, su WhatsApp o per email. Vince su tutto; chi e quando sta nella storia
--    (evento `modificata`, `dati.campi = 'non_comunicare_annunci'`);
--  · la famiglia che ha inviato il modulo con «Accetto» e poi sceglie «No» nel riquadro dei cookie: la pagina manda
--    l'identificativo casuale della richiesta a `POST /api/public/visita/ritiro`, che lo cerca fra gli eventi
--    `richiesta_sito` (`dati->>'evento'`) e scrive sulla scheda un evento `modificata` del sistema. L'indice serve a
--    quella ricerca, che non conosce né la scheda né la sede.
-- Solo aggiunte: nessun vincolo ricreato, nessun tipo di evento nuovo. Idempotente. La applica l'integrazione al merge.

ALTER TABLE public.crm_schede
  ADD COLUMN IF NOT EXISTS non_comunicare_annunci boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS non_comunicare_annunci_il timestamptz NULL;

COMMENT ON COLUMN public.crm_schede.non_comunicare_annunci IS
  'CRM, pagina delle visite: la famiglia ha chiesto di non comunicare a Meta e a Google la sua visita fissata. La mette e la toglie la segreteria; vince su ogni altra scelta.';
COMMENT ON COLUMN public.crm_schede.non_comunicare_annunci_il IS
  'CRM, pagina delle visite: il primo istante in cui la spunta «non comunicare a Meta e Google» è stata messa. Nullo se è tolta.';

CREATE INDEX IF NOT EXISTS idx_crm_eventi_richiesta_sito_evento
  ON public.crm_eventi ((dati->>'evento'))
  WHERE tipo = 'richiesta_sito';
