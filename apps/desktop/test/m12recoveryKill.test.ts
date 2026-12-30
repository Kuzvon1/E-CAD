/**
 * M12 T1 Abnahme 4: Der Prozess wird nach N bestätigten Änderungen hart beendet; `recover` liefert genau den
 * bestätigten Stand, Änderungsmerkmal, Pfad und ausstehende Sicherung.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjectStore } from '@ecad/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../src/main/logging/logger';
import { bundleForNode } from './fakes/bundleForNode';
import { value } from './m10qaApp';

declare const process: { execPath: string };

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'kill' });
let dir = '';
let script = '';
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-kill-'));
  script = await bundleForNode(
    new URL('./fakes/crashChild.ts', import.meta.url),
    dir,
    'crashChild.mjs',
  );
}, 120_000);
afterAll(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Startet den Prozess und beendet ihn hart, sobald `changes` Änderungen bestätigt sind. */
function runAndKill(workDir: string, file: string, changes: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, workDir, file], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let errors = '';
    let confirmed = 0;
    child.stderr.on('data', (chunk: unknown) => (errors += String(chunk)));
    child.stdout.on('data', (chunk: unknown) => {
      out += String(chunk);
      confirmed = Number(out.slice(0, out.lastIndexOf('\n')).split('\n').pop());
      if (confirmed >= changes) child.kill('SIGKILL');
    });
    child.on('error', reject);
    child.on('close', () => {
      if (confirmed >= changes) resolve(confirmed);
      else reject(new Error(errors));
    });
  });
}

describe('Wiederherstellung nach hartem Abbruch', () => {
  it.each([
    ['aktueller Stand', 'schema-v13.ecad', 1, null],
    ['aktueller Stand', 'schema-v13.ecad', 40, null],
    ['migriert', 'schema-v9.ecad', 25, 9],
    ['migriert', 'schema-v12.ecad', 25, 12],
  ])(
    '%s (%s), Abbruch nach %i Änderungen',
    async (_name, fixture, changes, backupFrom) => {
      const root = mkdtempSync(join(dir, 'run-'));
      const file = join(root, 'P.ecad');
      await copyFile(
        new URL(`../../../packages/db/test/fixtures/${fixture}`, import.meta.url),
        file,
      );
      const original = await readFile(file);
      const workDir = join(root, 'work');
      const confirmed = await runAndKill(workDir, file, changes);

      const store = createProjectStore({ workDir, appVersion: '0', logger });
      const found = value(await store.listRecoverable());
      expect(found).toMatchObject([{ filePath: file }]);
      const session = value(await store.recover(found[0]?.sessionId ?? ''));
      try {
        expect(session.isDirty()).toBe(true);
        expect(session.getFilePath()).toBe(file);
        const snapshot = value(await session.loadDocument());
        const keys = snapshot.properties.filter((p) => /^k\d+$/.test(p.key));
        // Höchstens die noch nicht gemeldete letzte Änderung kommt dazu, nie eine halbe.
        expect(keys.length).toBeGreaterThanOrEqual(confirmed);
        expect(snapshot.pages.some((p) => p.title === `t${String(keys.length)}`)).toBe(true);
        for (let i = 1; i <= confirmed; i++) {
          expect(keys.some((p) => p.key === `k${String(i)}`)).toBe(true);
        }
        expect(await readFile(file)).toEqual(original);
        const saved = value(await session.save());
        if (backupFrom === null) expect(saved.backupPath).toBeNull();
        else {
          expect(saved.backupPath).toContain(`.v${String(backupFrom)}-backup`);
          expect(await readFile(saved.backupPath ?? '')).toEqual(original);
        }
      } finally {
        await session.close();
      }
    },
    60_000,
  );
});
