import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/server-client';
import { requireDocente } from '@/lib/auth/require-staff';
import { assertAlunnoScrivibile } from '@/lib/auth/scope';
import { getGenitoriDiAlunniEsito } from '@/lib/anagrafiche/legami';
import { STATI_CON_CANALE_FAMIGLIA } from '@/lib/alunni/stato';
import { colonnaNuovaAssente } from '@/lib/db/colonna-assente';
import { rispostaGuastoDb, rispostaGuastoGiaRegistrato } from '@/lib/db/guasto';
import { isNotificaAbilitata } from '@/lib/notifiche/config';
import { enqueueNotifiche } from '@/lib/push/enqueue';
import { dataCivile } from '@/i18n/config';
import type { EsitoSollecito } from '@/lib/modulistica/esito-sollecito';
import { parseBody } from '@/lib/validation/http';
import { zUuid } from '@/lib/validation/common';
import { withRoute } from '@/lib/logging/with-route';
import { logEvento } from '@/lib/logging/logger';

const OPERAZIONE = 'teacher/modulistica/sollecito:POST';
const TIPO = 'modulo_sollecito';
// Con gli scaduti: la pagina parte filtrata sui soli «da compilare», e un modulo scaduto, che si
// può ancora firmare, non si vedrebbe.
const LINK = '/parent/modulistica?tab=compilare&stato=pending,expired';

const postBodySchema = z.object({ form_id: zUuid, student_id: zUuid });

const nonAssegnato = () =>
  NextResponse.json(
    { error: 'Questo modulo non è più assegnato al bambino', codice: 'SOLLECITO_MODULO_NON_ASSEGNATO' },
    { status: 404 },
  );

/**
 * La campanella del semaforo consensi: ricorda ai genitori di UN bambino un modulo da firmare.
 *
 * Passa da `enqueueNotifiche` e non da `notificaEvento`, che per contratto non riferisce i
 * guasti: qui chi ha premuto deve sapere se il sollecito è partito. La scadenza del modulo non
 * si guarda apposta, perché il genitore può firmare anche dopo.
 */
export const POST = withRoute('teacher/modulistica/sollecito:POST', async (request: NextRequest) => {
  const auth = await requireDocente(request);
  if (auth.response) return auth.response;

  const b = await parseBody(request, postBodySchema);
  if ('response' in b) return b.response;
  const { form_id: formId, student_id: alunnoId } = b.data;

  const supabase = await createAdminClient();

  // Prima il bambino: chi non può scrivere su di lui non deve sapere nemmeno se il modulo esiste.
  const fuori = await assertAlunnoScrivibile(supabase, auth.user, alunnoId);
  if (fuori) return fuori;

  const { data: alunno, error: errAlunno } = await supabase
    .from('alunni')
    .select('nome, section_id, scuola_id, classe_sezione, stato')
    .eq('id', alunnoId)
    .in('stato', [...STATI_CON_CANALE_FAMIGLIA])
    .maybeSingle();
  if (errAlunno) return rispostaGuastoDb(OPERAZIONE, 'db:alunni', errAlunno);
  if (!alunno) return nonAssegnato();

  const { data: modulo, error: errModulo } = await supabase
    .from('forms_templates')
    .select('title, target_classes, target_section_ids')
    .eq('id', formId)
    .eq('scuola_id', alunno.scuola_id)
    .maybeSingle();
  if (errModulo) return rispostaGuastoDb(OPERAZIONE, 'db:forms_templates', errModulo);
  // Il genitore vede il modulo per sezione (`parent/forms:GET`): fuori da lì il tocco sulla
  // notifica aprirebbe una pagina dove il modulo non c'è. Il nome resta per i moduli senza sezioni.
  const sezioni = (modulo?.target_section_ids ?? []) as string[];
  const destinato = sezioni.length > 0
    ? sezioni.includes(alunno.section_id)
    : ((modulo?.target_classes ?? []) as string[]).includes(alunno.classe_sezione);
  if (!modulo || !destinato) return nonAssegnato();

  const rispondi = (esito: EsitoSollecito, n = 0) => {
    logEvento('modulistica', esito === 'senza_account' ? 'warn' : 'info', {
      operazione: OPERAZIONE, esito, n, sede_id: alunno.scuola_id, utente: auth.user.id,
    });
    return NextResponse.json({ esito });
  };

  // Una risposta qualunque, non solo firmata: è la regola della pagina del genitore, dove sondaggi e
  // gradimenti si inviano senza firma e non si possono rifare.
  const { data: risposte, error: errRisposte } = await supabase
    .from('forms_submissions')
    .select('id')
    .eq('form_id', formId)
    .eq('student_id', alunnoId)
    .limit(1);
  if (errRisposte) return rispostaGuastoDb(OPERAZIONE, 'db:forms_submissions', errRisposte);
  if (risposte.length > 0) return rispondi('gia_firmato');

  if (!(await isNotificaAbilitata(supabase, TIPO, alunno.scuola_id))) return rispondi('notifiche_spente');

  // `completo` distingue «nessun genitore ha un account» da «non sono riuscito a leggerli».
  const { perAlunno, completo } = await getGenitoriDiAlunniEsito(supabase, [alunnoId]);
  if (!completo) return rispostaGuastoGiaRegistrato();
  const genitori = perAlunno.get(alunnoId) ?? [];
  if (genitori.length === 0) return rispondi('senza_account');

  // Uno al giorno per genitore, modulo e bambino. L'indice unico ferma comunque i doppioni: questa
  // lettura serve a DIRLO, perché l'accodamento risponde bene anche quando non scrive niente.
  const oggi = dataCivile();
  const chiave = (uid: string) => `${TIPO}:${formId}:${alunnoId}:${uid}:${oggi}`;
  const { data: diOggi, error: errOggi } = await supabase
    .from('notifiche')
    .select('utente_id')
    .in('chiave_dedup', genitori.map(chiave));
  if (errOggi && !colonnaNuovaAssente(errOggi)) return rispostaGuastoDb(OPERAZIONE, 'db:notifiche', errOggi);
  const giaAvvisati = new Set((diOggi ?? []).map((n) => n.utente_id as string));
  const daAvvisare = genitori.filter((uid) => !giaAvvisati.has(uid));
  if (daAvvisare.length === 0) return rispondi('gia_inviato');

  const accodata = await enqueueNotifiche(supabase, {
    utenteIds: daAvvisare,
    tipo: TIPO,
    titolo: 'Modulo da firmare',
    corpo: `Il modulo «${modulo.title}» per ${alunno.nome || 'tuo figlio'} è ancora da firmare.`,
    link: LINK,
    entitaTipo: 'forms_templates',
    entitaId: formId,
    bufferMin: 0,
    scuolaId: alunno.scuola_id,
    destinatario: 'genitore',
    chiaveDedup: chiave,
  });
  // Il perché l'ha già scritto `enqueueNotifiche`.
  if (!accodata) return rispostaGuastoGiaRegistrato('scrittura');

  return rispondi('inviato', daAvvisare.length);
});
