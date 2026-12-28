/* eslint-disable @typescript-eslint/unbound-method -- vi.fn()-Mocks */
/**
 * Wiederherstellung und Öffnen aus der Aufrufzeile gegen den echten Store: Der Arbeitsordner einer offenen Sitzung
 * wird kopiert, wie ihn ein Absturz hinterlässt (ohne offene Dateigriffe).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { cp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EcadResult, ProjectState } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { ProjectController, type Dialogs } from '../project/ProjectController';
import { offerRecovery, type RecoveryChoice, type RecoveryDialogs } from './recoveryFlow';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'test' });
const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function value<T>(result: EcadResult<T>): T {
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

/** Gespeicherte Datei plus eine abgestürzte Sitzung mit ungespeicherter Umbenennung. */
async function crashed() {
  const root = mkdtempSync(join(tmpdir(), 'ecad-rec-'));
  dirs.push(root);
  const workDir = join(root, 'working');
  const liveDir = join(root, 'live');
  const file = join(root, 'P.ecad');
  const dead = createProjectStore({ workDir: liveDir, appVersion: '0', logger });
  const session = value(await dead.createNew({ name: 'Alt' }));
  value(await session.saveAs(file));
  value(await session.updateInfo({ name: 'Neu' }));
  await cp(liveDir, workDir, { recursive: true });
  await session.close();

  const store = createProjectStore({ workDir, appVersion: '0', logger });
  const dialogs: Dialogs = {
    confirmUnsaved: vi.fn<Dialogs['confirmUnsaved']>(() => Promise.resolve('cancel')),
    confirmOverwriteExternal: () => Promise.resolve(false),
    pickOpenPath: () => Promise.resolve(null),
    pickSavePath: () => Promise.resolve(null),
    pickTemplatePath: () => Promise.resolve(null),
    showError: vi.fn(() => Promise.resolve()),
  };
  const states: ProjectState[] = [];
  const controller = new ProjectController({
    store,
    dialogs,
    logger,
    defaultProjectName: () => 'x',
    onStateChanged: (state) => states.push(state),
  });
  closers.push(() => {
    vi.mocked(dialogs.confirmUnsaved).mockResolvedValue('discard');
    return controller.requestQuit();
  });
  const run = (choices: readonly RecoveryChoice[], confirm = false) => {
    const queue = [...choices];
    const recovery: RecoveryDialogs = {
      confirmRecover: vi.fn<RecoveryDialogs['confirmRecover']>(() =>
        Promise.resolve(queue.shift() ?? 'later'),
      ),
      confirmDiscard: vi.fn(() => Promise.resolve(confirm)),
      showRecoveryFailed: vi.fn(() => Promise.resolve()),
    };
    return {
      recovery,
      done: offerRecovery({
        store,
        recover: (id) => controller.recover(id),
        dialogs: recovery,
        workDir,
        logger,
      }),
    };
  };
  return { file, workDir, store, controller, dialogs, states, run };
}

describe('offerRecovery', () => {
  it('„Später“ lässt alles liegen und öffnet nichts', async () => {
    const t = await crashed();
    const before = await readdir(t.workDir);
    const { recovery, done } = t.run(['later']);
    await done;
    expect(recovery.confirmRecover).toHaveBeenCalledTimes(1);
    expect(await readdir(t.workDir)).toEqual(before);
    expect(value(await t.store.listRecoverable())).toHaveLength(1);
    expect(value(await t.controller.getState()).status).toBe('none');
  });

  it('Verwerfen ohne Bestätigung löscht nichts, mit Bestätigung die Kopie', async () => {
    const t = await crashed();
    await t.run(['discard'], false).done;
    expect(value(await t.store.listRecoverable())).toHaveLength(1);
    await t.run(['discard'], true).done;
    expect(value(await t.store.listRecoverable())).toHaveLength(0);
  });

  it('Wiederherstellen: geändert, Datei unverändert; danach Öffnen derselben Datei ohne Rückfrage', async () => {
    const t = await crashed();
    const original = await readFile(t.file);
    await t.run(['recover']).done;
    expect(t.states.at(-1)).toMatchObject({
      status: 'open',
      isDirty: true,
      filePath: t.file,
      info: { name: 'Neu' },
    });
    expect(await readFile(t.file)).toEqual(original);
    // Doppelklick auf dieselbe Datei nach dem Absturz: der wiederhergestellte Stand bleibt.
    value(await t.controller.openPath(t.file));
    expect(t.dialogs.confirmUnsaved).not.toHaveBeenCalled();
    expect(value(await t.controller.getState())).toMatchObject({ info: { name: 'Neu' } });
    value(await t.controller.save());
    expect(await readFile(t.file)).not.toEqual(original);
  });

  it('Öffnen einer anderen Datei mit ungespeicherten Änderungen fragt; Abbrechen behält den Stand', async () => {
    const t = await crashed();
    await t.run(['recover']).done;
    const result = await t.controller.openPath(join(t.workDir, '..', 'andere.ecad'));
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(t.dialogs.confirmUnsaved).toHaveBeenCalledWith('Neu');
    expect(value(await t.controller.getState())).toMatchObject({ isDirty: true });
  });

  it('nennt bei beschädigter Kopie den Ordner und lässt sie liegen', async () => {
    const t = await crashed();
    const found = value(await t.store.listRecoverable());
    const store = {
      listRecoverable: () => Promise.resolve({ ok: true as const, value: found }),
      discardRecoverable: t.store.discardRecoverable.bind(t.store),
    };
    const showRecoveryFailed = vi.fn(() => Promise.resolve());
    await offerRecovery({
      store,
      recover: () =>
        Promise.resolve({
          ok: false,
          error: { code: 'FILE_CORRUPT', messageKey: 'errors.FILE_CORRUPT' },
        }),
      dialogs: {
        confirmRecover: () => Promise.resolve('recover'),
        confirmDiscard: () => Promise.resolve(false),
        showRecoveryFailed,
      },
      workDir: t.workDir,
      logger,
    });
    expect(showRecoveryFailed).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'FILE_CORRUPT' }),
      t.workDir,
    );
    expect(value(await t.store.listRecoverable())).toHaveLength(1);
  });
});
