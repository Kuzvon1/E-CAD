import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');

/** Fehlt eins, lädt Node beim Start den TypeScript-Quelltext und die Anwendung geht nicht auf. */
it('jedes Workspace-Paket, das der Main-Prozess benutzt, kommt ins Bundle', () => {
  const main = join(root, 'src/main');
  const used = new Set(
    readdirSync(main, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .flatMap((f) => [
        ...readFileSync(join(main, f), 'utf8').matchAll(/(?:from|import\() ?'(@ecad\/[a-z]+)/g),
      ])
      .map((m) => m[1]),
  );
  const config = readFileSync(join(root, 'electron.vite.config.ts'), 'utf8');
  const bundled = /workspacePackages = \[([^\]]*)\]/.exec(config)?.[1] ?? '';
  expect(used.size).toBeGreaterThan(3);
  expect([...used].filter((name) => !bundled.includes(`'${name ?? ''}'`))).toEqual([]);
});
