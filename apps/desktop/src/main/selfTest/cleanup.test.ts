import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { removeOldSelfTestDirs } from './cleanup';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'test' });
const temp = mkdtempSync(join(tmpdir(), 'ecad-cleanup-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

function folder(name: string, files: Record<string, string>, ageHours = 5): string {
  const dir = join(temp, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const time = (Date.now() - ageHours * 3_600_000) / 1000;
  utimesSync(dir, time, time);
  return dir;
}

describe('removeOldSelfTestDirs', () => {
  it('löscht nur alte, sicher erkennbar eigene Ordner', () => {
    const own = folder('ecad-self-test-aaaaaa', { 'self-test.ecad': 'x', 'GPUCache/data_0': 'x' });
    const byLog = folder('ecad-self-test-bbbbbb', {
      'logs/ecad-2026-12-01.log':
        '{"message":"app starting","context":{"userDataDir":"C:\\\\t\\\\ecad-self-test-bbbbbb"}}\n',
      Preferences: '{}',
    });
    const kept = [
      folder('ecad-self-test-cccccc', { 'self-test.ecad': 'x' }, 0),
      folder('ecad-self-test-dddddd', { 'self-test.ecad': 'x', 'meine-datei.txt': 'x' }),
      folder('ecad-self-test-eeeeee', { Preferences: '{}' }),
      folder('ecad-self-test-ffffff', {
        'logs/ecad-2026-12-01.log': '{"message":"app starting","context":{}}\n',
      }),
      folder('ecad-self-test-zu-lang', { 'self-test.ecad': 'x' }),
      folder('ecad-e2e-aaaaaa', { 'self-test.ecad': 'x' }),
    ];
    expect(removeOldSelfTestDirs(temp, logger).sort()).toEqual([
      'ecad-self-test-aaaaaa',
      'ecad-self-test-bbbbbb',
    ]);
    expect(existsSync(own)).toBe(false);
    expect(existsSync(byLog)).toBe(false);
    for (const dir of kept) expect(existsSync(dir), dir).toBe(true);
    expect(removeOldSelfTestDirs(join(temp, 'fehlt'), logger)).toEqual([]);
  });
});
