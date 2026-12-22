import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Un `setTimeout(() => setQualcosa(…), ms)` lasciato libero sopravvive alla schermata.
 * Nel browser è lavoro inutile; nei test scatta quando jsdom è già smontato, React cerca
 * `window` e il job Unit diventa rosso con tutti i test verdi: è successo il 05/11/2026
 * (Protocolli) e il 22/12/2026 (Come pagare).
 *
 * Il modo giusto è `useTimerSmontaggio()`. Chi tiene il timer in una variabile o in un ref,
 * per annullarlo da sé, non è toccato da questo controllo.
 */
const RADICE = path.join(process.cwd(), 'src');
const LIBERO = /(?:^|[;{}])[ \t]*(?:window\.)?setTimeout\(\(\) => (?:\{\s*)?set[A-Z]\w*\(/gm;

function sorgenti(cartella: string): string[] {
  return fs.readdirSync(cartella, { withFileTypes: true }).flatMap((v) => {
    const p = path.join(cartella, v.name);
    if (v.isDirectory()) return sorgenti(p);
    return /\.tsx?$/.test(v.name) ? [p] : [];
  });
}

const liberi = (testo: string) => [...testo.matchAll(LIBERO)].length;

describe('nessun timer che cambia lo stato resta libero', () => {
  it('il controllo riconosce le forme libere e lascia stare quelle tenute', () => {
    expect(liberi('  setTimeout(() => setToast(null), 3000);')).toBe(1);
    expect(liberi('setSalvato(true); setTimeout(() => setSalvato(false), 1600);')).toBe(1);
    expect(liberi('reload(); window.setTimeout(() => setTick(false), 1600);')).toBe(1);
    expect(liberi('  setTimeout(() => {\n    setAperta(false);\n  }, 1600);')).toBe(1);
    expect(liberi('  const t = setTimeout(() => setQ(q), 300);')).toBe(0);
    expect(liberi('  timer.current = setTimeout(() => setQ(q), 300);')).toBe(0);
    expect(liberi('  dopo(() => setToast(null), 3000);')).toBe(0);
  });

  it('in `src` non ce n’è nessuno', () => {
    const file = sorgenti(RADICE);
    expect(file.length).toBeGreaterThan(500);
    const trovati = file
      .map((p) => ({ file: path.relative(process.cwd(), p), n: liberi(fs.readFileSync(p, 'utf8')) }))
      .filter((v) => v.n > 0);
    expect(trovati, 'Usa `useTimerSmontaggio()` da `@/lib/hooks/use-timer-smontaggio`').toEqual([]);
  });
});
