import { computeCrossReferences, deleteObjects, moveObjects, ok, updateSettings } from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  DefaultCrossReferenceSettings,
  type CrossReferenceModel,
  type DocumentState,
  type EcadDocumentApi,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter, type CrossReferenceFlushEvent } from './DocumentAdapter';

async function setup() {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildGoldenCrossReferenceDocument())),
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
  const flushed: CrossReferenceFlushEvent[] = [];
  adapter.onCrossReferencesFlushed((e) => flushed.push(e));
  return { adapter, flushed };
}

/** Anzeige aller Objekte (vergleichbar), Engine gegen vollständige Berechnung. */
function displayOf(state: DocumentState, model: CrossReferenceModel): unknown[] {
  return [...state.pageObjects.keys()].sort().map((id) => model.getObjectReferences(id));
}

function coilAndContact(state: DocumentState, model: CrossReferenceModel) {
  const coil = [...state.pageObjects.values()].find(
    (o) =>
      model.getObjectReferences(o.id)?.contactMirror !== null &&
      model.getObjectReferences(o.id) !== null,
  );
  const contact = [...state.pageObjects.values()].find(
    (o) =>
      o.kind === 'symbol' &&
      coil?.kind === 'symbol' &&
      o.deviceId === coil.deviceId &&
      o.pageId !== coil.pageId &&
      model.getObjectReferences(o.id)?.kind === 'deviceSecondary',
  );
  if (coil === undefined || contact === undefined) throw new Error('Objekte fehlen');
  return { coil, contact };
}

describe('DocumentAdapter: Querverweis-Engine (M4)', () => {
  it('liefert nach dem Laden das vollständige Modell; ohne Projekt null', async () => {
    const { adapter } = await setup();
    const state = adapter.state;
    const model = adapter.crossReferences;
    if (state === null || model === null) throw new Error('kein Modell');
    expect(displayOf(state, model)).toEqual(displayOf(state, computeCrossReferences(state)));
    expect(adapter.crossReferenceUpdateFor(state)?.all).toBe(true);
    await adapter.handleReset(null);
    expect(adapter.crossReferences).toBeNull();
  });

  it('Verschieben eines Kontakts: Update nennt Spule (andere Seite) und Kontakt; Modell = vollständig', async () => {
    const { adapter } = await setup();
    const before = adapter.state;
    const model0 = adapter.crossReferences;
    if (before === null || model0 === null) throw new Error('kein Modell');
    const { coil, contact } = coilAndContact(before, model0);
    expect(adapter.execute(moveObjects([contact.id], 9_600, 0)).ok).toBe(true);
    const state = adapter.state;
    const model = adapter.crossReferences;
    if (state === null || model === null) throw new Error('kein Modell');
    const update = adapter.crossReferenceUpdateFor(state);
    expect(update?.all).toBe(false);
    expect(update?.changedObjectIds.has(coil.id)).toBe(true);
    expect(update?.changedObjectIds.has(contact.id)).toBe(true);
    expect(displayOf(state, model)).toEqual(displayOf(state, computeCrossReferences(state)));
    // Löschen, Undo, Redo
    expect(adapter.execute(deleteObjects([contact.id])).ok).toBe(true);
    for (const step of ['undo', 'redo'] as const) {
      const s = adapter.state;
      const m = adapter.crossReferences;
      if (s === null || m === null) throw new Error('kein Modell');
      expect(displayOf(s, m)).toEqual(displayOf(s, computeCrossReferences(s)));
      adapter.editor?.[step]();
    }
    // Update für einen alten Zustand gibt es nicht mehr
    expect(adapter.crossReferenceUpdateFor(before)).toBeNull();
  });

  it('Transaktion: Zwischenschritte ohne Update, Abschluss meldet ein Update über onCrossReferencesFlushed', async () => {
    const { adapter, flushed } = await setup();
    const s0 = adapter.state;
    const m0 = adapter.crossReferences;
    if (s0 === null || m0 === null) throw new Error('kein Modell');
    const { coil, contact } = coilAndContact(s0, m0);
    const tx = adapter.beginTransaction('commands.moveObjects');
    if (!tx.ok) throw new Error('keine Transaktion');
    tx.value.execute(moveObjects([contact.id], 4_800, 0));
    const mid = adapter.state;
    if (mid === null) throw new Error('kein Zustand');
    expect(adapter.crossReferenceUpdateFor(mid)).toBeNull();
    // Modell bleibt auf dem Stand vor der Transaktion
    expect(adapter.crossReferences).toBe(m0);
    tx.value.execute(moveObjects([contact.id], 4_800, 0));
    expect(flushed).toHaveLength(0);
    expect(tx.value.commit().ok).toBe(true);
    expect(flushed).toHaveLength(1);
    const event = flushed[0];
    expect(event?.state).toBe(adapter.state);
    expect(event?.update.changedObjectIds.has(coil.id)).toBe(true);
    const s = adapter.state;
    const m = adapter.crossReferences;
    if (s === null || m === null) throw new Error('kein Modell');
    expect(displayOf(s, m)).toEqual(displayOf(s, computeCrossReferences(s)));
  });

  it('Rollback verarbeitet die gesammelten Schritte ohne Meldung; Modell wieder wie vorher', async () => {
    const { adapter, flushed } = await setup();
    const s0 = adapter.state;
    const m0 = adapter.crossReferences;
    if (s0 === null || m0 === null) throw new Error('kein Modell');
    const { contact } = coilAndContact(s0, m0);
    const tx = adapter.beginTransaction('commands.moveObjects');
    if (!tx.ok) throw new Error('keine Transaktion');
    tx.value.execute(moveObjects([contact.id], 4_800, 0));
    tx.value.rollback();
    expect(flushed).toHaveLength(0);
    const s = adapter.state;
    const m = adapter.crossReferences;
    if (s === null || m === null) throw new Error('kein Modell');
    expect(adapter.crossReferenceUpdateFor(s)?.changedObjectIds.size ?? 0).toBe(0);
    expect(displayOf(s, m)).toEqual(displayOf(s0, m0));
  });

  it('Einstellungen ändern → all; Modus „aus“ entfernt den Kontaktspiegel', async () => {
    const { adapter } = await setup();
    const s0 = adapter.state;
    const m0 = adapter.crossReferences;
    if (s0 === null || m0 === null) throw new Error('kein Modell');
    const { coil } = coilAndContact(s0, m0);
    expect(
      adapter.execute(
        updateSettings({
          crossReferences: { ...DefaultCrossReferenceSettings, contactMirror: 'off' },
        }),
      ).ok,
    ).toBe(true);
    const s = adapter.state;
    const m = adapter.crossReferences;
    if (s === null || m === null) throw new Error('kein Modell');
    expect(adapter.crossReferenceUpdateFor(s)?.all).toBe(true);
    const refs = m.getObjectReferences(coil.id);
    expect(refs?.contactMirror ?? null).toBeNull();
  });
});
