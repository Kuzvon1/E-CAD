import { createPage, createObjects } from '@ecad/core';
import { createSequentialIdGenerator, buildEmptySnapshot } from '@ecad/core/test-support';
import type {
  ApplyChangesRequest,
  DocumentResetEvent,
  EcadDocumentApi,
  EcadError,
  FlushRequestedEvent,
} from '@ecad/core/contracts';
import { ecadError, err, ok } from '@ecad/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from './DocumentAdapter';

function setup(options: { failApply?: boolean; throwApply?: boolean } = {}) {
  let resetListener: ((e: DocumentResetEvent) => void) | undefined;
  let flushListener: ((e: FlushRequestedEvent) => void) | undefined;
  const gate: { release: (() => void) | null } = { release: null };
  const applied: ApplyChangesRequest[] = [];
  const order: string[] = [];
  let hold = false;
  let serverRevision = 0;
  const getSnapshot = vi.fn(() =>
    Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1', revision: serverRevision }))),
  );
  const applyChanges = vi.fn(async (request: ApplyChangesRequest) => {
    order.push(`start:${String(request.baseRevision)}`);
    if (hold) {
      await new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    }
    order.push(`end:${String(request.baseRevision)}`);
    if (options.throwApply === true) throw new Error('ipc down');
    if (options.failApply === true) return err(ecadError('REVISION_CONFLICT'));
    applied.push(request);
    serverRevision += 1;
    return ok({ revision: request.baseRevision + 1 });
  });
  const flushCompleted = vi.fn(() => Promise.resolve(ok(null)));
  const api = {
    onReset: (l: (e: DocumentResetEvent) => void) => {
      resetListener = l;
      return () => undefined;
    },
    onFlushRequested: (l: (e: FlushRequestedEvent) => void) => {
      flushListener = l;
      return () => undefined;
    },
    getSnapshot,
    applyChanges,
    flushCompleted,
  } as unknown as EcadDocumentApi;
  const errors: EcadError[] = [];
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: (e) => errors.push(e),
  });
  return {
    adapter,
    api: { getSnapshot, applyChanges, flushCompleted },
    applied,
    errors,
    order,
    emitReset: (e: DocumentResetEvent) => resetListener?.(e),
    emitFlush: (id: string) => flushListener?.({ requestId: id }),
    hold: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      gate.release?.();
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('DocumentAdapter', () => {
  it('lädt den Schnappschuss beim Reset und leert bei null', async () => {
    const t = setup();
    expect(t.adapter.state).toBeNull();
    await t.adapter.handleReset({ sessionId: 's1', revision: 0 });
    expect(t.adapter.state?.pages.size).toBe(0);
    expect(t.adapter.sessionId).toBe('s1');
    await t.adapter.handleReset(null);
    expect(t.adapter.state).toBeNull();
    expect(t.adapter.editor?.canUndo()).toBeUndefined();
  });

  it('sendet ChangeSets streng nacheinander mit fortlaufender Basisrevision', async () => {
    const t = setup();
    await t.adapter.load();
    t.hold();
    expect(t.adapter.execute(createPage({ title: 'A' })).ok).toBe(true);
    expect(t.adapter.execute(createPage({ title: 'B' })).ok).toBe(true);
    await tick();
    // Nur die erste Nachricht ist unterwegs, die zweite wartet auf die Antwort.
    expect(t.order).toEqual(['start:0']);
    expect(t.adapter.pending).toBe(2);
    t.release();
    await tick();
    t.release();
    await t.adapter.whenIdle();
    expect(t.order).toEqual(['start:0', 'end:0', 'start:1', 'end:1']);
    expect(t.applied.map((a) => a.baseRevision)).toEqual([0, 1]);
    expect(t.adapter.revision).toBe(2);
  });

  it('Ausnahme in applyChanges: Meldung, Resync, Warteschlange läuft nicht fest', async () => {
    const t = setup({ throwApply: true });
    await t.adapter.load();
    t.adapter.execute(createPage());
    t.adapter.execute(createPage());
    await t.adapter.whenIdle();
    await tick();
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]?.code).toBe('INTERNAL');
    expect(t.adapter.pending).toBe(0);
    expect(t.adapter.state?.pages.size).toBe(0);
  });

  it('Undo und Redo werden ebenfalls persistiert', async () => {
    const t = setup();
    await t.adapter.load();
    t.adapter.execute(createPage());
    t.adapter.editor?.undo();
    t.adapter.editor?.redo();
    await t.adapter.whenIdle();
    expect(t.applied).toHaveLength(3);
    expect(t.adapter.state?.pages.size).toBe(1);
  });

  it('Fehler beim Abgleich: Meldung, Resync, Undo-Stapel leer', async () => {
    const t = setup({ failApply: true });
    await t.adapter.load();
    t.adapter.execute(createPage());
    t.adapter.execute(createPage());
    await t.adapter.whenIdle();
    await tick();
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]?.code).toBe('REVISION_CONFLICT');
    expect(t.api.getSnapshot).toHaveBeenCalledTimes(2);
    expect(t.adapter.state?.pages.size).toBe(0);
    expect(t.adapter.editor?.canUndo()).toBe(false);
    // Die zweite Änderung wurde nach dem Fehler nicht mehr gesendet.
    expect(t.api.applyChanges).toHaveBeenCalledTimes(1);
  });

  it('Flush verwirft Werkzeug-Transaktionen, wartet auf die Warteschlange und meldet die Revision', async () => {
    const t = setup();
    t.adapter.start();
    await tick();
    const rollback = vi.fn();
    t.adapter.setBeforeFlush(rollback);
    t.hold();
    t.adapter.execute(createPage());
    t.emitFlush('req-1');
    await tick();
    expect(rollback).toHaveBeenCalled();
    expect(t.api.flushCompleted).not.toHaveBeenCalled();
    t.release();
    await tick();
    await tick();
    expect(t.api.flushCompleted).toHaveBeenCalledWith({ requestId: 'req-1', revision: 1 });
  });

  it('ChangeSets einer alten Sitzung werden nach einem Reset nicht mehr gesendet', async () => {
    const t = setup();
    await t.adapter.load();
    t.hold();
    t.adapter.execute(createPage());
    t.adapter.execute(createPage());
    await tick();
    await t.adapter.handleReset({ sessionId: 's1', revision: 0 });
    t.release();
    await tick();
    await t.adapter.whenIdle();
    // Nur die bereits unterwegs befindliche Nachricht; die zweite wird verworfen.
    expect(t.api.applyChanges).toHaveBeenCalledTimes(1);
  });

  it('M12: settledState und settledSource bleiben während einer Transaktion stehen', async () => {
    const { adapter } = setup();
    adapter.start();
    await tick();
    const before = adapter.state;
    const source = adapter.settledSource;
    const listener = vi.fn();
    source.subscribe(listener);
    const tx = adapter.beginTransaction('commands.createPage');
    if (!tx.ok) throw new Error(tx.error.code);
    tx.value.execute(createPage({ title: 'A', kind: 'schematic' }));
    expect(adapter.state).not.toBe(before);
    expect(adapter.settledState).toBe(before);
    expect(source.state).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    tx.value.commit();
    expect(adapter.settledState).toBe(adapter.state);
    expect(listener).toHaveBeenCalledTimes(1);
    const second = adapter.beginTransaction('commands.createPage');
    if (!second.ok) throw new Error(second.error.code);
    second.value.execute(createPage({ title: 'B', kind: 'schematic' }));
    second.value.rollback();
    expect(adapter.settledState).toBe(adapter.state);
    expect(adapter.state?.pages.size).toBe(1 + (before?.pages.size ?? 0));
  });

  it('Befehle ohne Projekt liefern NO_PROJECT_OPEN', () => {
    const t = setup();
    const r = t.adapter.execute(createObjects([]));
    expect(r).toMatchObject({ ok: false, error: { code: 'NO_PROJECT_OPEN' } });
  });
});
