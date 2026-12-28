import { createPage, ok, revisionCommands } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { EcadDocumentApi, PluginPermission } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import type { BlockedEdit } from '../document/editGuard';
import { createPluginBroker, pluginLabel, type PluginBrokerHost } from './broker';

/** M11 T10: Der Vermittler glaubt dem Plugin nichts und ändert nur durch die Freigabesperre. */

const both: readonly PluginPermission[] = ['document:read', 'document:write'];
const caller = { name: 'Test', permissions: both };

async function setup() {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1' }))),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  adapter.execute(createPage({ title: 'S1' }));
  const pageId = [...(adapter.state?.pages.keys() ?? [])][0] ?? '';
  const blocked: BlockedEdit[] = [];
  adapter.onBlocked((b) => blocked.push(b));
  const shown: string[] = [];
  let busy = false;
  const host: PluginBrokerHost = {
    getState: () => adapter.state,
    execute: (command) => adapter.execute(command),
    getProject: () => ({ name: 'P', description: '' }),
    isBusy: () => busy,
    getSelection: () => [],
    listMacros: () => Promise.resolve(ok([])),
    getMacro: () => Promise.resolve({ ok: false, error: { code: 'INTERNAL', messageKey: 'x' } }),
    describe: (error) => String(error.params?.['reason'] ?? error.code),
    showMessage: (text) => {
      shown.push(text);
      return Promise.resolve();
    },
    showTable: () => undefined,
    askForm: () => Promise.resolve(null),
  };
  const broker = createPluginBroker(host);
  const rename = (title: string, expectedRevision?: number) =>
    broker.handle(caller, 'document.edit', {
      label: 'Umbenennen',
      operations: [{ type: 'updatePage', id: pageId, title }],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    });
  const title = (): string => adapter.state?.pages.get(pageId)?.title ?? '';
  const revision = async (): Promise<number> => {
    const result = await broker.handle(caller, 'document.query', { kind: 'page' });
    if (!result.ok) throw new Error(result.message);
    return (result.value as { revision: number }).revision;
  };
  return {
    adapter,
    broker,
    pageId,
    blocked,
    shown,
    rename,
    title,
    revision,
    setBusy: (value: boolean) => {
      busy = value;
    },
  };
}

describe('Vermittler', () => {
  it('prüft das Recht vor allem anderen', async () => {
    const { broker } = await setup();
    const reader = { name: 'R', permissions: ['document:read'] as const };
    expect(await broker.handle(reader, 'document.edit', { junk: true })).toMatchObject({
      ok: false,
      name: 'PermissionDenied',
    });
    const none = { name: 'N', permissions: [] };
    expect(await broker.handle(none, 'project.get', null)).toMatchObject({
      name: 'PermissionDenied',
    });
  });

  it('lehnt ungültige Angaben ab und zeigt nichts an', async () => {
    const { broker, shown } = await setup();
    for (const params of [null, { text: 1 }, { text: 'a', html: '<b>' }]) {
      expect(await broker.handle(caller, 'ui.showMessage', params)).toMatchObject({
        name: 'InvalidArgument',
      });
    }
    expect(await broker.handle(caller, '__proto__' as never, null)).toMatchObject({ ok: false });
    expect(shown).toEqual([]);
  });

  it('ändert in einem Schritt, beschriftet mit dem Namen des Plugins', async () => {
    const { adapter, rename, title } = await setup();
    expect((await rename('neu')).ok).toBe(true);
    expect(title()).toBe('neu');
    expect(adapter.editor?.undoLabelKey()).toBe(pluginLabel('Test', 'Umbenennen'));
    adapter.editor?.undo();
    expect(title()).toBe('S1');
  });

  it('meldet Busy und Conflict und ändert dann nichts', async () => {
    const { rename, title, revision, setBusy, adapter, pageId } = await setup();
    setBusy(true);
    expect(await rename('neu')).toMatchObject({ name: 'Busy' });
    setBusy(false);
    const before = await revision();
    adapter.execute({
      labelKey: 'x',
      prepare: ({ state }) => {
        const page = state.pages.get(pageId);
        if (page === undefined) throw new Error('page');
        return ok({
          changes: [
            { kind: 'page', id: pageId, before: page, after: { ...page, title: 'Anwender' } },
          ],
        });
      },
    });
    expect(await rename('neu', before)).toMatchObject({ name: 'Conflict' });
    expect(title()).toBe('Anwender');
    expect((await rename('neu', await revision())).ok).toBe(true);
  });

  it('gesperrte Revision: Locked, ohne die Rückfrage auszulösen', async () => {
    const { adapter, blocked, rename, title } = await setup();
    adapter.execute(
      revisionCommands.openRevision({
        label: 'A',
        description: '',
        createdBy: '',
        createdOn: '2026-12-28',
      }),
    );
    const id = adapter.state?.getRevisionIds().at(-1) ?? '';
    adapter.execute(
      revisionCommands.releaseRevision(id, {
        releasedBy: 'X',
        releasedOn: '2026-12-28',
        pages: [],
        stateChecksum: 'a'.repeat(64),
      }),
    );
    expect(await rename('neu')).toMatchObject({ ok: false, name: 'Locked' });
    expect(title()).toBe('S1');
    expect(blocked).toEqual([]);
  });

  it('kürzt die Beschriftung auf die Länge des Menüzustands', () => {
    expect(pluginLabel('n'.repeat(500), 'l'.repeat(100))).toHaveLength(100);
  });
});
