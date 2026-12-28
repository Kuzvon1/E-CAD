import { describe, expect, it } from 'vitest';
import {
  createDocumentEditor,
  createDocumentState,
  createMacro,
  insertMacro,
  planMacroInsert,
  toDocumentSnapshot,
  validateChangeSet,
  type DocumentState,
  type EntityId,
} from '../../src/index';
import {
  buildEveryKindDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  buildGoldenWiringDocument,
  buildRandomProject,
  createRng,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { canon, def, must } from '../helpers';
import { buildFeeder, MacroId } from './motorFeeder';
import { targetProject } from './helpers';

/** 300 Zufallsausschnitte: Erstellen → Prüfen → Einfügen gelingt oder nennt einen Grund (M11 T4, Abnahme 6). */

const meta = {
  id: MacroId,
  name: 'Zufall',
  description: '',
  category: '',
  keywords: [],
  placeholders: ['leistung', 'funktion'].map((key) => ({
    key,
    kind: 'text' as const,
    label: key,
    defaultValue: '',
    bindings: [],
  })),
  valueSets: [],
};

const sources = (): DocumentState[] => [
  buildFeeder().editor.getState(),
  ...[
    buildGoldenTerminalCableDocument(),
    buildGoldenPlcDocument(),
    buildGoldenWiringDocument(),
    buildEveryKindDocument(),
    ...Array.from({ length: 6 }, (_, i) => buildRandomProject(i + 1)),
  ]
    .map((s) => must(createDocumentState(s)))
    .filter((s) => s.pageObjects.size > 0),
];

describe('Zufallsausschnitte', () => {
  it('gelingen oder nennen einen Grund; das Ergebnis ist gültig und rückgängig zu machen', () => {
    const all = sources();
    const empty = targetProject().editor.getState();
    let inserted = 0;
    const reasons = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const rng = createRng(seed);
      const source = def(all[seed % all.length]);
      const withObjects = [...source.pages.keys()].filter(
        (id) => source.getPageObjectIds(id).length > 0,
      );
      const page = rng.pick(withObjects);
      const probability = rng.pick([0.2, 0.5, 0.8, 1]);
      const ids = source.getPageObjectIds(page).filter(() => rng.bool(probability));
      const created = createMacro(source, ids, meta);
      if (!created.ok) {
        reasons.add(`create ${String(created.error.params?.['reason'])}`);
        expect(created.error.params?.['reason'], `seed ${String(seed)}`).toBeTruthy();
        // Nur eine leere Auswahl darf am Erstellen scheitern
        expect(created.error.params?.['reason'], `seed ${String(seed)}`).toBe('macroEmpty');
        continue;
      }
      const target = rng.bool() ? source : empty;
      const targetPageId: EntityId = rng.pick([...target.pages.keys()]);
      const options = {
        targetPageId,
        position: { x: 4000 + 400 * rng.int(0, 20), y: 4000 + 400 * rng.int(0, 20) },
        values: {},
        builtinLibraries: [],
      };
      const editor = createDocumentEditor(target, {
        generateId: createSequentialIdGenerator(`insert-${String(seed)}`),
        now: () => 0,
      });
      const command = insertMacro(created.value.macro, options);
      const prepared = command.prepare({
        state: target,
        generateId: createSequentialIdGenerator(`prepare-${String(seed)}`),
      });
      const plan = planMacroInsert(target, created.value.macro, options);
      expect(plan.ok, `seed ${String(seed)}`).toBe(prepared.ok);
      if (!prepared.ok) {
        reasons.add(`insert ${String(prepared.error.params?.['reason'])}`);
        expect(prepared.error.params?.['reason'], `seed ${String(seed)}`).toBeTruthy();
        continue;
      }
      expect(validateChangeSet(prepared.value, target), `seed ${String(seed)}`).toEqual({
        ok: true,
        value: undefined,
      });
      const before = canon(target);
      must(editor.execute(command));
      const after = createDocumentState(toDocumentSnapshot(editor.getState(), 'x', 0));
      expect(after.ok ? undefined : after.error, `seed ${String(seed)}`).toBeUndefined();
      must(editor.undo());
      expect(canon(editor.getState()), `seed ${String(seed)}`).toBe(before);
      inserted++;
    }
    expect(inserted, [...reasons].join(', ')).toBeGreaterThan(200);
  });
});
