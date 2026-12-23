import { createPage, ok, revisionCommands, updatePage, updateSettings } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { DocumentEditor, EcadDocumentApi } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from './DocumentAdapter';
import { guardEditor, type BlockedEdit } from './editGuard';

/** M10 T8b: Eine freigegebene oder geprüfte Revision sperrt jeden Weg, der das Dokument ändert. */

async function setup() {
  const sent: unknown[] = [];
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1' }))),
    applyChanges: (request: { baseRevision: number; changeSet: unknown }) => {
      sent.push(request.changeSet);
      return Promise.resolve(ok({ revision: request.baseRevision + 1 }));
    },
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
  const title = (): string => adapter.state?.pages.get(pageId)?.title ?? '';
  const open = (label: string): string => {
    adapter.execute(
      revisionCommands.openRevision({
        label,
        description: '',
        createdBy: '',
        createdOn: '2026-12-23',
      }),
    );
    return adapter.state?.getRevisionIds().at(-1) ?? '';
  };
  const release = (): void => {
    const id = open('A');
    const result = adapter.execute(
      revisionCommands.releaseRevision(id, {
        releasedBy: 'X',
        releasedOn: '2026-12-23',
        pages: [],
        stateChecksum: 'a'.repeat(64),
      }),
    );
    if (!result.ok) throw new Error(String(result.error.params?.['reason']));
  };
  return { adapter, pageId, blocked, title, open, release, sent };
}

const reason = (result: { ok: boolean; error?: { params?: unknown } }): unknown =>
  (result.error?.params as { reason?: unknown } | undefined)?.reason;

describe('Bearbeitungsschutz im DocumentAdapter', () => {
  it('lehnt Befehle ab, sendet nichts und holt sie nach der neuen Revision nach', async () => {
    const { adapter, pageId, blocked, title, open, release, sent } = await setup();
    release();
    await adapter.whenIdle();
    const before = sent.length;
    const result = adapter.execute(updatePage(pageId, { title: 'neu' }));
    expect(reason(result)).toBe('revisionReleased');
    expect(title()).toBe('S1');
    await adapter.whenIdle();
    expect(sent).toHaveLength(before);
    expect(blocked.map((b) => b.revision.label)).toEqual(['A']);

    open('B');
    expect(blocked[0]?.retry().ok).toBe(true);
    expect(title()).toBe('neu');
  });

  it('nimmt eine Transaktion beim Abschluss zurück und holt sie als Ganzes nach', async () => {
    const { adapter, pageId, blocked, title, open, release } = await setup();
    release();
    const tx = adapter.beginTransaction('commands.moveObjects');
    if (!tx.ok) throw new Error('Transaktion');
    expect(tx.value.execute(updatePage(pageId, { title: 'eins' })).ok).toBe(true);
    expect(tx.value.execute(updatePage(pageId, { title: 'zwei' })).ok).toBe(true);
    expect(reason(tx.value.commit())).toBe('revisionReleased');
    expect(title()).toBe('S1');
    open('B');
    blocked[0]?.retry();
    expect(title()).toBe('zwei');
  });

  it('lässt Revisionsschritte per Undo und Redo zu', async () => {
    const { adapter, pageId, blocked, release } = await setup();
    adapter.execute(updatePage(pageId, { title: 'alt' }));
    release();
    const editor = adapter.editor;
    expect(editor?.undo().ok).toBe(true);
    expect(adapter.state?.revisions.size).toBe(1);
    expect(editor?.redo().ok).toBe(true);
    expect(blocked).toEqual([]);
  });

  it('prüft Undo und Redo vor dem Anwenden', async () => {
    // Im normalen Ablauf liegt nie eine Dokumentänderung oben auf einem gesperrten Stand; die Hülle
    // verlässt sich nicht darauf. Darum hier ein Editor, der genau das meldet.
    const { adapter, pageId, release } = await setup();
    release();
    const state = adapter.state;
    const page = state?.pages.get(pageId);
    if (state === null || page === undefined) throw new Error('Zustand');
    const change = {
      changes: [
        { kind: 'page' as const, id: pageId, before: page, after: { ...page, title: 'x' } },
      ],
    };
    let ran = 0;
    const run = () => {
      ran += 1;
      return ok(null);
    };
    const blocked: BlockedEdit[] = [];
    const guarded = guardEditor(
      {
        getState: () => state,
        peekUndo: () => change,
        peekRedo: () => change,
        undoLabelKey: () => null,
        redoLabelKey: () => null,
        undo: run,
        redo: run,
      } as unknown as DocumentEditor,
      (b) => blocked.push(b),
    );
    expect(reason(guarded.undo())).toBe('revisionReleased');
    expect(reason(guarded.redo())).toBe('revisionReleased');
    expect(ran).toBe(0);
    expect(blocked).toHaveLength(2);
  });

  it('sperrt bei „geprüft“ und schützt Projektname und -beschreibung', async () => {
    const { adapter, blocked, open } = await setup();
    const id = open('A');
    expect(adapter.checkProjectInfoChange(() => undefined).ok).toBe(true);
    adapter.execute(revisionCommands.markChecked(id, 'X', '2026-12-23'));
    expect(
      reason(
        adapter.execute(
          updateSettings({ revisions: { labelScheme: 'numbers', requireCheck: false } }),
        ),
      ),
    ).toBe('revisionChecked');
    let applied = 0;
    expect(reason(adapter.checkProjectInfoChange(() => (applied += 1)))).toBe('revisionChecked');
    adapter.execute(revisionCommands.returnToOpen(id));
    blocked.at(-1)?.retry();
    expect(applied).toBe(1);
  });

  it('holt nach einem Projektwechsel nichts mehr nach', async () => {
    const { adapter, pageId, blocked, title, release } = await setup();
    release();
    adapter.execute(updatePage(pageId, { title: 'neu' }));
    await adapter.load();
    expect(blocked[0]?.retry().ok).toBe(false);
    expect(title()).not.toBe('neu');
  });
});

describe('Folgeschritt nach dem Entsperren', () => {
  it('läuft erst, wenn die abgelehnte Änderung nachgeholt ist', async () => {
    const s = await setup();
    s.release();
    const results: unknown[] = [];
    const refused = s.adapter.execute(createPage({ title: 'S2' }));
    expect(refused.ok).toBe(false);
    s.adapter.afterUnblock((value) => results.push(value));
    expect(results).toEqual([]);
    s.open('B');
    expect(s.blocked[0]?.retry().ok).toBe(true);
    expect(results).toEqual([expect.objectContaining({ changes: expect.any(Array) as unknown })]);
    // Ein zweites Nachholen ruft den Folgeschritt nicht erneut auf.
    s.blocked[0]?.retry();
    expect(results).toHaveLength(1);
  });
});
