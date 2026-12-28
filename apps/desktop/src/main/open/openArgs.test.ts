import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createOpenQueue, projectPathFromArgv } from './openArgs';

const dir = mkdtempSync(join(tmpdir(), 'ecad-args-'));
writeFileSync(join(dir, 'a.ecad'), 'x');
writeFileSync(join(dir, 'B.ECAD'), 'x');
writeFileSync(join(dir, 'a.txt'), 'x');
mkdirSync(join(dir, 'ordner.ecad'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('projectPathFromArgv', () => {
  it('nimmt den ersten vorhandenen Pfad mit Endung .ecad, auch relativ', () => {
    const argv = ['app.exe', '--flag', '.', 'fehlt.ecad', 'a.ecad', 'B.ECAD'];
    expect(projectPathFromArgv(argv, dir)).toBe(join(dir, 'a.ecad'));
    expect(projectPathFromArgv(['app.exe', join(dir, 'B.ECAD')], '/')).toBe(join(dir, 'B.ECAD'));
  });

  it.each([
    [['app.exe']],
    [['app.exe', 'a.txt']],
    [['app.exe', 'fehlt.ecad']],
    [['app.exe', 'ordner.ecad']],
    [['app.exe', `--self-test=${join(dir, 'a.ecad')}`, '-a.ecad']],
    // argv[0] ist das Programm selbst.
    [[join(dir, 'a.ecad')]],
  ])('übergeht %j', (argv) => {
    expect(projectPathFromArgv(argv, dir)).toBeNull();
  });
});

describe('createOpenQueue', () => {
  it('hält Pfade bis zum Start und öffnet nacheinander, auch nach einem Fehler', async () => {
    const onError = vi.fn();
    const queue = createOpenQueue(onError);
    const seen: string[] = [];
    queue.add('1');
    queue.add(null);
    queue.start(async (path) => {
      seen.push(`start ${path}`);
      await new Promise((done) => setTimeout(done, 1));
      seen.push(`ende ${path}`);
      if (path === '1') throw new Error('x');
    });
    queue.add('2');
    await vi.waitFor(() => {
      expect(seen).toEqual(['start 1', 'ende 1', 'start 2', 'ende 2']);
    });
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
