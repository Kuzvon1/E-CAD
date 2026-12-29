import { describe, expect, it } from 'vitest';
import { applyChangeSet, materializeState } from '../src/model/changes';
import { isPatched, PatchThreshold } from '../src/model/patchedMap';
import { createDocumentEditor } from '../src/editor/editor';
import { createDocumentState, createPage, toDocumentSnapshot } from '../src/index';
import type { ChangeSet, DocumentState, EntityChange, PageObject } from '../src/contracts';
import {
  buildEmptySnapshot,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
} from '../src/test-support';

/** Zwei Seiten, die erste mit so vielen Objekten, dass die Sicht greift. */
function startState(): { state: DocumentState; pageIds: readonly [string, string] } {
  const empty = createDocumentState(buildEmptySnapshot());
  if (!empty.ok) throw new Error(empty.error.code);
  const editor = createDocumentEditor(empty.value, {
    generateId: createSequentialIdGenerator('setup'),
    now: () => 0,
  });
  for (const title of ['A', 'B']) {
    if (!editor.execute(createPage({ title, kind: 'schematic' })).ok) throw new Error(title);
  }
  const [first, second] = [...editor.getState().pages.values()];
  if (first === undefined || second === undefined) throw new Error('Seiten');
  const objects = generatePerfObjects(first.id, PatchThreshold + 100, 3);
  const state = apply(
    editor.getState(),
    {
      changes: objects.map((after) => ({
        kind: 'pageObject' as const,
        id: after.id,
        before: null,
        after,
      })),
    },
    false,
  );
  return { state, pageIds: [first.id, second.id] };
}

function objectOf(state: DocumentState, id: string): PageObject {
  const object = state.pageObjects.get(id);
  if (object === undefined) throw new Error(id);
  return object;
}

/** Zufällige Änderung: meist Ersetzen (andere Stapelfolge oder Seite), selten Löschen oder Einfügen. */
function randomChange(
  state: DocumentState,
  rng: ReturnType<typeof createRng>,
  nextId: () => string,
  otherPageId: string,
): ChangeSet {
  const ids = [...state.pageObjects.keys()];
  const picked = new Set<string>();
  const count = rng.int(1, 40);
  while (picked.size < count) picked.add(rng.pick(ids));
  const kind = rng.int(0, 9);
  const changes: EntityChange[] = [];
  for (const id of picked) {
    const before = objectOf(state, id);
    if (kind === 0) changes.push({ kind: 'pageObject', id, before, after: null });
    else {
      const after: PageObject = {
        ...before,
        z: before.z + rng.int(-500, 500),
        pageId: rng.int(0, 4) === 0 ? otherPageId : before.pageId,
      };
      changes.push({ kind: 'pageObject', id, before, after });
    }
  }
  if (kind === 1) {
    const sample = objectOf(state, ids[0] ?? '');
    const id = nextId();
    changes.push({ kind: 'pageObject', id, before: null, after: { ...sample, id } });
  }
  return { changes };
}

const apply = (state: DocumentState, cs: ChangeSet, patch: boolean): DocumentState => {
  const result = applyChangeSet(state, cs, { patch });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};

describe('Sicht auf die Seitenobjekte: Zufallsfolgen gegen die vollständige Kopie (M12)', () => {
  it.each([1, 2, 3])(
    'Folge %i liefert denselben Stand, dieselben Seitenlisten und frühere Stände bleiben',
    (seed) => {
      const rng = createRng(seed);
      const nextId = createSequentialIdGenerator(`random-${String(seed)}`);
      const start = startState();
      let plain = start.state;
      let patched = plain;
      let views = 0;
      const kept: { state: DocumentState; z: number; id: string }[] = [];
      for (let step = 0; step < 40; step += 1) {
        const cs = randomChange(plain, rng, nextId, start.pageIds[1]);
        plain = apply(plain, cs, false);
        patched = apply(patched, cs, true);
        if (isPatched(patched.pageObjects)) views += 1;
        expect(patched.pageObjects.size).toBe(plain.pageObjects.size);
        for (const change of cs.changes) {
          expect(patched.pageObjects.get(change.id)).toBe(plain.pageObjects.get(change.id));
          expect(patched.pageObjects.has(change.id)).toBe(plain.pageObjects.has(change.id));
        }
        for (const id of start.pageIds) {
          expect(patched.getPageObjectIds(id)).toEqual(plain.getPageObjectIds(id));
        }
        const [first] = patched.pageObjects.values();
        if (first !== undefined) kept.push({ state: patched, z: first.z, id: first.id });
        if (step % 10 === 9) {
          expect([...patched.pageObjects]).toEqual([...plain.pageObjects]);
          const done = materializeState(patched);
          expect(isPatched(done.pageObjects)).toBe(false);
          expect(toDocumentSnapshot(done, 's', 0)).toEqual(toDocumentSnapshot(plain, 's', 0));
          if (rng.int(0, 1) === 0) patched = done;
        }
      }
      expect(views).toBeGreaterThan(5);
      for (const old of kept) expect(old.state.pageObjects.get(old.id)?.z).toBe(old.z);
    },
    60_000,
  );
});
