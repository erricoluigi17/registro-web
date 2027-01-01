import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * L'elenco che entra: in ogni schermata del piano, al primo caricamento le righe stanno dentro un
 * contenitore con la classe d'entrata, e sulle stesse righe non c'è più la dissolvenza di
 * `framer-motion` (mai due movimenti insieme). Che dopo 1 s la classe sparisca e non torni lo prova
 * `use-entrata.test.tsx`.
 */

const h = vi.hoisted(() => ({ params: '', tasks: [] as unknown[] }));

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.params),
  useParams: () => ({}),
  usePathname: () => '/parent',
}));
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: 'aaaaaaaa-1111-4111-8111-ffffffffffff', role: 'admin', ready: true }),
}));
vi.mock('@/lib/auth/use-parent-identity', () => ({
  useParentIdentity: () => ({
    parentId: 'aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb',
    studentId: 'aaaaaaaa-1111-4111-8111-cccccccccccc',
    ready: true,
  }),
}));
vi.mock('@/lib/context/sede-context', () => {
  const SEDE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
  const stato = {
    sedi: [{ id: SEDE, nome: 'Sede di prova' }], selezionate: [], effettive: [SEDE], sedeCorrente: SEDE,
    reFetchKey: SEDE, epocaSede: 0, loading: false, toggle: () => {}, soloSede: () => {}, tutte: () => {},
  };
  return { useSediAttive: () => stato, SedeNotice: () => null };
});
vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'aaaaaaaa-1111-4111-8111-ffffffffffff', ruolo: 'admin', withUser: (u: string) => u }),
  useRuoloCockpit: () => 'admin',
}));
vi.mock('@/components/features/teacher/tasks/useTasks', async (originale) => ({
  ...(await originale<Record<string, unknown>>()),
  useTasks: () => ({
    teacherId: 'ut', tasks: h.tasks, loading: false, staff: [], students: [], classes: [], userRole: 'educator',
    userClasses: [], activeTab: 'assigned', setActiveTab: () => {}, toReviewCount: 0, updatedTaskIds: [],
    isManager: false, pendingCount: 0, currentUserName: '', showCreateModal: false, setShowCreateModal: () => {},
    editingTask: null, setEditingTask: () => {}, resolvingTask: null, resolutionNotes: '', showToast: null,
    toastType: 'nota', setResolutionNotes: () => {}, resolvingFiles: [], setResolvingFiles: () => {},
    isSavingResolution: false, openCompleteModal: () => {}, closeResolution: () => {}, markTaskReadLocally: () => {},
    handleTakeCharge: () => {}, handleConfirmResolution: () => {}, handleCreateTask: () => {},
    handleSaveEdit: () => {}, handleDeleteTask: () => {}, handleResolveSubtask: () => {}, handleUpdateSubtasks: () => {},
  }),
}));

import ParentAvvisiPage from '@/app/(dashboard)/parent/avvisi/page';
import TeacherAvvisiPage from '@/app/(dashboard)/teacher/avvisi/page';
import AdminAvvisiPage from '@/app/(dashboard)/admin/avvisi/page';
import ParentCompitiPage from '@/app/(dashboard)/parent/compiti/page';
import ParentNotePage from '@/app/(dashboard)/parent/primaria/note/page';
import { NewsFeedList } from '@/components/features/news/NewsFeedList';
import ParentModulisticaPage from '@/app/(dashboard)/parent/modulistica/page';
import AdminStudentsPage from '@/app/(dashboard)/admin/students/page';
import TeacherTasksPage from '@/app/(dashboard)/teacher/tasks/page';
import AdminCompitiPage from '@/app/(dashboard)/admin/compiti/page';

type Rotta = [pezzo: string, corpo: unknown];

/** Finto server: vince la prima rotta che combacia; tutto il resto è una lista vuota. */
function rete(...rotte: Rotta[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const r = rotte.find(([pezzo]) => url.includes(pezzo));
    return new Response(JSON.stringify(r ? r[1] : []), { status: 200 });
  }));
}

/** La riga che porta `testo` sta in un contenitore con la classe d'entrata, e nessuna dissolvenza le si somma. */
async function entra(testo: string | RegExp) {
  const trovati = await screen.findAllByText(testo, undefined, { timeout: 4000 });
  for (const el of trovati) {
    const contenitore = el.closest('[class*="_entra_"]');
    expect(contenitore, `«${testo}» non sta in un elenco che entra`).not.toBeNull();
    for (let n: Element | null = el; n && n !== contenitore; n = n.parentElement) {
      expect((n as HTMLElement).style.opacity).toBe('');
      expect((n as HTMLElement).style.transform).toBe('');
    }
  }
}

const ADESSO = new Date().toISOString();
const avviso = {
  id: 'avv-1', author_id: 'x', titolo: 'Avviso di prova', contenuto: 'Testo.', tipo: 'presa_visione',
  target_scope: 'classe', target_classes: [], scadenza: null, attachment_url: null, created_at: ADESSO,
  author: { first_name: 'Nome', last_name: 'Cognome', role: 'segreteria' },
  stats: { letti: 0, adesioni_si: 0, adesioni_no: 0 }, figli: [],
};
const attivita = {
  id: 't1', author_id: 'x', assigned_to: 'ut', target_class: null, target_role: null, target_scope: 'single',
  titolo: 'Attività di prova', status: 'todo', priority: 'low', category: 'altro', deadline: null, student_id: null,
  resolved_by: null, resolution_notes: null, resolved_at: null, created_at: ADESSO,
};

beforeEach(() => {
  h.params = '';
  h.tasks = [];
  window.localStorage.clear();
  rete();
});

describe('l’elenco che entra', () => {
  it('avvisi dei genitori', async () => {
    rete(['/api/avvisi', [avviso]]);
    render(<ParentAvvisiPage />);
    await entra('Avviso di prova');
  });

  it('avvisi degli insegnanti', async () => {
    rete(['/api/avvisi', [avviso]]);
    render(<TeacherAvvisiPage />);
    await entra('Avviso di prova');
  });

  it('avvisi della segreteria', async () => {
    rete(['/api/avvisi', [avviso]]);
    render(<AdminAvvisiPage />);
    await entra('Avviso di prova');
  });

  it('compiti dei genitori', async () => {
    const lezione = {
      id: 'l1', data: ADESSO.slice(0, 10), ora_lezione: 1, materia: 'Materia di prova', argomento: null,
      compiti: 'Esercizio di prova', allegati: [], individualizzate: [],
    };
    rete(['/api/parent/primaria', { success: true, data: { schoolType: 'primaria', child: null, lezioni: [lezione] } }]);
    render(<ParentCompitiPage />);
    await entra('Esercizio di prova');
  });

  it('note dei genitori', async () => {
    const nota = { id: 'n1', categoria: 'didattica', testo: 'Nota di prova', richiede_firma: false, firmata_il: null, creato_il: ADESSO };
    rete(['/api/parent/primaria/note', { success: true, data: [nota] }]);
    render(<ParentNotePage />);
    await entra('Nota di prova');
  });

  it('notizie', async () => {
    const post = {
      id: 'p1', tipo: 'articolo', titolo: 'Notizia di prova', contenuto_testo: '', pubblicata_il: ADESSO,
      categoria_id: null, pinned: false, copertina_url: null,
    };
    rete(['/api/news/feed', [post]]);
    render(<NewsFeedList parentId="g1" studentId="a1" />);
    await entra('Notizia di prova');
  });

  it('modulistica dei genitori: moduli da compilare', async () => {
    const modulo = {
      form_id: 'f1', title: 'Modulo di prova', description: '', form_type: 'gradimento', fields: [], expiration_date: null,
      student: { id: 'a1', nome: 'Uno', cognome: 'Prova', classe_sezione: 'TEST' }, status: 'pending',
    };
    rete(['/api/parent/forms', [modulo]]);
    render(<ParentModulisticaPage />);
    await entra('Modulo di prova');
  });

  it('modulistica dei genitori: firmati', async () => {
    h.params = 'tab=archivio';
    rete(['/api/parent/submissions', [{ id: 's1', forms_templates: { title: 'Firmato di prova' }, alunni: { nome: 'Uno', cognome: 'Prova' }, created_at: ADESSO }]]);
    render(<ParentModulisticaPage />);
    await entra('Firmato di prova');
  });

  it('modulistica dei genitori: certificati medici', async () => {
    h.params = 'tab=medici';
    rete(['/api/parent/medical-certificates', { success: true, data: [{ id: 'c1', fileName: 'prova.pdf', alunno: { nome: 'Uno' }, creato_il: ADESSO, giorni_coperti: [] }] }]);
    render(<ParentModulisticaPage />);
    await entra(/prova\.pdf/);
  });

  it('alunni della segreteria', async () => {
    rete(['/api/admin/students?elenco=frequentanti', [{ id: 'a1', nome: 'Uno', cognome: 'Provetta', classe_sezione: 'TEST', stato: 'iscritto' }]]);
    render(<AdminStudentsPage />);
    await entra('Provetta Uno');
  });

  it('attività degli insegnanti', async () => {
    h.tasks = [attivita];
    render(<TeacherTasksPage />);
    await entra('Attività di prova');
  });

  it('compiti della segreteria', async () => {
    h.tasks = [attivita];
    render(<AdminCompitiPage />);
    await entra('Attività di prova');
  });
});
