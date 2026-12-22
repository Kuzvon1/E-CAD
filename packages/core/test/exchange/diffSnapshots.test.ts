import { describe, expect, it } from 'vitest';
import {
  EntityKinds,
  applyChangeSet,
  canonicalJson,
  createDocumentState,
  diffSnapshots,
  toDocumentSnapshot,
  type ChangeSet,
  type DocumentSnapshot,
  type DocumentState,
} from '../../src/index';
import * as support from '../../src/test-support/index';
import { must } from '../helpers';

/** M9 T3-3: `diffSnapshots(neu, x)` angewandt ergibt `x`. */

const golden = Object.entries(support)
  .filter(([name]) => /^buildGolden\w*Document$/.test(name))
  .map(([name, build]) => [name, build as () => DocumentSnapshot] as const);

const stateOf = (s: DocumentSnapshot): DocumentState => must(createDocumentState(s));
const normalized = (s: DocumentSnapshot): string =>
  canonicalJson(toDocumentSnapshot(stateOf(s), '', 0));

/** Wendet den Unterschied auf `from` an und vergleicht Schnappschuss und abgeleitete Reihenfolgen. */
function roundTrip(from: DocumentSnapshot, to: DocumentSnapshot): ChangeSet {
  const cs = must(diffSnapshots(from, to));
  const result = must(applyChangeSet(stateOf(from), cs));
  expect(canonicalJson(toDocumentSnapshot(result, '', 0))).toBe(normalized(to));
  const target = stateOf(to);
  for (const id of target.pages.keys()) {
    expect(result.getPageObjectIds(id)).toEqual(target.getPageObjectIds(id));
  }
  for (const id of target.terminalStrips.keys()) {
    expect(result.getStripEntryIds(id)).toEqual(target.getStripEntryIds(id));
  }
  return cs;
}

const created = new Set<string>();

describe('diffSnapshots', () => {
  const fresh = support.buildNewProjectSnapshot();

  it('findet alle acht Golden-Projekte', () => {
    expect(golden.length).toBeGreaterThanOrEqual(8);
  });

  it.each([...golden, ['buildEveryKindDocument', support.buildEveryKindDocument] as const])(
    'neues Projekt → %s',
    (_name, build) => {
      for (const c of roundTrip(fresh, build()).changes) {
        if (c.before === null) created.add(c.kind);
      }
    },
  );

  it('legt dabei jede Entitätsart außer den Einstellungen an', () => {
    expect([...created].sort()).toEqual(EntityKinds.filter((k) => k !== 'settings').sort());
  });

  it('neues Projekt → 100 Zufallsprojekte', () => {
    const distinct = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      const x = support.buildRandomProject(seed);
      distinct.add(normalized(x));
      roundTrip(fresh, x);
    }
    expect(distinct.size).toBeGreaterThan(90);
  }, 60_000);

  it('zwischen verwandten Zufallsprojekten und zurück: ändert und löscht jede Art, die das kann', () => {
    const updated = new Set<string>();
    const deleted = new Set<string>();
    const note = (cs: ChangeSet): void => {
      for (const c of cs.changes) {
        if (c.before !== null && c.after !== null) updated.add(c.kind);
        if (c.after === null) deleted.add(c.kind);
      }
    };
    const full = support.buildEveryKindDocument();
    // Alles wieder weg: zurück zum neuen Projekt.
    note(roundTrip(full, fresh));
    for (let seed = 0; seed < 100; seed += 10) {
      const x = support.buildRandomProject(seed);
      note(roundTrip(full, x));
      note(roundTrip(x, full));
    }
    expect(deleted.size).toBe(EntityKinds.length - 1); // nur die Einstellungen bleiben
    for (const kind of ['settings', 'property', 'layer', 'page', 'pageObject', 'device']) {
      expect(updated).toContain(kind);
    }
  }, 60_000);

  it('gleiche Stände: leer, auch bei anderer Sitzung und Reihenfolge', () => {
    const x = support.buildEveryKindDocument();
    const shuffled = {
      ...x,
      sessionId: 'anders',
      revision: 7,
      devices: [...x.devices].reverse(),
      pageObjects: [...x.pageObjects].reverse(),
    };
    expect(must(diffSnapshots(x, shuffled)).changes).toEqual([]);
  });

  it('ist nach Entitätsart und ID sortiert', () => {
    const { changes } = must(diffSnapshots(fresh, support.buildEveryKindDocument()));
    const keys = changes.map(
      (c) => `${String(EntityKinds.indexOf(c.kind)).padStart(2, '0')} ${c.id}`,
    );
    expect(keys).toEqual([...keys].sort());
  });

  it('löscht mitgelieferte Layer und Vorlagen nie', () => {
    const { changes } = must(
      diffSnapshots(fresh, { ...fresh, layers: [], titleBlockTemplates: [] }),
    );
    expect(changes).toEqual([]);
  });

  it('ändert einen mitgelieferten Layer als Änderung', () => {
    const layers = fresh.layers.map((l) =>
      l.builtinKey === 'graphics' ? { ...l, color: '#ff0000' } : l,
    );
    const { changes } = must(diffSnapshots(fresh, { ...fresh, layers }));
    expect(changes).toMatchObject([{ kind: 'layer', after: { color: '#ff0000' } }]);
    roundTrip(fresh, { ...fresh, layers });
  });

  it('mehr als maxChanges Änderungen: jsonTooLarge', () => {
    const properties = Array.from({ length: 200_001 }, (_, i) => ({
      key: `k${String(i)}`,
      value: '',
    }));
    expect(diffSnapshots(fresh, { ...fresh, properties })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', params: { reason: 'jsonTooLarge' } },
    });
  });
});
