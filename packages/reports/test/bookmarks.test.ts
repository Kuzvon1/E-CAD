import { describe, expect, it } from 'vitest';
import { PdfBookmarkLimits } from '@ecad/core';
import type {
  DocumentSnapshot,
  EntityId,
  Page,
  PdfBookmark,
  ProjectPageOrder,
  ReportDefinition,
  StructureAspect,
  StructureNode,
} from '@ecad/core';
import { buildEmptySnapshot, buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { buildProjectBookmarks, buildProjectPageOrder } from '../src/index';
import { defId, pageSetOf, withDefinitions } from './articles';
import { stateOf } from './foerderband';

/** Lesezeichenbaum des Projekt-PDF (M9 T4, ADR 0051). Die Erwartungen sind von Hand geschrieben. */

const id = (group: number, n: number): EntityId =>
  `0000000${group}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

const node = (
  n: number,
  aspect: StructureAspect,
  code: string,
  description: string,
  parent: number | null = null,
): StructureNode => ({
  id: id(1, n),
  aspect,
  code,
  description,
  parentId: parent === null ? null : id(1, parent),
  sortOrder: n,
});

const page = (
  n: number,
  fn: number | null,
  loc: number | null,
  number: number,
  title: string,
): Page => ({
  id: id(2, n),
  kind: 'schematic',
  functionNodeId: fn === null ? null : id(1, fn),
  locationNodeId: loc === null ? null : id(1, loc),
  number,
  title,
  format: 'A3',
  orientation: 'landscape',
  templateId: null,
  gridSize: null,
  fieldValues: {},
});

const report = (
  n: number,
  reportKind: ReportDefinition['reportKind'],
  section: 'front' | 'back',
): ReportDefinition => ({
  id: defId(n),
  reportKind,
  section,
  sortIndex: n,
  title: '',
  templateId: null,
  filter: {},
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
});

const titles: Readonly<Record<string, string>> = {
  [defId(1)]: 'Deckblatt',
  [defId(2)]: 'Inhaltsverzeichnis',
  [defId(3)]: 'Kabelplan',
  [defId(4)]: 'Stückliste',
};

const options = {
  language: 'de',
  reportTitle: (definitionId: EntityId) => titles[definitionId] ?? '?',
} as const;

function snapshotOf(
  structureNodes: readonly StructureNode[],
  pages: readonly Page[],
  reportDefinitions: readonly ReportDefinition[] = [],
): DocumentSnapshot {
  return {
    ...buildEmptySnapshot(),
    structureNodes: [...structureNodes],
    pages: [...pages],
    reportDefinitions: [...reportDefinitions],
  };
}

const flatten = (bookmarks: readonly PdfBookmark[], depth = 1): [PdfBookmark, number][] =>
  bookmarks.flatMap((b): [PdfBookmark, number][] => [
    [b, depth],
    ...flatten(b.children ?? [], depth + 1),
  ]);

/** Absichtlich durcheinander angegeben. */
const exampleSnapshot = () =>
  snapshotOf(
    [
      node(3, 'function', 'M2', 'Antrieb', 1),
      node(1, 'function', 'A1', 'Förderanlage'),
      node(2, 'location', 'S1', 'Schaltschrank'),
      node(4, 'function', 'B1', 'ohne Seiten'),
    ],
    [
      page(1, 3, null, 3, 'Motor'),
      page(2, 1, 2, 1, ''),
      page(3, null, null, 1, 'Übersicht'),
      page(4, 1, null, 2, 'Einspeisung'),
      page(5, null, 2, 1, 'Aufbau'),
    ],
    [
      report(1, 'coverSheet', 'front'),
      report(2, 'tableOfContents', 'front'),
      report(3, 'cablePlan', 'front'),
      report(4, 'billOfMaterials', 'back'),
    ],
  );

function exampleOrder(): { order: ProjectPageOrder; bookmarks: readonly PdfBookmark[] } {
  const state = stateOf(exampleSnapshot());
  // Kabelplan ohne Seiten.
  const counts = new Map([
    [defId(1), 1],
    [defId(2), 2],
    [defId(4), 2],
  ]);
  const order = buildProjectPageOrder(state, counts);
  return { order, bookmarks: buildProjectBookmarks(state, order, options) };
}

describe('buildProjectBookmarks', () => {
  it('Berichte vorn und hinten, mehrstufige Funktion, Ort, Seite ohne Struktur (Abnahme 1)', () => {
    expect(exampleOrder().bookmarks).toEqual([
      { title: 'Deckblatt', pageIndex: 0 },
      { title: 'Inhaltsverzeichnis', pageIndex: 1 },
      {
        title: 'Ohne Zuordnung',
        pageIndex: 3,
        children: [{ title: '1 Übersicht', pageIndex: 3 }],
      },
      {
        title: '+S1 Schaltschrank',
        pageIndex: 4,
        children: [{ title: '1 Aufbau', pageIndex: 4 }],
      },
      {
        title: '=A1 Förderanlage',
        pageIndex: 5,
        children: [
          { title: '2 Einspeisung', pageIndex: 5 },
          { title: '+S1 Schaltschrank', pageIndex: 6, children: [{ title: '1', pageIndex: 6 }] },
          { title: '=A1=M2 Antrieb', pageIndex: 7, children: [{ title: '3 Motor', pageIndex: 7 }] },
        ],
      },
      { title: 'Stückliste', pageIndex: 8 },
    ]);
  });

  it('jeder pageIndex zeigt auf den richtigen Eintrag der Reihenfolge (Abnahme 2)', () => {
    const { order, bookmarks } = exampleOrder();
    const refs = flatten(bookmarks).map(([b]) => [b.title, order.entries[b.pageIndex]?.ref]);
    const p = (n: number) => ({ type: 'page', pageId: id(2, n) });
    const r = (n: number) => ({ type: 'report', definitionId: defId(n), index: 1 });
    expect(refs).toEqual([
      ['Deckblatt', r(1)],
      ['Inhaltsverzeichnis', r(2)],
      ['Ohne Zuordnung', p(3)],
      ['1 Übersicht', p(3)],
      ['+S1 Schaltschrank', p(5)],
      ['1 Aufbau', p(5)],
      ['=A1 Förderanlage', p(4)],
      ['2 Einspeisung', p(4)],
      ['+S1 Schaltschrank', p(2)],
      ['1', p(2)],
      ['=A1=M2 Antrieb', p(1)],
      ['3 Motor', p(1)],
      ['Stückliste', r(4)],
    ]);
  });

  it('Beispielschrank mit Standardberichten: jede Seite genau einmal, in Blattreihenfolge', () => {
    const { state, set } = pageSetOf(withDefinitions(buildGoldenCabinetDocument()));
    const bookmarks = buildProjectBookmarks(state, set.order, {
      language: 'de',
      reportTitle: (d) => d,
    });
    const all = flatten(bookmarks).map(([b]) => b);
    const pageLeaves = all.filter(
      (b) => b.children === undefined && set.order.entries[b.pageIndex]?.ref.type === 'page',
    );
    expect(pageLeaves.map((b) => b.pageIndex)).toEqual(
      set.order.entries.flatMap((e, i) => (e.ref.type === 'page' ? [i] : [])),
    );
    for (const b of pageLeaves) {
      const entry = set.order.entries[b.pageIndex];
      const ref = entry?.ref;
      const source = ref?.type === 'page' ? state.pages.get(ref.pageId) : undefined;
      expect(b.title).toBe(`${String(source?.number)} ${entry?.title ?? ''}`.trimEnd());
    }
    for (const b of all) {
      if (b.children !== undefined) expect(b.pageIndex).toBe(b.children[0]?.pageIndex);
    }
    const reportEntries = all.filter((b) => set.order.entries[b.pageIndex]?.ref.type === 'report');
    expect(reportEntries.map((b) => b.title)).toEqual(
      [...set.pages.entries()].filter(([, p]) => p.length > 0).map(([d]) => d),
    );
  });

  it('englisch: Überschrift der Seiten ohne Struktur aus dem Katalog', () => {
    const state = stateOf(snapshotOf([], [page(1, null, null, 1, 'Cover')]));
    const order = buildProjectPageOrder(state, new Map(), 'en');
    expect(buildProjectBookmarks(state, order, { ...options, language: 'en' })).toEqual([
      { title: 'Unassigned', pageIndex: 0, children: [{ title: '1 Cover', pageIndex: 0 }] },
    ]);
  });

  it('zu tiefe Struktur: höchstens maxDepth Ebenen, keine Seite geht verloren', () => {
    // 8 Funktionsebenen + 8 Ortsebenen + Seite = 17 Ebenen.
    const chain = (first: number, aspect: StructureAspect) =>
      Array.from({ length: 8 }, (_, i) =>
        node(
          first + i,
          aspect,
          `${aspect === 'function' ? 'F' : 'O'}${i + 1}`,
          '',
          i === 0 ? null : first + i - 1,
        ),
      );
    const state = stateOf(
      snapshotOf(
        [...chain(1, 'function'), ...chain(21, 'location')],
        Array.from({ length: 8 }, (_, i) => page(i + 1, 8, 21 + i, 1, `S${i + 1}`)),
      ),
    );
    const order = buildProjectPageOrder(state, new Map());
    const all = flatten(buildProjectBookmarks(state, order, options));
    expect(Math.max(...all.map(([, depth]) => depth))).toBe(PdfBookmarkLimits.maxDepth);
    const leafIndexes = all.filter(([b]) => b.children === undefined).map(([b]) => b.pageIndex);
    expect(leafIndexes).toEqual(order.entries.map((_, i) => i));
  });

  it('zu viele Einträge: Ebenen entfallen, bis maxTotal eingehalten ist', () => {
    const nodes: StructureNode[] = [];
    const pages: Page[] = [];
    // 1500 Ketten zu 8 Knoten mit je einer Seite: 13 500 Einträge ungekürzt.
    for (let c = 0; c < 1_500; c++) {
      for (let level = 0; level < 8; level++) {
        const n = c * 8 + level + 1;
        nodes.push(node(n, 'function', `C${n}`, '', level === 0 ? null : n - 1));
      }
      pages.push(page(c + 1, c * 8 + 8, null, 1, ''));
    }
    const state = stateOf(snapshotOf(nodes, pages));
    const order = buildProjectPageOrder(state, new Map());
    const all = flatten(buildProjectBookmarks(state, order, options));
    expect(all.length).toBeLessThanOrEqual(PdfBookmarkLimits.maxTotal);
    expect(all.filter(([b]) => b.children === undefined)).toHaveLength(1_500);
  });
});
