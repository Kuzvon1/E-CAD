import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * M10 T8b: Die Freigabesperre sitzt im `DocumentAdapter`. Diese Prüfung am Quelltext schlägt an, sobald ein
 * neuer Weg am Adapter vorbei das Projekt ändert.
 */

describe('Keine Wege am Bearbeitungsschutz vorbei', () => {
  const root = join(import.meta.dirname, '../renderer');
  const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit/.test(f))
    .map((f) => ({ file: f.replaceAll('\\', '/'), text: readFileSync(join(root, f), 'utf8') }));
  const using = (pattern: RegExp): string[] =>
    sources.filter((s) => pattern.test(s.text)).map((s) => s.file);

  it('nur der DocumentAdapter erzeugt den Editor und schickt Änderungen an Main', () => {
    expect(using(/createDocumentEditor\(/)).toEqual(['document/DocumentAdapter.ts']);
    expect(using(/\.applyChanges\(\{/)).toEqual(['document/DocumentAdapter.ts']);
  });

  it('Projektname und -beschreibung ändert nur App.tsx, und nur nach der Prüfung', () => {
    expect(using(/project\.updateInfo\(/)).toEqual(['App.tsx']);
    const app = sources.find((s) => s.file === 'App.tsx')?.text ?? '';
    expect(app.indexOf('checkProjectInfoChange(')).toBeGreaterThan(0);
    expect(app.indexOf('checkProjectInfoChange(')).toBeLessThan(app.indexOf('project.updateInfo('));
  });
});
