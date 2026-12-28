import { createObjects, createPage, ok } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { EcadDocumentApi } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';

/** M12 Review N7: Zustand und Netze der Berichtsquelle gehören auch während des Ziehens zusammen. */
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
  const wire = createObjects([
    {
      kind: 'wire',
      pageId,
      from: { type: 'free', point: { x: 2000, y: 2000 } },
      to: { type: 'free', point: { x: 4000, y: 2000 } },
      vertices: [],
      routing: 'manual',
      attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    } as never,
  ]);
  return { adapter, wire };
}

describe('settledSource während einer Transaktion', () => {
  it.each(['commit', 'rollback'] as const)('Netze passen zum Zustand, auch bis %s', async (end) => {
    const { adapter, wire } = await setup();
    const source = adapter.settledSource;
    const before = source.state;
    const transaction = adapter.beginTransaction('commands.moveObjects');
    if (!transaction.ok) throw new Error('keine Transaktion');
    const added = transaction.value.execute(wire);
    if (!added.ok) throw new Error(JSON.stringify(added.error));

    expect(source.state).toBe(before);
    expect(source.connectivity?.nets).toHaveLength(0);
    expect(adapter.connectivity?.nets).toHaveLength(1);

    transaction.value[end]();
    expect(source.state).toBe(adapter.state);
    expect(source.connectivity).toBe(adapter.connectivity);
    expect(source.connectivity?.nets).toHaveLength(end === 'commit' ? 1 : 0);
  });
});
