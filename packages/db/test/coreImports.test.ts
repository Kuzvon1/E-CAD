import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Liegt hier und nicht in core, weil die Tests von core ohne Node-Typen übersetzt werden.
describe('Produktivcode von core', () => {
  it('importiert nichts aus test-support', () => {
    const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../core/src');
    const offenders: string[] = [];
    let files = 0;
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
          if (name !== 'test-support') walk(full);
        } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
          files++;
          if (/from '[./]*\/test-support/.test(readFileSync(full, 'utf8'))) offenders.push(full);
        }
      }
    };
    walk(src);
    expect(files).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
