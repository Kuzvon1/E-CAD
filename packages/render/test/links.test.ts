import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  DocumentSnapshot,
  DocumentState,
  EntityId,
  PageDisplayList,
  PageLink,
  ReportSceneContext,
  SceneContext,
} from '@ecad/core';
import {
  BuiltinIds,
  approximateTextMetrics,
  computeCrossReferences,
  getObjectReferencePoint,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  buildGoldenTerminalCableDocument,
} from '@ecad/core/test-support';
import {
  buildConnectionList,
  createReportBuildContext,
  extendBuildContext,
  formatReportTable,
  layoutReportPages,
} from '../../reports/src/index';
import {
  buildPageDisplayList,
  buildReportPageDisplayList,
  displayListToSvg,
  reportPageId,
} from '../src/index';
import { projectInfo, sceneContext, stateOf } from './helpers';

/** M15 T3 (ADR 0093): `PageDisplayList.links` aus Querverweisen und Berichtszellen. */

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

function expectGolden(name: string, actual: string): void {
  const file = join(dir, name);
  if (update) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, actual, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('fehlt');
  return value;
}

const linked = (state: DocumentState): SceneContext => ({
  ...sceneContext(state, 'print'),
  links: true,
});

const pageIds = (state: DocumentState): EntityId[] => [...state.pages.keys()];

/** Eine Zeile je Sprung: Seite, Fläche, Zielseite (Nummer) und Zielpunkt. */
function linkLines(state: DocumentState, lists: readonly PageDisplayList[]): string {
  const number = (id: string): string => String(state.pages.get(id)?.number ?? id);
  return lists
    .flatMap((list) =>
      (list.links ?? []).map(
        ({ box, target }) =>
          `Seite ${number(list.pageId)} [${String(box.minX)},${String(box.minY)},${String(box.maxX)},${String(box.maxY)}] -> Seite ${number(target.pageId)} (${String(target.point?.x)},${String(target.point?.y)})`,
      ),
    )
    .map((line) => `${line}\n`)
    .join('');
}

const inside = (link: PageLink, x: number, y: number): boolean =>
  x >= link.box.minX && x <= link.box.maxX && y >= link.box.minY && y <= link.box.maxY;

describe.each([
  ['page-xref', buildGoldenCrossReferenceDocument],
  ['page-foerderband', buildGoldenTerminalCableDocument],
] as const)('Schaltplan %s', (name, build: () => DocumentSnapshot) => {
  const state = stateOf(build());
  const model = computeCrossReferences(state);
  const lists = pageIds(state).map((id) => buildPageDisplayList(id, linked(state)));

  it('ohne links dieselbe Liste ohne das Feld; SVG übergeht die Sprünge', () => {
    for (const list of lists) {
      const plain = buildPageDisplayList(list.pageId, sceneContext(state, 'print'));
      expect('links' in plain).toBe(false);
      const { links, ...rest } = list;
      expect(rest).toEqual(plain);
      expect(displayListToSvg(list)).toBe(displayListToSvg(plain));
      expect(links === undefined || links.length > 0).toBe(true);
    }
  });

  it('jede Fläche liegt über dem Text eines Querverweises und zeigt auf dessen Objekt', () => {
    let count = 0;
    for (const list of lists) {
      for (const link of list.links ?? []) {
        // Gegen das Modell: Texte im Feld, und unter den Zielen der Quelle das mit diesem Text und Ort.
        const items = list.items.filter((i) => i.role === 'crossReference');
        const hits = items.flatMap((item) =>
          item.commands.flatMap((c) =>
            c.op === 'text' && inside(link, c.x, c.y) && item.source.type === 'object'
              ? [{ objectId: item.source.objectId, text: c.text }]
              : [],
          ),
        );
        expect(hits.length, JSON.stringify(link)).toBeGreaterThan(0);
        const targets = hits.flatMap(({ objectId, text }) => {
          const refs = must(model.getObjectReferences(objectId));
          return allTargets(refs).filter((t) => text.includes(t.text));
        });
        const match = targets.find((t) => {
          const point = getObjectReferencePoint(state, t.objectId);
          return (
            t.pageId === link.target.pageId &&
            point?.x === link.target.point?.x &&
            point?.y === link.target.point?.y
          );
        });
        expect(match, JSON.stringify({ link, hits })).toBeDefined();
        count++;
      }
    }
    expect(count).toBeGreaterThan(0);
    expectGolden(`${name}.links.txt`, linkLines(state, lists));
  });

  it('nicht druckbarer Layer der Querverweise: keine Sprünge', () => {
    const snapshot = build();
    const hidden = stateOf({
      ...snapshot,
      layers: snapshot.layers.map((l) =>
        l.id === BuiltinIds.layers.crossReferences ? { ...l, printable: false } : l,
      ),
    });
    for (const purpose of ['screen', 'print'] as const) {
      for (const id of pageIds(hidden)) {
        const list = buildPageDisplayList(id, { ...sceneContext(hidden, purpose), links: true });
        expect(list.links).toBeUndefined();
      }
    }
  });
});

/** Alle Ziele in einem Eintrag des Querverweismodells, gleich welcher Art. */
function allTargets(value: unknown): { objectId: EntityId; pageId: EntityId; text: string }[] {
  if (Array.isArray(value)) return value.flatMap(allTargets);
  if (typeof value !== 'object' || value === null) return [];
  const v = value as Record<string, unknown>;
  const own =
    typeof v['objectId'] === 'string' &&
    typeof v['pageId'] === 'string' &&
    typeof v['text'] === 'string'
      ? [v as { objectId: EntityId; pageId: EntityId; text: string }]
      : [];
  return [...own, ...Object.values(v).flatMap(allTargets)];
}

describe('Gegenrichtungen', () => {
  const state = stateOf(buildGoldenCrossReferenceDocument());
  const all = pageIds(state).flatMap((id) => {
    const list = buildPageDisplayList(id, linked(state));
    return (list.links ?? []).map((link) => ({ from: list, link }));
  });
  const sources = (kind: string): EntityId[] =>
    [...state.pageObjects.values()].filter((o) => o.kind === kind).map((o) => o.id);

  /** Objekte, deren Querverweis-Text in der Fläche liegt. */
  const sourceOf = ({ from, link }: (typeof all)[number]): EntityId[] =>
    from.items.flatMap((item) =>
      item.role === 'crossReference' &&
      item.source.type === 'object' &&
      item.commands.some((c) => c.op === 'text' && inside(link, c.x, c.y))
        ? [item.source.objectId]
        : [],
    );
  const at = (pageId: string, point: { x: number; y: number } | null): EntityId =>
    must(
      [...state.pageObjects.values()].find((o) => {
        const p = getObjectReferencePoint(state, o.id);
        return o.pageId === pageId && p?.x === point?.x && p?.y === point?.y;
      }),
    ).id;
  const pairs = all.map((entry) => ({
    from: must(sourceOf(entry)[0]),
    to: at(entry.link.target.pageId, entry.link.target.point),
  }));
  const kindOf = (id: EntityId): string => must(state.pageObjects.get(id)).kind;

  it.each(['symbol', 'continuation', 'potentialConnector'])('%s: Hin und zurück', (kind) => {
    const own = pairs.filter((p) => kindOf(p.from) === kind);
    expect(own.length).toBeGreaterThan(0);
    expect(sources(kind).length).toBeGreaterThan(0);
    for (const { from, to } of own) {
      expect(kindOf(to)).toBe(kind);
      // Spule ↔ Kontakt und beide Seiten einer Unterbrechungsstelle: vom Ziel führt ein Sprung zurück.
      if (kind !== 'potentialConnector') {
        expect(
          pairs.some((p) => p.from === to && p.to === from),
          `${from} -> ${to}`,
        ).toBe(true);
      }
    }
  });
});

describe('Berichtsseiten', () => {
  const state = stateOf(buildGoldenTerminalCableDocument());
  const build = extendBuildContext(createReportBuildContext(state), { links: true });
  const layouts = layoutReportPages(
    formatReportTable(buildConnectionList(build), {
      language: 'de',
      decimalSeparator: ',',
      links: true,
    }),
    { state, settings: state.settings.reports, metrics: approximateTextMetrics },
  );
  const scene: ReportSceneContext = {
    state,
    projectInfo,
    language: 'de',
    translate: (key) => key,
  };

  it('Objektziele werden zu Seite und Bezugspunkt, Seitenziele bleiben', () => {
    const page = must(layouts[0]);
    const list = buildReportPageDisplayList(page, scene);
    expect(list.links).toHaveLength(must(page.links).length);
    list.links?.forEach((link, i) => {
      const source = must(page.links?.[i]);
      if (source.target.type !== 'object') throw new Error('Objektziel erwartet');
      const object = must(state.pageObjects.get(source.target.objectId));
      expect(link).toEqual({
        box: source.box,
        target: { pageId: object.pageId, point: getObjectReferencePoint(state, object.id) },
      });
    });
    const other = buildReportPageDisplayList(
      {
        ...page,
        links: [
          { box: must(page.links?.[0]).box, target: { type: 'page', pageId: reportPageId(page) } },
          { box: must(page.links?.[0]).box, target: { type: 'object', objectId: 'gone' } },
        ],
      },
      scene,
    );
    expect(other.links?.map((l) => l.target)).toEqual([
      { pageId: reportPageId(page), point: null },
    ]);
  });

  it('ohne Sprünge im Seitenmodell kein Feld links', () => {
    const { links: _links, ...plain } = must(layouts[0]);
    expect('links' in buildReportPageDisplayList(plain, scene)).toBe(false);
  });
});
