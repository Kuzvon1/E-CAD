import { createDocumentEditor, createDocumentState, createPage, placeSymbol } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { EntityId } from '@ecad/core/contracts';
import { builtinLibrary } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { deviceJumpTarget } from './usePlugins';

describe('Sprung aus einer Plugin-Tabelle zu einem Betriebsmittel (M11)', () => {
  it('nimmt die Darstellung im Stromlaufplan, auch wenn der Übersichtsplan vorn steht', () => {
    const empty = createDocumentState(buildEmptySnapshot());
    if (!empty.ok) throw new Error('state');
    const editor = createDocumentEditor(empty.value, {
      generateId: createSequentialIdGenerator('plugin-jump'),
      now: () => 0,
    });
    const run = (command: Parameters<typeof editor.execute>[0]): void => {
      const result = editor.execute(command);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
    };
    const place = (kind: 'singleLine' | 'schematic', key: string, deviceId?: EntityId): void => {
      run(createPage({ title: kind, kind }));
      const page = [...editor.getState().pages.values()].find((p) => p.title === kind);
      const definition = builtinLibrary.symbols.find((s) => s.key === key);
      if (page === undefined || definition === undefined) throw new Error(key);
      run(
        placeSymbol({
          pageId: page.id,
          source: {
            type: 'library',
            libraryId: builtinLibrary.libraryId,
            libraryVersion: builtinLibrary.version,
            connectionGrid: builtinLibrary.connectionGrid,
            definition,
          },
          placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
          device: deviceId === undefined ? { type: 'new' } : { type: 'existing', deviceId },
        }),
      );
    };
    place('singleLine', 'sl.motor');
    const deviceId = [...editor.getState().devices.keys()][0] ?? '';
    place('schematic', 'motor.3ph.pe', deviceId);
    const state = editor.getState();
    const target = deviceJumpTarget(state, deviceId);
    expect(state.pages.get(target?.pageId ?? '')?.kind).toBe('schematic');
    expect(deviceJumpTarget(state, 'gibt-es-nicht')).toBeUndefined();
  });
});
