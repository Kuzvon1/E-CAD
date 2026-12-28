/**
 * Testgerüst für die M10-Szenarien ohne Oberfläche: der echte Weg aus Main (ProjectController, db,
 * Worker-Aufgaben) und der Bearbeitungsschutz des Renderers, ohne Fenster.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDocumentEditor,
  createDocumentState,
  latestRevision,
  ok,
  revisionCommands,
} from '@ecad/core';
import type {
  ArchivedStateInfo,
  Command,
  DocumentEditor,
  DocumentState,
  EcadResult,
  IoWorkerClient,
  ProjectInfo,
  ProjectJsonContent,
  Revision,
} from '@ecad/core/contracts';
import { createSequentialIdGenerator } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { createLogger, createMemorySink } from '../src/main/logging/logger';
import { ProjectController, type Dialogs } from '../src/main/project/ProjectController';
import { createRevisionStates } from '../src/main/quality/revisionStates';
import { guardEditor } from '../src/renderer/document/editGuard';
import { releasePages, type ReleasePages } from '../src/renderer/quality/revisionLogic';
import { createInlineIoClient } from './fakes/inlineIoClient';

export function value<T>(result: EcadResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

export const reasonOf = (result: EcadResult<unknown>): unknown =>
  result.ok ? 'ok' : result.error.params?.['reason'];

export function createApp(options: { readonly io?: IoWorkerClient } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m10qa-'));
  const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'qa' });
  let path = join(dir, 'P.ecad');
  const dialogs: Dialogs = {
    confirmUnsaved: () => Promise.resolve('discard' as const),
    confirmOverwriteExternal: () => Promise.resolve(true),
    pickOpenPath: () => Promise.resolve(path),
    pickSavePath: () => Promise.resolve(path),
    pickTemplatePath: () => Promise.resolve(null),
    showError: () => Promise.resolve(),
  };
  const controller = new ProjectController({
    store: createProjectStore({ workDir: join(dir, 'work'), appVersion: '0', logger }),
    dialogs,
    // Wie in der App: Vor Speichern und Stand kommen alle Änderungen des Renderers an.
    flush: async () => {
      await queue;
    },
    logger,
    defaultProjectName: () => 'Neu',
    onStateChanged: () => undefined,
  });
  const io = options.io ?? createInlineIoClient();
  const states = createRevisionStates({ controller, io });
  const ids = createSequentialIdGenerator(`m10qa-${dir.slice(-6)}`);
  let editor: DocumentEditor | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const failures: unknown[] = [];

  const current = (): DocumentEditor => {
    if (editor === null) throw new Error('no document');
    return editor;
  };

  /** Wie der Renderer nach „Öffnen“: Schnappschuss laden, Editor darüber, Änderungen an Main. */
  async function load(): Promise<DocumentState> {
    const snapshot = value(await controller.getSnapshot());
    const next = guardEditor(
      createDocumentEditor(value(createDocumentState(snapshot)), { generateId: ids }),
      () => undefined,
    );
    next.onCommitted(({ changeSet }) => {
      queue = queue.then(async () => {
        const applied = await controller.applyChanges({
          sessionId: snapshot.sessionId,
          baseRevision: controller.getRevision() ?? 0,
          changeSet,
        });
        if (!applied.ok) failures.push(applied.error);
      });
    });
    editor = next;
    return next.getState();
  }

  async function flush(): Promise<void> {
    await queue;
    if (failures.length > 0) throw new Error(JSON.stringify(failures));
  }

  function run(command: Command) {
    return value(current().execute(command));
  }

  const loadStateContent = async (checksum: string): Promise<EcadResult<ProjectJsonContent>> => {
    const wire = await states.load(checksum);
    return wire.ok ? ok(JSON.parse(wire.value.contentJson) as ProjectJsonContent) : wire;
  };

  /** Projektangaben, wie sie der Renderer vom Main kennt. */
  const projectInfo = async (): Promise<ProjectInfo | null> => {
    const project = value(await controller.getState());
    return project.status === 'open' ? project.info : null;
  };

  const lastRevision = (): Revision => {
    const found = latestRevision(current().getState());
    if (found === null) throw new Error('no revision');
    return found;
  };

  /** Freigabe wie im Fenster „Revisionen“: beginnen, Stand ablegen, Seitenliste, freigeben. */
  async function release(
    label: string,
  ): Promise<{ readonly info: ArchivedStateInfo; readonly pages: ReleasePages }> {
    const state = current().getState();
    const open = latestRevision(state);
    if (open === null || open.status === 'released') {
      run(
        revisionCommands.openRevision({
          label,
          description: `Anlass ${label} – geändert`,
          createdBy: 'Jürgen Öz',
          createdOn: '2026-12-01',
        }),
      );
    }
    const pages = await releasePages(
      { loadState: ({ checksum }) => loadStateContent(checksum) },
      current().getState(),
      lastRevision(),
      await projectInfo(),
    );
    // Wie der Dialog: Die Seitenliste steht vor dem Ablegen des neuen Stands fest.
    await flush();
    const info = value(await states.archive(controller.getRevision() ?? -1));
    run(
      revisionCommands.releaseRevision(lastRevision().id, {
        releasedBy: 'Zoë',
        releasedOn: '2026-12-02',
        pages: pages.pages,
        stateChecksum: info.checksum,
      }),
    );
    await flush();
    return { info, pages };
  }

  return {
    dir,
    controller,
    io,
    states,
    get editor() {
      return current();
    },
    get state() {
      return current().getState();
    },
    get path() {
      return path;
    },
    set path(next: string) {
      path = next;
    },
    load,
    flush,
    run,
    release,
    lastRevision,
    projectInfo,
    loadStateContent,
    async newProject(name = 'Förderanlage Süd') {
      value(await controller.newProject({ name }));
      return load();
    },
    async open() {
      value(await controller.open());
      return load();
    },
    async save() {
      await flush();
      value(await controller.save());
    },
    async saveAs() {
      await flush();
      value(await controller.saveAs());
    },
    async close() {
      await flush();
      value(await controller.close());
      editor = null;
    },
    async dispose() {
      await queue;
      await controller.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

export type App = ReturnType<typeof createApp>;
