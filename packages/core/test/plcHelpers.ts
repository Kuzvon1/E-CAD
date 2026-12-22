import { expect } from 'vitest';
import type {
  Command,
  DocumentEditor,
  DocumentState,
  EntityId,
  PlcChannel,
  PlcModule,
  SymbolDefinition,
  SymbolInstanceObject,
} from '../src/index';
import { createDocumentEditor, createDocumentState, upsertProjectSymbol } from '../src/index';
import {
  buildGoldenPlc,
  createSequentialIdGenerator,
  plcTestSymbols,
  testProjectSymbol,
} from '../src/test-support/index';
import { def, must } from './helpers';

export const golden = buildGoldenPlc();
export const ids = golden.ids;

export function plcEditor(prefix = 'plct'): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(golden.snapshot)), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 1000,
  });
}

/** Digitaleingang mit acht Anschlüssen (ein Kanal je Anschluss). */
export const eightInputs: SymbolDefinition = {
  ...plcTestSymbols.digitalInput,
  key: 'plc.di8',
  connections: Array.from({ length: 8 }, (_, i) => ({
    id: `c${String(i + 1)}`,
    defaultName: String(i + 1),
    position: { x: i * 400, y: 0 },
    direction: 'up' as const,
    nameLabel: null,
  })),
};

export function addSymbol(editor: DocumentEditor, definition: SymbolDefinition): EntityId {
  const id = `00000000-0000-4000-8000-${definition.key.length.toString(16).padStart(12, 'e')}`;
  must(editor.execute(upsertProjectSymbol(testProjectSymbol(definition, id))));
  return id;
}

export function symbolId(state: DocumentState, key: string): EntityId {
  return def([...state.projectSymbols.values()].find((s) => s.definition.key === key)).id;
}

export const moduleOf = (state: DocumentState, code: string): PlcModule =>
  def(state.plcModules.get(ids.modules[code] ?? ''));

export const channelOf = (state: DocumentState, key: string): PlcChannel =>
  def(state.plcChannels.get(ids.channels[key] ?? ''));

export function instanceOf(state: DocumentState, id: EntityId): SymbolInstanceObject {
  const o = def(state.pageObjects.get(id));
  if (o.kind !== 'symbol') throw new Error('not a symbol');
  return o;
}

/** Erste Darstellung eines Kanals der Fixture. */
export const viewOf = (state: DocumentState, key: string): SymbolInstanceObject =>
  instanceOf(state, def(state.getPlcChannelUsage(ids.channels[key] ?? '')[0]).objectId);

/** Befehlsfehler mit Grund; Zustand unverändert. */
export function expectReason(editor: DocumentEditor, cmd: Command, reason: string): void {
  const before = editor.getState();
  const r = editor.execute(cmd);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error.params?.['reason']).toBe(reason);
  expect(editor.getState()).toBe(before);
}
