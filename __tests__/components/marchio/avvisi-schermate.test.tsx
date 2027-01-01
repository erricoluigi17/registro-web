import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Gli undici punti dei messaggi a comparsa: un'operazione FALLITA deve uscire come `errore`
 * (rosso, `role="alert"`, senza spunta), e una riuscita come `fatto`.
 *
 * Il tipo si legge dall'esito dell'operazione: per questo ogni prova monta la schermata vera,
 * fa rispondere il server con un rifiuto e guarda che cosa compare. Accanto, dove costa poco,
 * il controllo positivo sullo stesso gesto.
 */

const h = vi.hoisted(() => ({
  params: '',
  id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  attivita: { showToast: null as string | null, toastType: 'errore' as string },
}));

vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Error' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.params),
  useParams: () => ({ id: h.id }),
  usePathname: () => '/admin',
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
    sedi: [{ id: SEDE, nome: 'Sede di prova' }],
    selezionate: [],
    effettive: [SEDE],
    sedeCorrente: SEDE,
    reFetchKey: SEDE,
    epocaSede: 0,
    loading: false,
    toggle: () => {},
    soloSede: () => {},
    tutte: () => {},
  };
  return { useSediAttive: () => stato, SedeNotice: () => null };
});

vi.mock('@/lib/context/admin-identity', () => ({
  useAdminIdentity: () => ({ userId: 'aaaaaaaa-1111-4111-8111-ffffffffffff', ruolo: 'admin', withUser: (u: string) => u }),
  useRuoloCockpit: () => 'admin',
}));
// Le attività: lo stato lo decide la prova, la pagina deve solo mostrarlo col tipo giusto.
vi.mock('@/components/features/teacher/tasks/useTasks', () => ({
  useTasks: () => ({
    teacherId: 'ut', tasks: [], loading: false, staff: [], students: [], classes: [], userRole: 'educator',
    userClasses: [], activeTab: 'assigned', setActiveTab: () => {}, toReviewCount: 0, updatedTaskIds: [],
    isManager: false, pendingCount: 0, currentUserName: '', showCreateModal: false, setShowCreateModal: () => {},
    editingTask: null, setEditingTask: () => {}, resolvingTask: null, resolutionNotes: '',
    setResolutionNotes: () => {}, resolvingFiles: [], setResolvingFiles: () => {}, isSavingResolution: false,
    openCompleteModal: () => {}, closeResolution: () => {}, markTaskReadLocally: () => {},
    handleTakeCharge: () => {}, handleConfirmResolution: () => {}, handleCreateTask: () => {},
    handleSaveEdit: () => {}, handleDeleteTask: () => {}, handleResolveSubtask: () => {},
    handleUpdateSubtasks: () => {}, ...h.attivita,
  }),
}));

// La scheda alunno vera è provata altrove: qui basta il suo «Salva».
vi.mock('@/components/features/admin/StudentDetailPanel', () => ({
  StudentDetailPanel: ({ onSave }: { onSave: (d: { id: string }) => void }) => (
    <button type="button" onClick={() => onSave({ id: h.id })}>salva-scheda</button>
  ),
}));

import itLocker from '../../../messages/it/parentServizi.json';
import itHome from '../../../messages/it/home.json';
import itModulistica from '../../../messages/it/adminModulistica.json';
import itAltro from '../../../messages/it/adminAltro.json';
import itAlunni from '../../../messages/it/adminStudents.json';
import itDocente from '../../../messages/it/teacherServizi.json';
import AdminCompitiPage from '@/app/(dashboard)/admin/compiti/page';
import TeacherTasksPage from '@/app/(dashboard)/teacher/tasks/page';
import AdminModulisticaPage from '@/app/(dashboard)/admin/modulistica/page';
import AdminProtocolliPage from '@/app/(dashboard)/admin/protocolli/page';
import AdminStudentsPage from '@/app/(dashboard)/admin/students/page';
import SchedaPage from '@/app/(dashboard)/admin/students/[id]/page';
import { FamilyRegistryManager } from '@/components/features/admin/FamilyRegistryManager';
import ParentLockerPage from '@/app/(dashboard)/parent/locker/page';
import ParentModulisticaPage from '@/app/(dashboard)/parent/modulistica/page';
import { LockerTodayCard } from '@/components/features/parent/home/LockerTodayCard';
import { PannelloSemaforo } from '@/components/features/teacher/PannelloSemaforo';
import { PannelloCertificatiMedici } from '@/components/features/teacher/PannelloCertificatiMedici';

type Rotta = [pezzo: string, corpo: unknown, stato?: number, metodo?: string];

/** Finto server: vince la prima rotta che combacia; tutto il resto è una lista vuota. */
function rete(...rotte: Rotta[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const metodo = init?.method ?? 'GET';
    const r = rotte.find(([pezzo, , , m]) => url.includes(pezzo) && (!m || m === metodo));
    const [, corpo, stato = 200] = r ?? ['', [] as unknown];
    return new Response(JSON.stringify(corpo), { status: stato });
  }));
}

/** Il messaggio comparso, col suo tipo: `alert` = errore, e un errore non ha mai la spunta. */
async function attendiErrore(testo?: string | RegExp) {
  // Nelle schermate con dei campi ci sono altri `role="alert"`: il comparsa si riconosce dal suo «!».
  await waitFor(() => expect(document.querySelector('[data-segnale="errore"]')).not.toBeNull(), { timeout: 2000 });
  const avviso = document.querySelector('[data-segnale="errore"]')!.closest('[role]')!;
  expect(avviso).toHaveAttribute('role', 'alert');
  if (testo) expect(avviso).toHaveTextContent(testo);
  expect(avviso.querySelector('[data-spunta]')).toBeNull();
}
async function attendiFatto(testo: string | RegExp) {
  await waitFor(() => expect(document.querySelector('[data-spunta]')).not.toBeNull(), { timeout: 2000 });
  expect(document.querySelector('[data-spunta]')!.closest('[role="status"]')).toHaveTextContent(testo);
}

beforeEach(() => {
  h.params = '';
  h.attivita = { showToast: null, toastType: 'errore' };
  rete();
});

describe.each([
  ['segreteria · compiti', AdminCompitiPage],
  ['insegnanti · attività', TeacherTasksPage],
])('%s', (_nome, Pagina) => {
  it('mostra il messaggio col tipo che dichiara il dato', async () => {
    h.attivita = { showToast: 'Creazione non riuscita', toastType: 'errore' };
    render(<Pagina />);
    await attendiErrore('Creazione non riuscita');
  });

  it('e una riuscita ha la spunta', async () => {
    h.attivita = { showToast: 'Attività creata', toastType: 'fatto' };
    render(<Pagina />);
    await attendiFatto('Attività creata');
  });
});

describe('segreteria · modulistica', () => {
  const crea = async () => {
    h.params = 'tab=moduli-genitori';
    render(<AdminModulisticaPage />);
    fireEvent.click(await screen.findByRole('button', { name: itModulistica.modNuovoModuloGenitori }));
    fireEvent.change(screen.getByPlaceholderText(itModulistica.modTitoloPlaceholder), { target: { value: 'Prova' } });
    fireEvent.click(screen.getByRole('button', { name: itModulistica.modSalvaModulo }));
  };

  it('salvataggio rifiutato → errore', async () => {
    rete(['/api/admin/forms', { error: 'no' }, 500, 'POST']);
    await crea();
    await attendiErrore(itModulistica.modToastErroreSalvataggio);
  });

  it('salvataggio riuscito → fatto', async () => {
    rete(['/api/admin/forms', {}, 200, 'POST']);
    await crea();
    await attendiFatto(itModulistica.modToastModuloCreato);
  });
});

describe('segreteria · protocolli', () => {
  it('categoria rifiutata dal server → errore', async () => {
    rete(
      ['/protocolli/categorie', { error: 'Categoria non salvata' }, 500, 'POST'],
      ['/protocolli', { data: [] }],
    );
    render(<AdminProtocolliPage />);
    fireEvent.click(await screen.findByRole('button', { name: itAltro.protBtnCategorie }));
    const campo = screen.getByPlaceholderText(itAltro.protNuovaCategoria);
    fireEvent.change(campo, { target: { value: 'Prova' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    await attendiErrore(/Categoria non salvata/);
  });
});

describe('segreteria · alunni', () => {
  const ID = 'aaaa1111-0000-4000-8000-000000000001';
  const esporta = async () => {
    rete(['/api/admin/students', [{ id: ID, nome: 'Uno', cognome: 'Prova', stato: 'iscritto', classe_sezione: 'TEST' }]]);
    h.params = 'tab=child';
    render(<AdminStudentsPage />);
    await screen.findAllByText(/Prova/, undefined, { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(itAlunni.azioneEsporta, 'i') }));
  };

  it('file non consegnato → errore', async () => {
    const crea = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error('niente file'); };
    try {
      await esporta();
      await attendiErrore(new RegExp(itAlunni.toastExportNonRiuscito));
    } finally {
      URL.createObjectURL = crea;
    }
  });
});

describe('segreteria · scheda alunno', () => {
  const apri = async () => {
    render(<SchedaPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'salva-scheda' }));
  };

  it('salvataggio rifiutato → errore', async () => {
    rete(['/api/admin/students', { error: 'no' }, 500, 'PATCH'], ['/api/admin/students/', { id: h.id }]);
    await apri();
    await attendiErrore(new RegExp(itAlunni.erroreSalvataggio));
  });

  it('salvataggio riuscito → fatto', async () => {
    rete(['/api/admin/students', {}, 200, 'PATCH'], ['/api/admin/students/', { id: h.id }]);
    await apri();
    await attendiFatto(new RegExp(itAlunni.detailPageSalvaOk));
  });

  it('salvata, ma con un avviso sulla data d’ingresso → nota, senza spunta', async () => {
    rete(['/api/admin/students', { avviso: 'data-ingresso-futura' }, 200, 'PATCH'], ['/api/admin/students/', { id: h.id }]);
    await apri();
    expect(await screen.findByRole('status')).toHaveTextContent(new RegExp(itAlunni.detailPageSalvaOk));
    expect(document.querySelector('[data-segnale="nota"]')).not.toBeNull();
    expect(document.querySelector('[data-spunta]')).toBeNull();
  });
});

describe('segreteria · anagrafica famiglia', () => {
  it('salvataggio fermato dai campi mancanti → errore', async () => {
    render(<FamilyRegistryManager />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(itAlunni.familySalvaAnagrafica, 'i') }));
    await attendiErrore(itAlunni.familyCorreggiAlunno);
  });
});

describe('genitori · armadietto', () => {
  const prendi = async () => {
    render(<ParentLockerPage />);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itLocker.lockerLaPortoBtn, 'i') }, { timeout: 4000 }));
  };
  const richiesta = { id: 'r1', alunno_id: 'a1', materiale: 'Pannolini', stato: 'aperta', livello: 'rosso', quantita_residua: 0, creato_il: '2026-08-01T08:00:00Z' };

  it('presa in carico rifiutata → errore', async () => {
    rete(['/api/locker/requests', {}, 500, 'PATCH'], ['/api/locker/requests', [richiesta]]);
    await prendi();
    await attendiErrore(itLocker.lockerToastErrSalvataggio);
  });

  it('presa in carico riuscita → fatto', async () => {
    rete(['/api/locker/requests', {}, 200, 'PATCH'], ['/api/locker/requests', [richiesta]]);
    await prendi();
    await attendiFatto(itLocker.lockerToastLaPorto);
  });
});

describe('genitori · la scorta in home', () => {
  const avvisa = async (stato: number) => {
    rete(
      ['/api/locker/inventory', [{ materiale: 'Pannolini', stock: 0 }]],
      ['/api/locker/materials', [{ nome: 'Pannolini', livello_allerta: 5, livello_emergenza: 2 }]],
      ['/api/locker/notify', {}, stato],
    );
    render(<LockerTodayCard studentId="a1" classeSezione="TEST" />);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(itHome.lockerAvvisa, 'i') }, { timeout: 4000 }));
  };

  it('avviso non partito → errore', async () => {
    await avvisa(500);
    await attendiErrore(itHome.lockerInvioFallito);
  });

  it('avviso partito → fatto', async () => {
    await avvisa(200);
    await attendiFatto(/pannolini/i);
  });
});

describe('genitori · modulistica', () => {
  it('certificato senza file → errore', async () => {
    h.params = 'tab=medici';
    rete(['/api/parent', { data: [] }]);
    const { container } = render(<ParentModulisticaPage />);
    await waitFor(() => expect(container.querySelector('input[type="file"]')).not.toBeNull(), { timeout: 4000 });
    fireEvent.submit(container.querySelector('input[type="file"]')!.closest('form')!);
    await attendiErrore(itLocker.modulisticaCaricareFile);
  });
});

describe('insegnanti · modulistica', () => {
  it('sollecito: non parte nessuna richiesta, quindi NON è un «fatto»', async () => {
    const onToast = vi.fn();
    rete(['/api/teacher/modulistica', [{ id: 'a1', nome: 'Uno', cognome: 'Prova', status: 'red' }]]);
    render(
      <PannelloSemaforo teacherId="t1" sezioni={['TEST']} sezione="TEST" moduli={[{ id: 'm1', title: 'Gita' }]} onSezione={() => {}} onToast={onToast} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: itDocente.modulisticaInviaSollecito }, { timeout: 4000 }));
    expect(onToast).toHaveBeenCalledWith(expect.any(String), 'nota');
  });

  it('certificato non validato → errore; validato → fatto', async () => {
    const certificato = { id: 'c1', status: 'inviato', data_inizio: '2026-08-01', data_fine: '2026-08-02', nome: 'Uno', cognome: 'Prova', alunni: { nome: 'Uno', cognome: 'Prova' } };
    for (const [stato, tipo] of [[500, 'errore'], [200, 'fatto']] as const) {
      const onToast = vi.fn();
      rete(
        ['/api/teacher/medical-certificates', {}, stato, 'PATCH'],
        ['/api/teacher/medical-certificates', { success: true, data: [certificato] }],
      );
      const vista = render(
        <PannelloCertificatiMedici teacherId="t1" sezioni={['TEST']} sezione="TEST" onSezione={() => {}} onToast={onToast} />,
      );
      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${itDocente.modulisticaValida}$`, 'i') }, { timeout: 4000 }));
      // La finestra di validazione: il suo «Valida» è l'ultimo in pagina.
      const conferme = await screen.findAllByRole('button', { name: new RegExp(`^${itDocente.modulisticaValida}$`, 'i') });
      fireEvent.click(conferme[conferme.length - 1]);
      await waitFor(() => expect(onToast).toHaveBeenCalledWith(expect.any(String), tipo));
      vista.unmount();
    }
  });
});
