import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import css from '@/components/features/teacher/StudentAttendanceRow.module.css';
import itPresenze from '../../../messages/it/teacherPresenze.json';

// «Presente!»: il puntino cade sul pulsante scelto SOLO quando il server ha confermato. Colore e
// `aria-pressed` restano quelli di prima; nessun tocco aspetta l'animazione.

// `t` STABILE, come in app. Il finto globale ne crea una nuova a ogni disegno: la schermata allora
// ricarica l'appello senza fine, e la ricarica cancellerebbe ciò che qui si vuole guardare.
vi.mock('next-intl', async () => {
  const cataloghi: Record<string, Record<string, string>> = {
    teacherPresenze: (await import('../../../messages/it/teacherPresenze.json')).default,
    teacherPrimaria: (await import('../../../messages/it/teacherPrimaria.json')).default,
  };
  const fatte = new Map<string, (chiave: string) => string>();
  const traduci = (ns: string) => {
    if (!fatte.has(ns)) fatte.set(ns, (chiave) => cataloghi[ns]?.[chiave] ?? `${ns}.${chiave}`);
    return fatte.get(ns)!;
  };
  return { useTranslations: traduci, useLocale: () => 'it' };
});
vi.mock('@/lib/logging/client', () => ({ logClient: vi.fn(), nomeErrore: () => 'Errore' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  useParams: () => ({}),
  usePathname: () => '/teacher/attendance',
}));
vi.mock('@/lib/auth/use-session-identity', () => ({
  useSessionIdentity: () => ({ userId: 'docente-0000-4000-8000-000000000001', role: 'docente', ready: true }),
}));
vi.mock('@/components/features/teacher/attendance/MonthlyAttendanceTable', () => ({ MonthlyAttendanceTable: () => null }));
vi.mock('@/lib/offline/db', () => ({}));

import TeacherAttendancePage from '@/app/(dashboard)/teacher/attendance/page';

const UNO = { id: 'aaaa1111-0000-4000-8000-000000000001', nome: 'Alunno', cognome: 'Uno' };
const DUE = { id: 'aaaa1111-0000-4000-8000-000000000002', nome: 'Alunno', cognome: 'Due' };

type Riga = { id?: string; alunno_id: string; data: string; stato: string; orario_entrata: string | null; orario_uscita: string | null; registrato_da?: string };

/** Le POST restano appese finché il test non le risolve: è l'unico modo di guardare «prima». */
let sospese: { alunno: string; rispondi: (stato: 200 | 500) => void }[];
let giaFatte: Riga[];

beforeEach(() => {
  sospese = [];
  giaFatte = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: { method?: string; body?: string }) => {
    const u = String(url);
    const ok = (dati: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => dati });
    if (u.includes('/api/educator-sections')) return ok({ sectionNames: ['TEST Infanzia'] });
    if (u.includes('/api/diary/students')) return ok([UNO, DUE]);
    if (u.includes('/api/attendance/daily') && init?.method === 'POST') {
      const inviato = JSON.parse(init.body ?? '{}') as Riga;
      return new Promise((risolvi) => {
        sospese.push({
          alunno: inviato.alunno_id,
          rispondi: (stato) =>
            risolvi(
              stato === 200
                ? { ok: true, status: 200, json: async () => ({ ...inviato, id: `rec-${inviato.alunno_id}` }) }
                : { ok: false, status: 500, json: async () => ({ error: 'no' }) },
            ),
        });
      });
    }
    if (u.includes('/api/attendance/daily')) return ok(giaFatte);
    return ok([]);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Il nome compare anche nell'avviso d'errore: la riga è quella che porta il nome.
const riga = (a: typeof UNO) =>
  screen.getAllByText(`${a.nome} ${a.cognome}`).map((e) => e.closest<HTMLElement>('.kv-appello-row')).find(Boolean)!;
const pulsante = (a: typeof UNO, nome: string) => within(riga(a)).getByRole('button', { name: new RegExp(`^${nome}$`) });
// Un array e se ne asserisce la lunghezza: passare a `expect` un NodeList, a test rosso, non finisce mai.
const puntini = () => Array.from(document.querySelectorAll<HTMLElement>(`.${css.caduta}`));
const quanti = () => puntini().length;
const rispondi = async (i: number, stato: 200 | 500) => {
  await act(async () => {
    sospese[i].rispondi(stato);
  });
};
async function apriAppello() {
  render(<TeacherAttendancePage />);
  await waitFor(() => expect(riga(DUE)).toBeInTheDocument());
}

describe('Appello: il puntino cade dopo la conferma', () => {
  it('mentre salva ci sono i tre puntini, senza rotellina; con 200 tornano i pulsanti e il puntino cade su quello scelto', async () => {
    await apriAppello();
    expect(css.caduta).toBeTruthy();
    fireEvent.click(pulsante(UNO, itPresenze.presente));

    expect(riga(UNO).querySelector('[data-attesa]')).not.toBeNull();
    expect(riga(UNO).querySelector('.animate-spin')).toBeNull();
    expect(quanti()).toBe(0);

    await rispondi(0, 200);
    const presente = pulsante(UNO, itPresenze.presente);
    expect(presente).toHaveAttribute('aria-pressed', 'true');
    expect(presente).toHaveClass('bg-kidville-green');
    expect(quanti()).toBe(1);
    expect(presente.contains(puntini()[0])).toBe(true);
    expect(puntini()[0]).toHaveAttribute('aria-hidden', 'true');
  });

  it('finita la caduta il puntino se ne va', async () => {
    await apriAppello();
    fireEvent.click(pulsante(UNO, itPresenze.presente));
    await rispondi(0, 200);
    const puntino = puntini()[0];
    fireEvent.animationEnd(puntino);
    fireEvent(puntino, new Event('webkitAnimationEnd', { bubbles: true }));
    expect(quanti()).toBe(0);
  });

  it('con 500 nessun puntino', async () => {
    await apriAppello();
    fireEvent.click(pulsante(UNO, itPresenze.presente));
    await rispondi(0, 500);
    expect(pulsante(UNO, itPresenze.presente)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(quanti()).toBe(0);
  });

  it('il bambino dopo si tocca subito; i pulsanti del primo tornano, ma senza puntino finché il server non conferma', async () => {
    await apriAppello();
    fireEvent.click(pulsante(UNO, itPresenze.presente));
    // La schermata ricorda un solo «in salvataggio»: toccando il secondo, il primo torna a mostrare i pulsanti.
    fireEvent.click(pulsante(DUE, itPresenze.assente));
    expect(pulsante(UNO, itPresenze.presente)).toHaveAttribute('aria-pressed', 'true');
    expect(quanti()).toBe(0);

    await rispondi(0, 200);
    expect(quanti()).toBe(1);
    expect(riga(UNO).contains(puntini()[0])).toBe(true);
    await rispondi(1, 200);
    expect(pulsante(DUE, itPresenze.assente)).toHaveAttribute('aria-pressed', 'true');
    expect(riga(DUE).querySelector(`.${css.caduta}`)).not.toBeNull();
  });

  it('un appello già fatto, aperto di nuovo, non anima niente', async () => {
    giaFatte = [{ id: 'rec-vecchio', alunno_id: UNO.id, data: '2026-01-01', stato: 'presente', orario_entrata: null, orario_uscita: null, registrato_da: 'docente' }];
    await apriAppello();
    await waitFor(() => expect(pulsante(UNO, itPresenze.presente)).toHaveAttribute('aria-pressed', 'true'));
    expect(quanti()).toBe(0);
  });

  it('il foglio di stile muove solo transform e opacity e rispetta «riduci movimento»', () => {
    const foglio = readFileSync('src/components/features/teacher/StudentAttendanceRow.module.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocchi = [...foglio.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]);
    expect(blocchi.length).toBe(1);
    for (const b of blocchi)
      for (const [, prop] of b.matchAll(/[{;]\s*([\w-]+)\s*:/g)) expect(['transform', 'opacity', 'animation-timing-function']).toContain(prop);
    expect(foglio).not.toMatch(/\b(forwards|both)\b/);
    expect(foglio).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/);
  });
});
