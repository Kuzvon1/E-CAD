import { createPage, ok, placeSymbol } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { EcadDocumentApi, EntityId, SymbolSource } from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import {
  applyPropertyEdit,
  missingStructureCodes,
  type DesignationFlowUi,
} from './designationFlows';

const catalog = createSymbolCatalog();
function source(query: string): SymbolSource {
  const hit = catalog.search(query, { language: 'de', limit: 1 })[0];
  const def = hit === undefined ? undefined : catalog.getSymbol(hit.libraryId, hit.key);
  const info = catalog.libraries().find((l) => l.libraryId === hit?.libraryId);
  if (hit === undefined || def === undefined || info === undefined) throw new Error(query);
  return {
    type: 'library',
    libraryId: hit.libraryId,
    libraryVersion: info.version,
    connectionGrid: info.connectionGrid,
    definition: def,
  };
}

async function setup(answers: { assign?: boolean; create?: boolean } = {}) {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's' }))),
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
  const place = (query: string, x: number): EntityId => {
    const result = adapter.execute(
      placeSymbol({
        pageId,
        source: source(query),
        placement: { position: { x, y: 8000 }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const created = result.value.changes.find((c) => c.kind === 'pageObject');
    return created?.id ?? '';
  };
  const askAssign = vi.fn((_label: string) => Promise.resolve(answers.assign ?? true));
  const askCreate = vi.fn((_codes: readonly string[]) => Promise.resolve(answers.create ?? true));
  const showError = vi.fn();
  const ui: DesignationFlowUi = {
    askAssign: (label) => askAssign(label),
    askCreate: (codes) => askCreate(codes),
    showError: (error) => {
      showError(error);
    },
    labelOfDevice: () => '-K1',
  };
  return { adapter, ui, place, askAssign, askCreate, showError };
}

const symbolsOf = (adapter: DocumentAdapter) =>
  [...(adapter.state?.pageObjects.values() ?? [])].filter((o) => o.kind === 'symbol');

describe('applyPropertyEdit: Kennzeichen zuordnen', () => {
  it('ordnet bei doppeltem Kennzeichen zu und entfernt das verwaiste Betriebsmittel (ein Undo-Schritt)', async () => {
    const { adapter, ui, place, askAssign } = await setup();
    place('Schütz', 4000);
    const contact = place('Schließer', 9000);
    expect(adapter.state?.devices.size).toBe(2);
    await applyPropertyEdit(
      adapter,
      { type: 'objects', ids: [contact] },
      [{ key: 'device.designation', value: '-K1' }],
      ui,
    );
    expect(askAssign).toHaveBeenCalledOnce();
    expect(adapter.state?.devices.size).toBe(1);
    const ids = new Set(symbolsOf(adapter).map((o) => o.deviceId));
    expect(ids.size).toBe(1);
    adapter.editor?.undo();
    expect(adapter.state?.devices.size).toBe(2);
  });

  it('ändert nichts, wenn die Rückfrage verneint wird', async () => {
    const { adapter, ui, place, showError } = await setup({ assign: false });
    place('Schütz', 4000);
    const contact = place('Schließer', 9000);
    await applyPropertyEdit(
      adapter,
      { type: 'objects', ids: [contact] },
      [{ key: 'device.designation', value: '-K1' }],
      ui,
    );
    expect(adapter.state?.devices.size).toBe(2);
    expect(showError).not.toHaveBeenCalled();
  });

  it('übernimmt eine freie Bezeichnung direkt, ohne Rückfrage', async () => {
    const { adapter, ui, place, askAssign } = await setup();
    const coil = place('Schütz', 4000);
    await applyPropertyEdit(
      adapter,
      { type: 'objects', ids: [coil] },
      [{ key: 'device.designation', value: '-K5' }],
      ui,
    );
    expect(askAssign).not.toHaveBeenCalled();
    expect([...(adapter.state?.devices.values() ?? [])][0]?.productCode).toBe('K5');
  });
});

describe('applyPropertyEdit: fehlende Struktur anlegen', () => {
  it('legt =A1+S1 nach Rückfrage an und setzt das Kennzeichen in einem Schritt', async () => {
    const { adapter, ui, place, askCreate } = await setup();
    const coil = place('Schütz', 4000);
    const before = adapter.state?.structureNodes.size ?? 0;
    await applyPropertyEdit(
      adapter,
      { type: 'objects', ids: [coil] },
      [{ key: 'device.designation', value: '=A1+S1-K5' }],
      ui,
    );
    expect(askCreate).toHaveBeenCalledWith(['=A1', '+S1']);
    expect((adapter.state?.structureNodes.size ?? 0) - before).toBe(2);
    const device = [...(adapter.state?.devices.values() ?? [])][0];
    expect(device?.productCode).toBe('K5');
    expect(device?.functionNodeId).not.toBeNull();
    expect(device?.locationNodeId).not.toBeNull();
    adapter.editor?.undo();
    expect(adapter.state?.structureNodes.size).toBe(before);
  });

  it('lässt bei Ablehnung alles unverändert', async () => {
    const { adapter, ui, place } = await setup({ create: false });
    const coil = place('Schütz', 4000);
    const before = adapter.state?.structureNodes.size ?? 0;
    await applyPropertyEdit(
      adapter,
      { type: 'objects', ids: [coil] },
      [{ key: 'device.designation', value: '=A1-K5' }],
      ui,
    );
    expect(adapter.state?.structureNodes.size).toBe(before);
  });

  it('missingStructureCodes meldet nur fehlende Glieder der Kette', async () => {
    const { adapter } = await setup();
    const state = adapter.state;
    if (state === null) throw new Error('kein Zustand');
    expect(missingStructureCodes(state, '=A1+S1-K1')).toEqual([
      { aspect: 'function', code: 'A1' },
      { aspect: 'location', code: 'S1' },
    ]);
    expect(missingStructureCodes(state, '-K1')).toEqual([]);
    expect(missingStructureCodes(state, '###')).toEqual([]);
  });
});
