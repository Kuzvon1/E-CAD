import { expect } from 'vitest';
import type { Command, DocumentEditor, DocumentState, EntityId } from '../src/index';
import { createDocumentEditor, createDocumentState, toDocumentSnapshot } from '../src/index';
import { buildGoldenCabinet, createSequentialIdGenerator } from '../src/test-support/index';
import { canon, def, must } from './helpers';

export const golden = buildGoldenCabinet();
export const ids = golden.ids;

export function cabinetEditor(prefix = 'cabt'): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(golden.snapshot)), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 1000,
  });
}

export function run(editor: DocumentEditor, command: Command): DocumentState {
  must(editor.execute(command));
  return editor.getState();
}

/** Befehlsfehler mit Grund; Zustand unverändert. */
export function expectReason(editor: DocumentEditor, command: Command, reason: string): void {
  const before = editor.getState();
  const r = editor.execute(command);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error.params?.['reason']).toBe(reason);
  expect(editor.getState()).toBe(before);
}

/** Der Zustand besteht die vollständige Ladeprüfung und bleibt dabei unverändert. */
export function expectLoadable(state: DocumentState): void {
  const reloaded = must(createDocumentState(toDocumentSnapshot(state, 'x', 0)));
  expect(canon(reloaded)).toBe(canon(state));
}

export const placementOf = (state: DocumentState, code: string) =>
  state.cabinetPlacements.get(ids.placements[code] ?? '');

export const railMount = (state: DocumentState, code: string) => {
  const mount = def(placementOf(state, code)).mount;
  if (mount.type !== 'rail') throw new Error('not on a rail');
  return mount;
};

export const rail = (state: DocumentState, name: string) =>
  def(state.cabinetRails.get(ids.rails[name] ?? ''));

export const deviceId = (code: string): EntityId => ids.devices[code] ?? '';
