import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  DocumentState,
  EntityChange,
  RevisionChange,
  RevisionComparison,
} from '../../src/index';
import {
  RevisionPerformanceBudget,
  applyChangeSet,
  compareStates,
  createDocumentState,
  diffSnapshots,
  initialRevisionPages,
  mergePageNotes,
  subjectOfEntity,
  toDocumentSnapshot,
} from '../../src/index';
import {
  buildEveryKindDocument,
  buildRandomProject,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
  generatePerfSymbols,
  generateRandomChangeSet,
} from '../../src/test-support/index';
import { buildRevisionStands } from '../fixtures/m10/revision/stands';
import { bestOfMs, def, must } from '../helpers';

declare const console: { log(text: string): void };

const stands = buildRevisionStands();
const before = must(createDocumentState(stands.before));
const after = must(createDocumentState(stands.after));

const summary = (c: RevisionChange, action: string): string =>
  `${c.subject} ${c.subjectId} ${action} ${c.aspects.join(',')}`;
const swapped = (action: string): string =>
  action === 'added' ? 'removed' : action === 'removed' ? 'added' : action;

function expectMirrored(forward: RevisionComparison, backward: RevisionComparison): void {
  expect(backward.changes.map((c) => summary(c, c.action)).sort()).toEqual(
    forward.changes.map((c) => summary(c, swapped(c.action))).sort(),
  );
  expect(backward.pages.map((p) => `${p.pageId} ${p.change}`).sort()).toEqual(
    forward.pages.map((p) => `${p.pageId} ${swapped(p.change)}`).sort(),
  );
}

/** Jede geänderte Entität steht in genau einem Eintrag (Grafik neuer oder gelöschter Blätter beim Blatt). */
function expectComplete(a: DocumentState, b: DocumentState, result: RevisionComparison): void {
  const keys = result.changes.map((c) => `${c.subject} ${c.subjectId}`);
  expect(new Set(keys).size).toBe(keys.length);
  const diff = must(diffSnapshots(toDocumentSnapshot(a, '', 0), toDocumentSnapshot(b, '', 0)));
  const reached = new Set<string>();
  for (const change of diff.changes) {
    if (change.kind === 'revision' || change.kind === 'ruleException') continue;
    const candidates = [change.before, change.after].flatMap((entity) => {
      if (entity === null) return [];
      const ref = subjectOfEntity([b, a], change.kind, entity as never);
      return ref === null ? [] : [`${ref.subject} ${ref.id}`];
    });
    if (change.kind === 'pageObject') {
      const pageId = (change.after ?? change.before)?.pageId ?? '';
      if (a.pages.has(pageId) !== b.pages.has(pageId)) candidates.push(`page ${pageId}`);
    }
    const found = keys.filter((k) => candidates.includes(k));
    expect(found.length, `${change.kind} ${change.id}`).toBeGreaterThan(0);
    for (const k of found) reached.add(k);
  }
  for (const c of result.changes) {
    expect(c.aspects.length, `${c.subject} ${c.designation}`).toBeGreaterThan(0);
    if (c.action !== 'changed') expect(c.fields).toEqual([]);
  }
  expect(keys.filter((k) => !reached.has(k))).toEqual([]);
}

describe('compareStates', () => {
  it('gleicher Stand ergibt nichts, auch neu aufgebaut', () => {
    for (const other of [before, must(createDocumentState(stands.before))]) {
      const result = compareStates(before, other);
      expect(result.changes).toEqual([]);
      expect(result.pages).toEqual([]);
      expect(Object.values(result.counts)).toEqual([0, 0, 0, 0, 0]);
    }
  });

  it('rückwärts sind hinzugefügt und entfernt vertauscht', () => {
    expectMirrored(compareStates(before, after), compareStates(after, before));
  });

  it('Revisionen und Ausnahmen zählen nicht', () => {
    const changed = must(
      applyChangeSet(before, {
        changes: [
          {
            kind: 'revision',
            id: '00000000-0000-4000-8000-00000000aaaa',
            before: null,
            after: {
              id: '00000000-0000-4000-8000-00000000aaaa',
              label: 'A',
              sortIndex: 0,
              status: 'open',
              description: '',
              createdBy: '',
              createdOn: '',
              checkedBy: '',
              checkedOn: '',
              releasedBy: '',
              releasedOn: '',
              pages: [],
              stateChecksum: null,
            },
          },
        ],
      }),
    );
    expect(compareStates(before, changed).changes).toEqual([]);
    expect(compareStates(before, changed).pages).toEqual([]);
  });

  it('100 Zufallsänderungen: jede Entität in genau einem Eintrag, Richtung egal', () => {
    let applied = 0;
    for (let seed = 0; seed < 100; seed++) {
      const start = must(
        createDocumentState(seed % 2 === 0 ? buildEveryKindDocument() : buildRandomProject(seed)),
      );
      const rng = createRng(seed + 1);
      const gen = createSequentialIdGenerator(`rev-random-${String(seed)}`);
      let end = start;
      for (let i = 0; i < 3; i++) {
        const changes: ChangeSet = generateRandomChangeSet(end, rng, gen);
        // Der Generator kennt nicht jede Modellregel; abgelehnte Änderungsmengen zählen nicht.
        const next = applyChangeSet(end, changes);
        if (!next.ok) continue;
        end = next.value;
        applied++;
      }
      const forward = compareStates(start, end);
      expectComplete(start, end, forward);
      expectMirrored(forward, compareStates(end, start));
    }
    expect(applied).toBeGreaterThan(150);
  });

  it('Projektweite Angaben: Seiten mit Schriftfeld sind abgeleitet', () => {
    const end = must(
      applyChangeSet(before, {
        changes: [
          {
            kind: 'property',
            id: 'customer',
            before: null,
            after: { key: 'customer', value: 'Beispiel GmbH' },
          },
        ],
      }),
    );
    const result = compareStates(before, end);
    expect(result.changes.map((c) => [c.subject, c.designation, c.action])).toEqual([
      ['project', 'customer', 'added'],
    ]);
    expect(result.pages.map((p) => p.change)).toEqual(Array(5).fill('derived'));
  });

  it('Name und Beschreibung des Projekts (Review M10 W2)', () => {
    const texts = { name: 'Alt', description: '' };
    const result = compareStates(before, before, {
      before: texts,
      after: { ...texts, name: 'Neu' },
    });
    expect(result.changes).toMatchObject([
      {
        subject: 'project',
        action: 'changed',
        aspects: ['text'],
        fields: [{ field: 'name', before: 'Alt', after: 'Neu' }],
      },
    ]);
    expect(result.counts.text).toBe(1);
    expect(result.pages.map((p) => p.change)).toEqual(Array(5).fill('derived'));
    expect(compareStates(before, before, { before: texts, after: texts }).changes).toEqual([]);
  });

  it('Erstausgabe nennt alle Seiten, Notizen bleiben je Seite', () => {
    const initial = initialRevisionPages(before);
    expect(initial.map((p) => p.designation)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `=A1+S1/${String(n)}`),
    );
    expect(initial.every((p) => p.change === 'initial' && p.note === '')).toBe(true);
    const noted = initial.map((p, i) => (i === 1 ? { ...p, note: 'Text' } : p));
    const merged = mergePageNotes(compareStates(before, after).pages, noted);
    expect(merged.map((p) => p.note)).toEqual(['', 'Text', '', '', '', '']);
  });

  it('Budget: 500 Seiten, 76 500 Objekte, 1 % geändert', () => {
    const base = buildEveryKindDocument();
    const template = def(base.pages[0]);
    const gen = createSequentialIdGenerator('rev-perf');
    const pages = Array.from({ length: 500 }, (_, i) => ({
      ...template,
      id: gen(),
      number: 1_000 + i,
    }));
    // Je Seite 40 Symbole (20 Betriebsmittel mit Spule und Kontakt) und 113 Grafikobjekte.
    const symbols = pages.map((p, i) => generatePerfSymbols(p.id, 40, i + 1));
    const devices = symbols
      .flatMap((s) => s.devices)
      .map((d, i) => ({ ...d, productCode: `K${String(i + 100)}` }));
    let device = 0;
    const instances = symbols.flatMap((s) => {
      const ids = new Map(s.devices.map((d) => [d.id, def(devices[device++]).id]));
      // Alle Seiten benutzen die Projektsymbole (Spule, Kontakt) der ersten.
      return s.objects.map((o, i) => ({
        ...o,
        id: gen(),
        deviceId: ids.get(o.deviceId ?? '') ?? null,
        symbolId: def(def(symbols[0]).projectSymbols[i % 2]).id,
      }));
    });
    const graphics = pages
      .flatMap((p, i) => generatePerfObjects(p.id, 113, i + 1))
      .map((o) => ({ ...o, id: gen() }));
    const start = must(
      createDocumentState({
        ...base,
        pages: [...base.pages, ...pages],
        devices: [...base.devices, ...devices],
        projectSymbols: [...base.projectSymbols, ...def(symbols[0]).projectSymbols],
        pageObjects: [...base.pageObjects, ...instances, ...graphics],
      }),
    );
    const moved = graphics
      .filter((_, i) => i % 100 === 0)
      .map((o): EntityChange => {
        const old = def(start.pageObjects.get(o.id));
        return {
          kind: 'pageObject',
          id: o.id,
          before: old,
          after: { ...old, z: o.z + 1 },
        };
      });
    const renamed = devices
      .filter((_, i) => i % 100 === 0)
      .map((d): EntityChange => {
        const old = def(start.devices.get(d.id));
        return {
          kind: 'device',
          id: d.id,
          before: old,
          after: { ...old, productCode: `${d.productCode}A` },
        };
      });
    const end = must(applyChangeSet(start, { changes: [...moved, ...renamed] }));
    let result = compareStates(before, before);
    const elapsed = bestOfMs(
      3,
      () => {
        result = compareStates(start, end);
      },
      RevisionPerformanceBudget.compareMs,
    );
    console.log(
      `compareStates ${String(start.pages.size)} Seiten, ${String(start.pageObjects.size)} Objekte: ${elapsed.toFixed(0)} ms`,
    );
    expect(result.changes.length).toBe(moved.length + renamed.length);
    expect(elapsed).toBeLessThan(RevisionPerformanceBudget.compareMs);

    // Ungünstigster Fall: Kein Blatt ist selbst bearbeitet, also wird jedes in beiden Ständen verglichen.
    const unrelated = must(
      applyChangeSet(start, {
        changes: [
          {
            kind: 'property',
            id: 'unbenutzt',
            before: null,
            after: { key: 'unbenutzt', value: 'x' },
          },
        ],
      }),
    );
    const full = bestOfMs(
      3,
      () => {
        expect(compareStates(start, unrelated).pages).toEqual([]);
      },
      RevisionPerformanceBudget.compareMs,
    );
    console.log(`compareStates, alle Seitenbilder: ${full.toFixed(0)} ms`);
    expect(full).toBeLessThan(RevisionPerformanceBudget.compareMs);
  }, 60_000);
});
