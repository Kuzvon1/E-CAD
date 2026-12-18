import { ecadError } from '@ecad/core';
import type { EcadError, ProjectState } from '@ecad/core/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryProjectStore } from '../../../test/fakes/InMemoryProjectStore';
import { createLogger, createMemorySink } from '../logging/logger';
import { ProjectController, type Dialogs, type UnsavedChoice } from './ProjectController';

interface Script {
  unsaved: UnsavedChoice[];
  overwrite: boolean[];
  openPath: (string | null)[];
  templatePath: (string | null)[];
  savePath: (string | null)[];
}

function setup(options: { schemaVersion?: number; showErrorThrows?: boolean } = {}) {
  const store = new InMemoryProjectStore(
    options.schemaVersion === undefined ? {} : { currentSchemaVersion: options.schemaVersion },
  );
  const script: Script = {
    unsaved: [],
    overwrite: [],
    openPath: [],
    templatePath: [],
    savePath: [],
  };
  const calls = {
    unsaved: [] as string[],
    overwrite: [] as string[],
    errors: [] as EcadError[],
    suggested: [] as string[],
  };
  const states: ProjectState[] = [];
  const dialogs: Dialogs = {
    confirmUnsaved: (name) => {
      calls.unsaved.push(name);
      return Promise.resolve(script.unsaved.shift() ?? 'cancel');
    },
    confirmOverwriteExternal: (name) => {
      calls.overwrite.push(name);
      return Promise.resolve(script.overwrite.shift() ?? false);
    },
    pickOpenPath: () => Promise.resolve(script.openPath.shift() ?? null),
    pickTemplatePath: () => Promise.resolve(script.templatePath.shift() ?? null),
    pickSavePath: (suggested) => {
      calls.suggested.push(suggested);
      return Promise.resolve(script.savePath.shift() ?? null);
    },
    showError: (error) => {
      calls.errors.push(error);
      return options.showErrorThrows === true
        ? Promise.reject(new Error('dialog failed'))
        : Promise.resolve();
    },
  };
  const sink = createMemorySink();
  const events: string[] = [];
  const resets: unknown[] = [];
  const controller = new ProjectController({
    store,
    dialogs,
    flush: () => {
      events.push('flush');
      return Promise.resolve();
    },
    onSessionChanged: (e) => {
      events.push('reset');
      resets.push(e);
    },
    logger: createLogger({ sink, minLevel: 'debug', scope: 'test' }),
    defaultProjectName: () => 'Neues Projekt',
    onStateChanged: (s) => states.push(s),
  });
  return { store, script, calls, states, controller, sink, events, resets };
}

async function openState(c: ProjectController) {
  const r = await c.getState();
  if (!r.ok || r.value.status !== 'open') throw new Error('expected open project');
  return r.value;
}

let t: ReturnType<typeof setup>;
beforeEach(() => {
  t = setup();
});

describe('Neu', () => {
  it('legt ein Projekt mit Standardnamen an und meldet den Zustand', async () => {
    const r = await t.controller.newProject();
    expect(r.ok).toBe(true);
    const s = await openState(t.controller);
    expect(s).toMatchObject({
      info: { name: 'Neues Projekt' },
      filePath: null,
      fileName: null,
      isDirty: false,
    });
    expect(t.states).toHaveLength(1);
  });

  it('übernimmt einen angegebenen Namen', async () => {
    await t.controller.newProject({ name: 'Anlage' });
    expect((await openState(t.controller)).info.name).toBe('Anlage');
  });

  it('fragt bei Dirty: Abbrechen behält das alte Projekt', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('cancel');
    const r = await t.controller.newProject({ name: 'B' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(t.calls.unsaved).toEqual(['A2']);
    expect((await openState(t.controller)).info.name).toBe('A2');
    expect(t.calls.errors).toEqual([]);
  });

  it('Nicht speichern verwirft und schließt die alte Sitzung', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('discard');
    expect((await t.controller.newProject({ name: 'B' })).ok).toBe(true);
    expect((await openState(t.controller)).info.name).toBe('B');
    expect(t.store.sessions[0]?.closed).toBe(true);
    expect(t.store.disk.size).toBe(0);
  });

  it('Speichern ohne Pfad führt über Speichern unter, danach neues Projekt', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'Anlage 1' });
    t.script.unsaved.push('save');
    t.script.savePath.push('C:\\p\\anlage');
    expect((await t.controller.newProject({ name: 'B' })).ok).toBe(true);
    expect(t.calls.suggested).toEqual(['Anlage 1.ecad']);
    expect(t.store.disk.has('C:\\p\\anlage.ecad')).toBe(true);
    expect((await openState(t.controller)).info.name).toBe('B');
  });

  it('Abbruch im Speichern-unter-Dialog bricht auch Neu ab', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('save');
    t.script.savePath.push(null);
    const r = await t.controller.newProject({ name: 'B' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await openState(t.controller)).info.name).toBe('A2');
  });

  it('Fehler beim Speichern bricht ab und zeigt einen Fehlerdialog', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('save');
    t.script.savePath.push('C:\\x.ecad');
    t.store.failNextSaveWith = ecadError('SAVE_FAILED');
    const r = await t.controller.newProject({ name: 'B' });
    expect(r).toMatchObject({ ok: false, error: { code: 'SAVE_FAILED' } });
    expect(t.calls.errors.map((e) => e.code)).toEqual(['SAVE_FAILED']);
    expect((await openState(t.controller)).info.name).toBe('A2');
  });

  it('keine Rückfrage ohne Änderungen', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.newProject({ name: 'B' });
    expect(t.calls.unsaved).toEqual([]);
  });
});

describe('Speichern', () => {
  it('ohne Pfad verhält sich wie Speichern unter und setzt Dirty zurück', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'B' });
    t.script.savePath.push('C:\\p\\b');
    expect((await t.controller.save()).ok).toBe(true);
    expect(await openState(t.controller)).toMatchObject({ isDirty: false, fileName: 'b.ecad' });
  });

  it('mit Pfad speichert direkt ohne Dialog', async () => {
    await t.controller.newProject({ name: 'A' });
    t.script.savePath.push('C:\\p\\a.ecad');
    await t.controller.saveAs();
    await t.controller.updateInfo({ name: 'A2' });
    expect((await t.controller.save()).ok).toBe(true);
    expect(t.calls.suggested).toHaveLength(1);
    expect((await openState(t.controller)).isDirty).toBe(false);
  });

  it('ohne Projekt: NO_PROJECT_OPEN mit Fehlerdialog', async () => {
    const r = await t.controller.save();
    expect(r).toMatchObject({ ok: false, error: { code: 'NO_PROJECT_OPEN' } });
    expect(t.calls.errors).toHaveLength(1);
  });

  it('Abbruch im Speichern-unter-Dialog ist kein Fehler', async () => {
    await t.controller.newProject({ name: 'A' });
    t.script.savePath.push(null);
    const r = await t.controller.saveAs();
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(t.calls.errors).toEqual([]);
  });

  async function savedProject() {
    await t.controller.newProject({ name: 'A' });
    t.script.savePath.push('C:\\p\\a.ecad');
    await t.controller.saveAs();
    await t.controller.updateInfo({ name: 'A2' });
    t.store.touchExternally('C:\\p\\a.ecad');
  }

  it('FILE_CHANGED_EXTERNALLY: Überschreiben bestätigt → gespeichert', async () => {
    await savedProject();
    t.script.overwrite.push(true);
    expect((await t.controller.save()).ok).toBe(true);
    expect(t.calls.overwrite).toEqual(['a.ecad']);
    expect((await openState(t.controller)).isDirty).toBe(false);
  });

  it('FILE_CHANGED_EXTERNALLY: Überschreiben abgelehnt → CANCELLED, weiter dirty', async () => {
    await savedProject();
    t.script.overwrite.push(false);
    const r = await t.controller.save();
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await openState(t.controller)).isDirty).toBe(true);
    expect(t.calls.errors).toEqual([]);
  });
});

describe('Öffnen', () => {
  it('öffnet eine Datei und meldet Migration', async () => {
    const m = setup({ schemaVersion: 3 });
    m.store.seed('C:\\old.ecad', 'Altprojekt', 1);
    m.script.openPath.push('C:\\old.ecad');
    expect((await m.controller.open()).ok).toBe(true);
    const s = await openState(m.controller);
    expect(s.lastMigration).toMatchObject({ fromVersion: 1, toVersion: 3 });
    expect(s).toMatchObject({ fileName: 'old.ecad', isDirty: false, schemaVersion: 3 });
  });

  it('Abbruch im Öffnen-Dialog lässt das Projekt unverändert', async () => {
    await t.controller.newProject({ name: 'A' });
    t.script.openPath.push(null);
    expect(await t.controller.open()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await openState(t.controller)).info.name).toBe('A');
  });

  it('Fehler beim Öffnen zeigt Dialog und behält das aktuelle Projekt', async () => {
    await t.controller.newProject({ name: 'A' });
    t.script.openPath.push('C:\\missing.ecad');
    expect(await t.controller.open()).toMatchObject({
      ok: false,
      error: { code: 'FILE_NOT_FOUND' },
    });
    expect(t.calls.errors.map((e) => e.code)).toEqual(['FILE_NOT_FOUND']);
    expect((await openState(t.controller)).info.name).toBe('A');
  });

  it('SCHEMA_TOO_NEW trägt Parameter für die Anzeige', async () => {
    t.store.seed('C:\\new.ecad', 'N', 9);
    t.script.openPath.push('C:\\new.ecad');
    await t.controller.open();
    expect(t.calls.errors[0]).toMatchObject({
      code: 'SCHEMA_TOO_NEW',
      params: { fileVersion: 9, appVersion: 1 },
    });
  });

  it('fragt bei Dirty vor dem Öffnen-Dialog', async () => {
    t.store.seed('C:\\x.ecad', 'X');
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('discard');
    t.script.openPath.push('C:\\x.ecad');
    expect((await t.controller.open()).ok).toBe(true);
    expect((await openState(t.controller)).info.name).toBe('X');
  });
});

describe('Schließen und Beenden', () => {
  it('Schließen ergibt Zustand none und schließt die Sitzung', async () => {
    await t.controller.newProject({ name: 'A' });
    const r = await t.controller.close();
    expect(r).toEqual({ ok: true, value: { status: 'none' } });
    expect(t.store.sessions[0]?.closed).toBe(true);
  });

  it('Beenden ohne Projekt ist erlaubt', async () => {
    expect(await t.controller.requestQuit()).toBe(true);
  });

  it('Beenden mit Dirty: Abbrechen → false, Nicht speichern → true', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('cancel');
    expect(await t.controller.requestQuit()).toBe(false);
    expect(t.store.sessions[0]?.closed).toBe(false);
    t.script.unsaved.push('discard');
    expect(await t.controller.requestQuit()).toBe(true);
    expect(t.store.sessions[0]?.closed).toBe(true);
  });

  it('Beenden mit Speichern: gespeichert, dann erlaubt', async () => {
    await t.controller.newProject({ name: 'A' });
    await t.controller.updateInfo({ name: 'A2' });
    t.script.unsaved.push('save');
    t.script.savePath.push('C:\\q.ecad');
    expect(await t.controller.requestQuit()).toBe(true);
    expect(t.store.disk.has('C:\\q.ecad')).toBe(true);
  });
});

describe('Robustheit', () => {
  it('serialisiert parallele Aktionen', async () => {
    const results = await Promise.all([
      t.controller.newProject({ name: 'A' }),
      t.controller.updateInfo({ name: 'B' }),
      t.controller.getState(),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await openState(t.controller)).info.name).toBe('B');
  });

  it('Validierungsfehler des Stores werden gemeldet', async () => {
    await t.controller.newProject({ name: 'A' });
    const r = await t.controller.updateInfo({ name: '   ' });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(t.calls.errors).toHaveLength(1);
  });

  it('Ausnahmen werden zu INTERNAL und geloggt', async () => {
    const original = t.store.createNew.bind(t.store);
    t.store.createNew = () => {
      throw new Error('kaputt');
    };
    const r = await t.controller.newProject();
    expect(r).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(t.sink.records.some((x) => x.level === 'error')).toBe(true);
    t.store.createNew = original;
    expect((await t.controller.newProject()).ok).toBe(true);
  });

  it('Fehlerdialog, der selbst wirft, bricht nichts ab', async () => {
    const m = setup({ showErrorThrows: true });
    await m.controller.newProject({ name: 'A' });
    const r = await m.controller.updateInfo({ name: ' ' });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(m.sink.records.some((x) => x.message === 'error dialog failed')).toBe(true);
    expect((await m.controller.getState()).ok).toBe(true);
  });
});

describe('Dokument (M1)', () => {
  it('meldet neue Sitzungen per Reset und liefert den Schnappschuss', async () => {
    await t.controller.newProject({ name: 'A' });
    expect(t.resets).toEqual([{ sessionId: 'session-1', revision: 0 }]);
    const snapshot = await t.controller.getSnapshot();
    expect(snapshot).toMatchObject({ ok: true, value: { sessionId: 'session-1', revision: 0 } });
    await t.controller.close();
    expect(t.resets.at(-1)).toBeNull();
    expect(await t.controller.getSnapshot()).toMatchObject({
      ok: false,
      error: { code: 'NO_PROJECT_OPEN' },
    });
  });

  it('applyChanges schreibt, setzt dirty und meldet den Zustand genau einmal', async () => {
    await t.controller.newProject({ name: 'A' });
    const before = t.states.length;
    const request = { sessionId: 'session-1', baseRevision: 0, changeSet: { changes: [] } };
    expect(await t.controller.applyChanges(request)).toEqual({ ok: true, value: { revision: 1 } });
    expect(t.states.length).toBe(before + 1);
    expect(t.states.at(-1)).toMatchObject({ isDirty: true });
    await t.controller.applyChanges({ ...request, baseRevision: 1 });
    expect(t.states.length).toBe(before + 1);
  });

  it('lehnt fremde Sitzung und falsche Revision ab, ohne Dialog', async () => {
    await t.controller.newProject({ name: 'A' });
    const base = { baseRevision: 0, changeSet: { changes: [] } };
    expect(await t.controller.applyChanges({ sessionId: 'andere', ...base })).toMatchObject({
      ok: false,
      error: { code: 'REVISION_CONFLICT' },
    });
    expect(
      await t.controller.applyChanges({ sessionId: 'session-1', ...base, baseRevision: 5 }),
    ).toMatchObject({ ok: false, error: { code: 'REVISION_CONFLICT' } });
    expect(t.calls.errors).toHaveLength(0);
  });

  it('Flush läuft vor Speichern, Speichern unter, Schließen, Neu und Öffnen', async () => {
    await t.controller.newProject({ name: 'A' });
    t.events.length = 0;
    t.script.savePath.push('C:/x/a.ecad');
    await t.controller.saveAs();
    expect(t.events).toEqual(['flush']);
    t.events.length = 0;
    await t.controller.save();
    expect(t.events).toEqual(['flush']);
    t.events.length = 0;
    await t.controller.newProject({ name: 'B' });
    expect(t.events).toEqual(['flush', 'reset']);
    t.events.length = 0;
    await t.controller.close();
    expect(t.events).toEqual(['flush', 'reset']);
    t.events.length = 0;
    await t.controller.newProject({ name: 'C' });
    expect(t.events).toEqual(['reset']);
  });

  it('Neu aus Vorlage: Dialog, neue Sitzung ohne Pfad, Abbruch ändert nichts', async () => {
    t.store.seed('C:/v/vorlage.ecad', 'Vorlage');
    await t.controller.newProject({ name: 'A' });
    expect((await t.controller.newFromTemplate()).ok).toBe(false); // kein Pfad im Skript → Abbruch
    expect((await openState(t.controller)).info.name).toBe('A');
    t.script.templatePath.push('C:/v/vorlage.ecad');
    const r = await t.controller.newFromTemplate();
    expect(r.ok).toBe(true);
    const s = await openState(t.controller);
    expect(s).toMatchObject({ info: { name: 'Neues Projekt' }, filePath: null, isDirty: false });
    expect(t.resets.at(-1)).toMatchObject({ sessionId: 'session-2' });
  });
});
