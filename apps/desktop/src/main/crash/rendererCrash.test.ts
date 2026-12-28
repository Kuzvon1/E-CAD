import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { listCrashDumps, pruneCrashDumps } from './crashDumps';
import { createRendererCrashHandler } from './rendererCrash';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'test' });

function setup(reload = true) {
  let time = 1_000_000;
  const deps = {
    dialogs: {
      confirmReload: vi.fn(() => Promise.resolve(reload)),
      showRepeatedCrash: vi.fn(() => Promise.resolve()),
    },
    reload: vi.fn(),
    exit: vi.fn(),
    logger,
    now: () => time,
  };
  const handle = createRendererCrashHandler(deps);
  const crash = async (after = 0, reason = 'crashed') => {
    time += after;
    handle(reason);
    await new Promise((done) => setTimeout(done, 0));
  };
  return { deps, crash };
}

describe('Absturz des Fensters', () => {
  it('bietet Neuladen an; der dritte Absturz binnen einer Minute beendet ohne Angebot', async () => {
    const { deps, crash } = setup();
    await crash();
    await crash(10_000);
    expect(deps.reload).toHaveBeenCalledTimes(2);
    await crash(10_000);
    expect(deps.dialogs.confirmReload).toHaveBeenCalledTimes(2);
    expect(deps.dialogs.showRepeatedCrash).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });

  it('zählt nur die letzte Minute; „Beenden“ beendet', async () => {
    const later = setup();
    await later.crash();
    await later.crash(61_000);
    await later.crash(61_000);
    expect(later.deps.reload).toHaveBeenCalledTimes(3);
    const quit = setup(false);
    await quit.crash(0, 'clean-exit');
    expect(quit.deps.dialogs.confirmReload).not.toHaveBeenCalled();
    await quit.crash();
    expect(quit.deps.exit).toHaveBeenCalledTimes(1);
    expect(quit.deps.reload).not.toHaveBeenCalled();
  });
});

describe('Absturzabbilder', () => {
  it('behält die fünf jüngsten und fasst andere Dateien nicht an', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-dmp-'));
    mkdirSync(join(dir, 'reports'));
    for (let i = 0; i < 8; i++) {
      const path = join(dir, 'reports', `${String(i)}.dmp`);
      writeFileSync(path, 'x'.repeat(i + 1));
      utimesSync(path, 1_000 + i, 1_000 + i);
    }
    writeFileSync(join(dir, 'reports', 'metadata'), 'x');
    pruneCrashDumps(dir, logger);
    expect(listCrashDumps(dir).map((dump) => dump.bytes)).toEqual([8, 7, 6, 5, 4]);
    expect(readdirSync(join(dir, 'reports'))).toContain('metadata');
    expect(listCrashDumps(join(dir, 'fehlt'))).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});
