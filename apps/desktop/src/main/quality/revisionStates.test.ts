import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ok } from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  type ArchivedStateWire,
  type ProjectJsonContent,
} from '@ecad/core/contracts';
import { buildEveryKindDocument } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryProjectStore } from '../../../test/fakes/InMemoryProjectStore';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { ProjectController, type Dialogs } from '../project/ProjectController';
import { packContent } from '../worker/stateArchive';
import { createRevisionStates } from './revisionStates';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'q' });

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-states-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function setup(store = createProjectStore({ workDir: dir, appVersion: '0', logger })) {
  const target = join(dir, 'P.ecad');
  const dialogs = {
    confirmUnsaved: vi.fn(() => Promise.resolve('discard' as const)),
    confirmOverwriteExternal: vi.fn(() => Promise.resolve(true)),
    pickOpenPath: vi.fn(() => Promise.resolve(target)),
    pickSavePath: vi.fn(() => Promise.resolve(target)),
    pickTemplatePath: vi.fn(() => Promise.resolve(null)),
    showError: vi.fn(() => Promise.resolve()),
  } satisfies Dialogs;
  const flush = vi.fn(() => Promise.resolve());
  const controller = new ProjectController({
    store,
    dialogs,
    flush,
    logger,
    defaultProjectName: () => 'Neu',
    onStateChanged: () => undefined,
  });
  const io = createInlineIoClient();
  return { controller, io, states: createRevisionStates({ controller, io }), flush, dialogs };
}

const load = () =>
  Promise.resolve(ok({ name: 'P', description: '', snapshot: buildEveryKindDocument() }));

const parse = (wire: ArchivedStateWire) => JSON.parse(wire.contentJson) as ProjectJsonContent;

const value = <T>(result: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value as T;
};

describe('Stände ablegen und laden', () => {
  it('ablegen, speichern, neu öffnen, laden, löschen', async () => {
    const { controller, states, flush } = setup();
    value(await controller.importContent(load));
    const revision = controller.getRevision() ?? -1;
    flush.mockClear();
    const info = value(await states.archive(revision));
    expect(flush).toHaveBeenCalled();
    expect(info.documentVersion).toBe(ProjectJsonDocumentVersion);
    // Ein zweites Mal: derselbe Stand, dieselbe Beschreibung.
    expect(value(await states.archive(revision))).toEqual(info);
    expect(value(await controller.listArchivedStates())).toEqual([info]);

    const content = parse(value(await states.load(info.checksum)));
    expect(content.name).toBe('P');
    expect(content.snapshot.revisions).toEqual([]);
    const current = value(await controller.getSnapshot());
    expect(content.snapshot.pageObjects).toEqual(current.pageObjects);

    value(await controller.save());
    value(await controller.close());
    // Ein Stand ohne Verweis wird beim Öffnen entfernt (db, ADR 0060).
    value(await controller.open());
    expect(value(await controller.listArchivedStates())).toEqual([]);
    expect(await states.load(info.checksum)).toMatchObject({
      ok: false,
      error: { params: { reason: 'stateMissing' } },
    });
    await controller.requestQuit();
  });

  it('veraltete Revision: nichts wird abgelegt, auch wenn sie sich beim Packen ändert', async () => {
    const { controller, states, io } = setup();
    value(await controller.importContent(load));
    const revision = controller.getRevision() ?? -1;
    const conflict = { ok: false, error: { code: 'REVISION_CONFLICT' } };
    expect(await states.archive(revision + 1)).toMatchObject(conflict);
    expect(await states.archive(revision - 1)).toMatchObject(conflict);

    const snapshot = value(await controller.getSnapshot());
    const [page] = snapshot.pages;
    if (page === undefined) throw new Error('no page');
    const run = io.run.bind(io);
    let change: ReturnType<typeof controller.applyChanges> | undefined;
    let applied = false;
    vi.spyOn(io, 'run').mockImplementationOnce(async (task, input) => {
      // Die Änderung trifft während des Packens ein; die Sitzung hält sie bis zum Ende an.
      change = controller.applyChanges({
        sessionId: snapshot.sessionId,
        baseRevision: snapshot.revision,
        changeSet: {
          changes: [{ kind: 'page', id: page.id, before: page, after: { ...page, title: 'Neu' } }],
        },
      });
      void change.then(() => {
        applied = true;
      });
      await new Promise((done) => setTimeout(done, 20));
      expect(applied).toBe(false);
      return run(task, input);
    });
    expect(await states.archive(revision)).toMatchObject(conflict);
    // Nie ein gemischter Stand und nie eine verlorene Änderung.
    expect(await change).toMatchObject({ ok: true });
    expect(value(await controller.listArchivedStates())).toEqual([]);
    await controller.requestQuit();
  });

  it('ohne Projekt und mit unbekannter Prüfsumme', async () => {
    const { controller, states } = setup();
    const none = { ok: false, error: { code: 'NO_PROJECT_OPEN' } };
    expect(await states.archive(0)).toMatchObject(none);
    expect(await states.load('0'.repeat(64))).toMatchObject(none);
    expect(await controller.listArchivedStates()).toMatchObject(none);
  });

  it('der Speicher-Fake bildet die Stände nach', async () => {
    const { controller, states, io } = setup(
      new InMemoryProjectStore({ currentSchemaVersion: 10 }),
    );
    value(await controller.newProject({ name: 'F' }));
    // Der Fake hat keine Arbeitskopie zum Lesen: Packen wie im Worker, aber aus vorgegebenem Inhalt.
    vi.spyOn(io, 'run').mockImplementationOnce(async () => {
      const content = value(await load());
      return packContent({
        documentVersion: ProjectJsonDocumentVersion,
        content: { ...content, name: 'F' },
      });
    });
    const info = value(await states.archive(0));
    expect(parse(value(await states.load(info.checksum))).name).toBe('F');
    value(await controller.save());
    value(await controller.close());
    value(await controller.open());
    expect(value(await controller.listArchivedStates())).toEqual([info]);
    await controller.requestQuit();
  });
});
