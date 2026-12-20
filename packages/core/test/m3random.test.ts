import { describe, expect, it } from 'vitest';
import type { ChangeSet, DocumentState } from '../src/index';
import {
  applyChangeSet,
  createDocumentEditor,
  createDocumentState,
  toDocumentSnapshot,
} from '../src/index';
import {
  buildGoldenWiringDocument,
  createRng,
  createSequentialIdGenerator,
} from '../src/test-support/index';
import { canon, must } from './helpers';
import { expectAnchored } from './m3helpers';
import { randomCommand } from './m3randomCommands';

function checkInvariants(state: DocumentState): void {
  const again = createDocumentState(toDocumentSnapshot(state, 'check', 0));
  expect(again.ok).toBe(true);
  expectAnchored(state);
  for (const o of state.pageObjects.values()) {
    if (o.kind !== 'wire') continue;
    for (const end of [o.from, o.to]) {
      if (end.type === 'free') continue;
      const target = state.pageObjects.get(end.objectId);
      expect(target?.pageId).toBe(o.pageId);
    }
  }
  // Knoten-Belegung ≤ 4
  for (const o of state.pageObjects.values()) {
    if (o.kind === 'junction') expect(state.getAttachedWireIds(o.id).length).toBeLessThanOrEqual(4);
  }
}

describe('Zufallsfolge M1 + M2 + M3 (Abnahme 2, Seed fest)', () => {
  it('500 Commands: Undo bytegleich Start, Redo bytegleich Ende, Persistenz-Äquivalenz, Invarianten', () => {
    const rng = createRng(20_261_220);
    const initial = must(createDocumentState(buildGoldenWiringDocument()));
    const editor = createDocumentEditor(initial, {
      generateId: createSequentialIdGenerator('m3rand'),
      now: () => 0,
      undoLimit: 1000,
    });
    const startCanon = canon(initial);
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => {
      committed.push(e.changeSet);
    });
    const okByLabel = new Map<string, number>();
    const failures = new Map<string, number>();
    let ok = 0;
    for (let i = 0; i < 500; i++) {
      const before = editor.getState();
      const cmd = randomCommand(rng, before);
      const r = editor.execute(cmd);
      if (r.ok) {
        ok++;
        if (r.value.changes.length > 0) {
          okByLabel.set(cmd.labelKey, (okByLabel.get(cmd.labelKey) ?? 0) + 1);
        }
        checkInvariants(editor.getState());
      } else {
        const key = `${cmd.labelKey}:${String(r.error.params?.['reason'] ?? r.error.code)}`;
        failures.set(key, (failures.get(key) ?? 0) + 1);
        expect(editor.getState()).toBe(before);
      }
    }
    for (const [label, min] of [
      ['commands.drawWire', 20],
      ['commands.moveObjects', 15],
      ['commands.rotateObjects', 3],
      ['commands.mirrorObjects', 3],
      ['commands.deleteObjects', 5],
      ['commands.pasteObjects', 5],
      ['commands.duplicateObjects', 5],
      ['commands.reconnectWireEnd', 5],
      ['commands.placePotentialConnector', 3],
      ['commands.updateProjectSymbolsFromLibrary', 1],
    ] as const) {
      expect(
        okByLabel.get(label) ?? 0,
        `${label} ${JSON.stringify([...failures])}`,
      ).toBeGreaterThanOrEqual(min);
    }
    expect(ok, JSON.stringify([...failures])).toBeGreaterThan(350);
    const endCanon = canon(editor.getState());

    let copy: DocumentState = initial;
    for (const cs of committed) copy = must(applyChangeSet(copy, cs));
    expect(canon(copy)).toBe(endCanon);

    let undone = 0;
    while (editor.canUndo()) {
      must(editor.undo());
      undone++;
    }
    expect(undone).toBeGreaterThan(200);
    expect(canon(editor.getState())).toBe(startCanon);
    while (editor.canRedo()) must(editor.redo());
    expect(canon(editor.getState())).toBe(endCanon);
    checkInvariants(editor.getState());
  });
});
