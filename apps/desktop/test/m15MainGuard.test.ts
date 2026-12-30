/** Wächter (M15 T5, Abnahme 3): Nur `main/printing/backend.ts` gibt etwas an Drucker oder Druckdatei. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = resolve(import.meta.dirname, '../src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Jede Fundstelle als `datei: aufruf`. */
function calls(pattern: RegExp): string[] {
  return sources(src).flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(pattern)].map(
      (match) => `${relative(src, path).replaceAll('\\', '/')}: ${match[0]}`,
    ),
  );
}

describe('Druckweg', () => {
  it('kein weiterer Aufruf von .print(', () => {
    expect(calls(/[\w()]+\??\.print\??\.?\(/g).sort()).toEqual([
      'main/printing/backend.ts: contents.print(',
      // Der Auftrag ruft nur den ersetzbaren `PrintBackend`.
      'main/printing/printJobs.ts: backend().print(',
      // Handbuchfenster: druckt das Kapitel (ADR 0092).
      'renderer/manual/ManualView.tsx: window.print(',
      'renderer/manual/ManualView.tsx: window.print(',
    ]);
  });

  it('printToPDF nur im Druckweg', () => {
    expect(calls(/\.printToPDF\(/g)).toEqual(['main/printing/backend.ts: .printToPDF(']);
  });

  it('das Druckfenster hat weder Preload noch Skript', () => {
    const backend = readFileSync(join(src, 'main/printing/backend.ts'), 'utf8');
    expect(backend).toContain('javascript: false');
    expect(backend).toContain('show: false');
    expect(backend).not.toMatch(/preload:|ipcMain/);
  });
});
