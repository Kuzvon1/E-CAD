import { describe, expect, it } from 'vitest';
import type { DocumentState } from '../../src/contracts/commands';
import type { PagePathLayout, PathColumn } from '../../src/contracts/crossReference';
import { DefaultProjectSettings, PageFormats } from '../../src/contracts/document';
import type { DesignationStyle, Page, StructureNode } from '../../src/contracts/document';
import type { TitleBlockTemplate } from '../../src/contracts/titleBlock';
import { defaultTitleBlockTemplate } from '../../src/model/defaultTitleBlock';
import {
  computeFrameLayout,
  computePageFrameLayout,
  computePagePaths,
  formatPathReference,
  getPathAt,
} from '../../src/rules/index';

// ---------------------------------------------------------------------------
// Testzustand
// ---------------------------------------------------------------------------

const tpl10: TitleBlockTemplate = {
  ...defaultTitleBlockTemplate,
  id: 'tpl10',
  builtinKey: null,
  name: '10 Pfade',
  definition: {
    ...defaultTitleBlockTemplate.definition,
    frame: {
      ...defaultTitleBlockTemplate.definition.frame,
      zones: { targetSize: 5_000, stripWidth: 500, textHeight: 250, columnCount: 10 },
    },
  },
};
const tplNoZones: TitleBlockTemplate = {
  ...defaultTitleBlockTemplate,
  id: 'tplNoZones',
  builtinKey: null,
  definition: {
    ...defaultTitleBlockTemplate.definition,
    frame: { ...defaultTitleBlockTemplate.definition.frame, zones: null },
  },
};
/** Ränder größer als das Blatt → `computeFrameLayout` wirft. */
const tplBroken: TitleBlockTemplate = {
  ...defaultTitleBlockTemplate,
  id: 'tplBroken',
  builtinKey: null,
  definition: {
    ...defaultTitleBlockTemplate.definition,
    frame: {
      ...defaultTitleBlockTemplate.definition.frame,
      margins: { left: 30_000, top: 500, right: 30_000, bottom: 500 },
    },
  },
};
/** Ungültige Spaltenzahl (am Validator vorbei, z. B. alte/fremde Datei) → keine Pfade. */
const tplBadCount: TitleBlockTemplate = {
  ...tpl10,
  id: 'tplBadCount',
  definition: {
    ...tpl10.definition,
    frame: {
      ...tpl10.definition.frame,
      zones: { targetSize: 5_000, stripWidth: 500, textHeight: 250, columnCount: 0 },
    },
  },
};

const node = (
  id: string,
  aspect: 'function' | 'location',
  code: string,
  parentId: string | null = null,
): StructureNode => ({ id, aspect, code, parentId, description: '', sortOrder: 0 });

const nodes: StructureNode[] = [
  node('fA1', 'function', 'A1'),
  node('fA2', 'function', 'A2'),
  node('fM2', 'function', 'M2', 'fA2'),
  node('lS1', 'location', 'S1'),
  node('lS2', 'location', 'S2'),
];

const page = (
  id: string,
  number: number,
  functionNodeId: string | null,
  locationNodeId: string | null,
  templateId: string | null = defaultTitleBlockTemplate.id,
  orientation: Page['orientation'] = 'landscape',
): Page => ({
  id,
  kind: 'schematic',
  functionNodeId,
  locationNodeId,
  number,
  title: '',
  format: 'A3',
  orientation,
  templateId,
  gridSize: null,
  fieldValues: {},
});

const pages: Page[] = [
  page('p3', 3, 'fA1', 'lS1'),
  page('p5', 5, 'fA1', 'lS1'),
  page('p7', 7, 'fA1', 'lS1', 'tpl10'),
  page('q1', 1, 'fA2', 'lS1'),
  page('r2', 2, 'fA1', 'lS2'),
  page('s4', 4, 'fA2', 'lS2'),
  page('m9', 9, 'fM2', 'lS1'),
  page('n6', 6, null, null),
  page('n8', 8, 'fA1', null),
  page('noTpl', 11, 'fA1', 'lS1', null),
  page('noZones', 12, 'fA1', 'lS1', 'tplNoZones'),
  page('broken', 13, 'fA1', 'lS1', 'tplBroken'),
  page('missingTpl', 14, 'fA1', 'lS1', 'gone'),
  page('badCount', 15, 'fA1', 'lS1', 'tplBadCount'),
  page('a3p', 16, 'fA1', 'lS1', defaultTitleBlockTemplate.id, 'portrait'),
];

function makeState(style: DesignationStyle = 'repeatPrefix') {
  return {
    pages: new Map(pages.map((p) => [p.id, p])),
    titleBlockTemplates: new Map(
      [defaultTitleBlockTemplate, tpl10, tplNoZones, tplBroken, tplBadCount].map((t) => [t.id, t]),
    ),
    structureNodes: new Map(nodes.map((n) => [n.id, n])),
    settings: { ...DefaultProjectSettings, designationStyle: style },
  } satisfies Pick<DocumentState, 'pages' | 'titleBlockTemplates' | 'structureNodes' | 'settings'>;
}
const state = makeState();

// ---------------------------------------------------------------------------
// computePagePaths
// ---------------------------------------------------------------------------

describe('computePagePaths', () => {
  it('Standardvorlage A3 quer: 8 Pfade = Spalten der Feldeinteilung', () => {
    const layout = computePagePaths(state, 'p3');
    const def = defaultTitleBlockTemplate.definition;
    const frame = computeFrameLayout(PageFormats.A3.height, PageFormats.A3.width, def.frame, {
      width: def.titleBlock.width,
      height: def.titleBlock.height,
    });
    expect(layout.pageId).toBe('p3');
    expect(layout.columns).toHaveLength(8);
    layout.columns.forEach((c, i) => {
      const z = frame.zones?.columns[i];
      expect(c).toEqual({
        index: i,
        label: String(i + 1),
        start: z?.start,
        end: z?.end,
        center: z?.center,
      });
    });
  });

  it('Vorlage mit columnCount 10: 10 Pfade, gleich breit', () => {
    const cols = computePagePaths(state, 'p7').columns;
    expect(cols.map((c) => c.label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(new Set(cols.map((c) => c.end - c.start))).toEqual(new Set([3850]));
  });

  it('A3 hoch: Spaltenzahl aus der schmaleren Breite', () => {
    expect(computePagePaths(state, 'a3p').columns).toHaveLength(6);
  });

  it.each([
    ['unbekannte Seite', 'nope'],
    ['Seite ohne Vorlage', 'noTpl'],
    ['Vorlage ohne Feldeinteilung', 'noZones'],
    ['unbrauchbarer Rahmen', 'broken'],
    ['fehlende Vorlage', 'missingTpl'],
    ['ungültige Spaltenzahl in der Vorlage', 'badCount'],
  ])('%s → keine Pfade', (_label, id) => {
    expect(computePagePaths(state, id)).toEqual({ pageId: id, columns: [] });
  });

  it('computePageFrameLayout: null bei unbrauchbarem Rahmen, sonst Layout', () => {
    expect(computePageFrameLayout(state, 'broken')).toBeNull();
    expect(computePageFrameLayout(state, 'p3')?.zones?.columns).toHaveLength(8);
  });
});

// ---------------------------------------------------------------------------
// getPathAt
// ---------------------------------------------------------------------------

describe('getPathAt', () => {
  const col = (index: number, start: number, end: number): PathColumn => ({
    index,
    label: String(index + 1),
    start,
    end,
    center: Math.floor((start + end) / 2),
  });
  const layout: PagePathLayout = {
    pageId: 'x',
    columns: [col(0, 1000, 2000), col(1, 2000, 3000), col(2, 3000, 4000)],
  };

  it.each([
    [-50_000, 0, 'links außerhalb → erster'],
    [999, 0, 'knapp links vom ersten'],
    [1000, 0, 'start gehört zum Pfad'],
    [1999, 0, 'innen'],
    [2000, 1, 'Grenze gehört zum rechten Pfad'],
    [2500, 1, 'Mitte'],
    [3000, 2, 'Grenze'],
    [3999, 2, 'letzter innen'],
    [4000, 2, 'end des letzten → letzter'],
    [90_000, 2, 'rechts außerhalb → letzter'],
  ])('x = %d → Pfad %d (%s)', (x, index) => {
    expect(getPathAt(layout, x)?.index).toBe(index);
  });

  it('leere Einteilung → null', () => {
    expect(getPathAt({ pageId: 'x', columns: [] }, 1234)).toBeNull();
  });

  it('ein einziger Pfad nimmt alles', () => {
    const one: PagePathLayout = { pageId: 'x', columns: [col(0, 0, 10)] };
    for (const x of [-5, 0, 5, 10, 99]) expect(getPathAt(one, x)?.index).toBe(0);
  });

  it('stimmt mit linearer Suche überein (10 Pfade, jede Grenze ±1)', () => {
    const l = computePagePaths(state, 'p7');
    const linear = (x: number): number => {
      const first = l.columns[0];
      if (first !== undefined && x < first.start) return 0;
      const i = l.columns.findIndex((c) => x < c.end);
      return i < 0 ? l.columns.length - 1 : i;
    };
    for (const c of l.columns) {
      for (const x of [c.start - 1, c.start, c.center, c.end - 1, c.end]) {
        expect(getPathAt(l, x)?.index).toBe(linear(x));
      }
    }
  });
});

// ---------------------------------------------------------------------------
// formatPathReference
// ---------------------------------------------------------------------------

describe('formatPathReference', () => {
  const path = (label: string, index = Number(label) - 1): PathColumn => ({
    index,
    label,
    start: 0,
    end: 1,
    center: 0,
  });
  const dot = makeState('dotSeparated');

  it.each([
    ['gleiche Struktur', 'p5', '3', 'p3', '/5.3'],
    ['dieselbe Seite nennt die Seite', 'p3', '2', 'p3', '/3.2'],
    ['andere Funktion', 'q1', '4', 'p3', '=A2/1.4'],
    ['anderer Ort', 'r2', '1', 'p3', '+S2/2.1'],
    ['Funktion und Ort anders', 's4', '6', 'p3', '=A2+S2/4.6'],
    ['zurück von =A2 nach =A1', 'p3', '2', 'q1', '=A1/3.2'],
    ['mehrstufige Funktion (repeatPrefix)', 'm9', '1', 'p3', '=A2=M2/9.1'],
    ['Seite ohne Struktur, Quelle mit Struktur (nichts zu nennen)', 'n6', '1', 'p3', '/6.1'],
    ['Quelle ohne Struktur, Ziel mit Struktur', 'p3', '1', 'n6', '=A1+S1/3.1'],
    // N6: Ort fehlt am Ziel → vollständige Kennung statt `/8.5` (würde als `=A1+S1/8.5` gelesen).
    ['N6: nur Ort fehlt am Ziel → vollständig', 'n8', '5', 'p3', '=A1/8.5'],
    ['N6: Ort fehlt, Funktion weicht ab → vollständig', 'n8', '5', 'q1', '=A1/8.5'],
    ['N6: Ziel ohne Ort, Quelle ohne Ort → nur Seite', 'n8', '5', 'n8', '/8.5'],
    ['N6: Quelle ohne Ort, Ziel mit Ort → Ort genannt', 'p3', '2', 'n8', '+S1/3.2'],
    ['zweistelliger Pfad', 'p7', '10', 'p3', '/7.10'],
    ['unbekannte Quellseite → vollständig', 'p5', '3', 'nope', '=A1+S1/5.3'],
  ])('%s', (_label, toPage, label, fromPage, expected) => {
    expect(formatPathReference(state, { pageId: toPage, path: path(label) }, fromPage)).toBe(
      expected,
    );
  });

  it('Seite ohne Pfadeinteilung → nur Seite', () => {
    expect(formatPathReference(state, { pageId: 'noTpl', path: null }, 'p3')).toBe('/11');
    expect(formatPathReference(state, { pageId: 's4', path: null }, 'p3')).toBe('=A2+S2/4');
  });

  it('Schreibweise dotSeparated', () => {
    expect(formatPathReference(dot, { pageId: 'm9', path: path('1') }, 'p3')).toBe('=A2.M2/9.1');
    expect(formatPathReference(dot, { pageId: 's4', path: path('2') }, 'p3')).toBe('=A2+S2/4.2');
    expect(formatPathReference(dot, { pageId: 'p5', path: path('3') }, 'p3')).toBe('/5.3');
  });

  it('unbekannte Zielseite → leerer Text', () => {
    expect(formatPathReference(state, { pageId: 'nope', path: path('1') }, 'p3')).toBe('');
  });

  it('Zusammenspiel: Pfad aus computePagePaths/getPathAt', () => {
    const l = computePagePaths(state, 'p7');
    const c = l.columns[5];
    expect(c).toBeDefined();
    const p = getPathAt(l, c?.center ?? 0);
    expect(formatPathReference(state, { pageId: 'p7', path: p }, 'q1')).toBe('=A1/7.6');
  });
});
