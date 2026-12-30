import { describe, expect, it } from 'vitest';
import {
  computePagePaths,
  getObjectReferencePoint,
  getPathAt,
  resolveArticleUsages,
} from '@ecad/core';
import type {
  ArticleReportBuildContext,
  DocumentState,
  EntityId,
  ReportDefinition,
  ReportGraphic,
  ReportPageLayout,
  ReportPageLink,
  ReportRow,
  ReportTable,
  ReportTemplateBody,
} from '@ecad/core';
import { buildGoldenArticleDocument, buildGoldenPlcDocument } from '@ecad/core/test-support';
import {
  applyReportTemplate,
  buildConnectionList,
  buildDeviceList,
  buildPlcAssignmentList,
  buildProjectPageOrder,
  buildReportPageSet,
  buildTerminalPlan,
  createReportBuildContext,
  extendBuildContext,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutReportPages,
} from '../src/index';
import { reportPageId } from '../../render/src/scene/reportPage';
import { ReportMaxCellLength, splitLongRows } from '../src/split';
import { articleContext, defaultDefinitions, projectInfo, withDefinitions } from './articles';
import { foerderbandContext, stateOf } from './foerderband';
import { expectGoldenPages, layoutContext } from './helpers';

/** M15 T3 (ADR 0093): Sprungziele in Berichten und ihre Klickflächen. */

const de = { language: 'de', decimalSeparator: ',' } as const;
const linked = { ...de, links: true } as const;

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('fehlt');
  return value;
}

const ctx = extendBuildContext(foerderbandContext(), { links: true });
const state = ctx.state;

type Text = Extract<ReportGraphic, { kind: 'text' }>;

/** Texte, deren Anker in der Fläche liegt. */
const textsIn = (page: ReportPageLayout, box: ReportPageLink['box']): Text[] =>
  page.graphics.filter(
    (g): g is Text =>
      g.kind === 'text' && g.x >= box.minX && g.x <= box.maxX && g.y > box.minY && g.y < box.maxY,
  );

/** Alle Texte der Tabellenzeile, in der die Fläche liegt (gleiches Höhenband, ganze Breite). */
const rowTexts = (page: ReportPageLayout, box: ReportPageLink['box']): string[] =>
  textsIn(page, { ...box, minX: 0, maxX: 1_000_000 }).map((g) => g.text);

const objectOf = (link: ReportPageLink): EntityId => {
  if (link.target.type !== 'object') throw new Error('Objektziel erwartet');
  return link.target.objectId;
};

/** Seitennummer und Pfad des Zielobjekts, unabhängig vom Berichtsweg aus dem Modell gerechnet. */
function pathOf(s: DocumentState, objectId: EntityId): string {
  const o = must(s.pageObjects.get(objectId));
  const point = must(getObjectReferencePoint(s, objectId));
  const column = must(getPathAt(computePagePaths(s, o.pageId), point.x));
  return `${String(must(s.pages.get(o.pageId)).number)}.${column.label}`;
}

/** Jede Klickfläche enthält genau den Pfadtext ihres Ziels. */
function expectLinksOverPaths(s: DocumentState, pages: readonly ReportPageLayout[]): number {
  let count = 0;
  for (const page of pages) {
    for (const link of page.links ?? []) {
      const texts = textsIn(page, link.box).map((g) => g.text);
      expect(texts.join(''), JSON.stringify(link)).toContain(pathOf(s, objectOf(link)));
      count++;
    }
  }
  return count;
}

const filled = (table: ReportTable, keys: readonly string[]): number =>
  table.groups
    .flatMap((g) => g.rows)
    .reduce(
      (n, row) =>
        n +
        keys.filter((k) => row.cells[table.columns.findIndex((c) => c.key === k)] !== '').length,
      0,
    );

const template = (
  kind: ReportTemplateBody['reportKind'],
  change: (t: ReportTemplateBody) => Partial<ReportTemplateBody>,
): ReportTemplateBody => {
  const base = getBuiltinReportTemplate(kind, 'de');
  return { ...base, ...change(base) };
};

describe('ohne links', () => {
  it('Modelle, Zeilen und Seiten tragen keine neuen Felder', () => {
    const plain = foerderbandContext();
    const models = [
      buildTerminalPlan(plain),
      buildConnectionList(plain),
      buildDeviceList(articleContext()),
    ];
    for (const model of models) {
      expect(JSON.stringify(model)).not.toMatch(/ObjectId"|targetPageId/);
      const table = formatReportTable(model, de);
      expect(table.groups.flatMap((g) => g.rows).some((r) => 'targets' in r)).toBe(false);
      const pages = layoutReportPages(table, layoutContext(undefined, plain.state));
      expect(pages.some((p) => 'links' in p)).toBe(false);
    }
  });

  it('Modelle mit Zielen, aber Format ohne links: keine Ziele in den Zeilen', () => {
    const table = formatReportTable(buildTerminalPlan(ctx), de);
    expect(table.groups.flatMap((g) => g.rows).some((r) => 'targets' in r)).toBe(false);
  });
});

describe('Klickflächen über ihrem Text', () => {
  it('Klemmenplan: je Pfadangabe ein Sprung zur Klemme dieser Zeile', () => {
    const model = buildTerminalPlan(ctx);
    const table = formatReportTable(model, linked);
    const pages = layoutReportPages(table, layoutContext(undefined, state));
    expect(expectLinksOverPaths(state, pages)).toBe(filled(table, ['path']));
    for (const page of pages) {
      for (const link of page.links ?? []) {
        const object = must(state.pageObjects.get(objectOf(link)));
        if (object.kind !== 'symbol') throw new Error('Symbol erwartet');
        const entries = Object.values(object.stripAssignments ?? {}).map((a) => a.entryId);
        const names = entries.map((id) => {
          const entry = must(state.stripEntries.get(id));
          return entry.kind === 'accessory' ? '' : entry.name;
        });
        const row = rowTexts(page, link.box);
        expect(
          names.some((n) => row.includes(n)),
          row.join('|'),
        ).toBe(true);
      }
    }
    expectGoldenPages('foerderband.terminal-plan.links.pages.json', pages);
  });

  it('Verbindungsliste: Von- und Nach-Pfad springen zum jeweiligen Ende', () => {
    const table = formatReportTable(buildConnectionList(ctx), linked);
    const pages = layoutReportPages(table, layoutContext(undefined, state));
    expect(expectLinksOverPaths(state, pages)).toBe(filled(table, ['fromPath', 'toPath']));
    const endObjects = (end: (typeof ctx.connections.connections)[number]['from']): EntityId[] => {
      if (end.type === 'pin') return [end.pin.objectId];
      if (end.type === 'potential') return [end.connectorId];
      if (end.type !== 'stripPin') return [];
      return state.getStripEntryUsage(end.entryId).map((u) => u.objectId);
    };
    const fromColumn = table.columns.findIndex((c) => c.key === 'fromPath');
    let checked = 0;
    for (const page of pages) {
      for (const link of page.links ?? []) {
        const texts = rowTexts(page, link.box);
        const position = Number(texts[0]);
        const connection = must(ctx.connections.connections[position - 1]);
        const paths = (page.links ?? []).filter((l) => l.box.minY === link.box.minY);
        const isFrom = paths[0] === link && paths.length === 2;
        const allowed = isFrom
          ? endObjects(connection.from)
          : [
              ...endObjects(connection.to),
              ...(paths.length === 1 ? endObjects(connection.from) : []),
            ];
        expect(allowed).toContain(objectOf(link));
        checked++;
      }
    }
    expect(fromColumn).toBeGreaterThanOrEqual(0);
    expect(checked).toBeGreaterThan(80);
    expectGoldenPages('foerderband.connection-list.links.pages.json', pages);
  });

  it('Betriebsmittelliste nach Vorlage: Ziele folgen Spaltenfolge, Sortierung und Gruppen', () => {
    const build = extendBuildContext(articleContext(), { links: true });
    const base = formatReportTable(buildDeviceList(build), linked);
    const reordered = template('deviceList', (t) => ({
      columns: [...t.columns].reverse().map((c) => ({ ...c, visible: true })),
      sort: [{ column: 'designation', direction: 'desc' }],
      groupBy: 'function',
    }));
    const table = applyReportTemplate(base, reordered);
    expect(table.columns.map((c) => c.key)).not.toEqual(base.columns.map((c) => c.key));
    const pages = layoutReportPages(table, layoutContext(undefined, build.state));
    expect(expectLinksOverPaths(build.state, pages)).toBe(filled(table, ['path']));
    for (const page of pages) {
      for (const link of page.links ?? []) {
        const deviceId = (build.state.pageObjects.get(objectOf(link)) as { deviceId?: string })
          .deviceId;
        const device = must(build.state.devices.get(must(deviceId)));
        const name = build.formatDevice(device, { mode: 'full' });
        expect(rowTexts(page, link.box)).toContain(name);
      }
    }
    expectGoldenPages(
      'foerderband.device-list.links.pages.json',
      layoutReportPages(base, layoutContext(undefined, build.state)),
    );
  });

  it('SPS-Belegung: Pfad springt zu einer Darstellung des Kanals', () => {
    const plc = extendBuildContext(createReportBuildContext(stateOf(buildGoldenPlcDocument())), {
      links: true,
    });
    const table = formatReportTable(buildPlcAssignmentList(plc), linked);
    const pages = layoutReportPages(table, layoutContext(undefined, plc.state));
    expect(expectLinksOverPaths(plc.state, pages)).toBe(filled(table, ['path']));
    expect(filled(table, ['path'])).toBeGreaterThan(3);
  });

  it('Umbruch über mehrere Seiten: Folgezeilen springen nur dort, wo Zielzelle weiterläuft', () => {
    const table = formatReportTable(buildTerminalPlan(ctx), linked);
    const key = (k: string): number => table.columns.findIndex((c) => c.key === k);
    // Eine Zeile, deren Bemerkung mehrere Seiten füllt, und viele Zeilen davor und danach.
    const long = 'Bemerkung '.repeat(1500);
    const groups = table.groups.map((g, i) => ({
      ...g,
      rows:
        i === 1 ? g.rows.map((r, j) => (j === 0 ? withCell(r, key('remark'), long) : r)) : g.rows,
    }));
    const pages = layoutReportPages({ ...table, groups }, layoutContext(undefined, state));
    const plain = layoutReportPages(table, layoutContext(undefined, state));
    expect(pages.length).toBeGreaterThan(plain.length);
    // Die Kennzeichnung der Fortsetzung bekommt keine Fläche, also bleibt die Zahl der Sprünge gleich.
    const count = (list: readonly ReportPageLayout[]): number =>
      list.reduce((n, p) => n + (p.links?.length ?? 0), 0);
    expect(count(pages)).toBe(count(plain));
    expect(expectLinksOverPaths(state, pages)).toBe(filled(table, ['path']));
  });

  it('Aufgeteilte überlange Zielzelle: Sprung auch auf der Folgezeile, nirgends sonst', () => {
    const table = formatReportTable(buildTerminalPlan(ctx), linked);
    const path = table.columns.findIndex((c) => c.key === 'path');
    const row = must(table.groups[0]?.rows.find((r) => r.targets !== undefined));
    const huge = `${'/1.1, '.repeat(Math.ceil(ReportMaxCellLength / 6) + 10)}/1.1`;
    const split = splitLongRows({
      ...table,
      groups: [{ key: 'x', title: 'x', rows: [withCell(row, path, huge)] }],
    });
    const rows = must(split.groups[0]).rows;
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(r.targets?.[path]).toEqual(row.targets?.[path]);
      expect(r.targets?.filter((t) => t !== null)).toHaveLength(1);
    }
    const long = splitLongRows({
      ...table,
      groups: [
        {
          key: 'x',
          title: 'x',
          rows: [withCell(row, table.columns.length - 1, huge)],
        },
      ],
    });
    const [first, ...rest] = must(long.groups[0]).rows;
    expect(first?.targets?.[path]).not.toBeNull();
    expect(rest.length).toBeGreaterThan(0);
    for (const r of rest) expect(r.targets?.every((t) => t === null)).toBe(true);
  });
});

function withCell(row: ReportRow, index: number, text: string): ReportRow {
  return {
    ...row,
    cells: row.cells.map((c, i) => (i === index ? text : c)),
    ...(row.values === undefined
      ? {}
      : { values: row.values.map((v, i) => (i === index ? text : v)) }),
  };
}

describe('Inhaltsverzeichnis', () => {
  const definitions: ReportDefinition[] = defaultDefinitions();
  const s = stateOf(withDefinitions(buildGoldenArticleDocument(), definitions));
  const build = extendBuildContext(articleContext(undefined, undefined, s), {
    links: true,
  }) as ArticleReportBuildContext;
  const options = {
    build: {
      state: s,
      connectivity: build.connectivity,
      connections: build.connections,
      formatDevice: build.formatDevice,
      usages: resolveArticleUsages(s),
      projectInfo,
      links: true,
    },
    layout: layoutContext(undefined, s),
    language: 'de',
    decimalSeparator: ',',
  } as const;
  const set = buildReportPageSet(s, options);
  const tocId = must(definitions.find((d) => d.reportKind === 'tableOfContents')).id;
  const toc = must(set.pages.get(tocId));

  it('Blatt und Kennzeichen springen auf das Blatt ihrer Zeile', () => {
    const order = set.order.entries;
    let count = 0;
    for (const page of toc) {
      for (const link of page.links ?? []) {
        if (link.target.type !== 'page') throw new Error('Seitenziel erwartet');
        const pageId = link.target.pageId;
        const entry = must(
          order.find(
            (e) =>
              (e.ref.type === 'page'
                ? e.ref.pageId
                : reportPageId({ ...e.ref, reportKind: 'tableOfContents' })) === pageId,
          ),
        );
        const row = rowTexts(page, link.box);
        expect(row[0]).toBe(String(entry.sheet));
        expect(row[1]).toBe(entry.designation);
        expect([String(entry.sheet), entry.designation]).toContain(
          textsIn(page, link.box)[0]?.text,
        );
        count++;
      }
    }
    expect(count).toBe(2 * order.length);
    expectGoldenPages('foerderband.toc.links.pages.json', toc);
  });

  it('Seitensatz ohne links übernimmt keine Seiten mit links', () => {
    const without = buildReportPageSet(
      s,
      { ...options, build: { ...options.build, links: false } },
      { set, changedKinds: new Set() },
    );
    expect(without.reused.size).toBe(0);
    expect([...without.pages.values()].flat().some((p) => p.links !== undefined)).toBe(false);
  });

  it('jede Berichtsart mit Pfadspalte hat im Seitensatz Sprünge', () => {
    const byKind = new Map(
      definitions.map((d) => [
        d.reportKind,
        (set.pages.get(d.id) ?? []).reduce((n, p) => n + (p.links?.length ?? 0), 0),
      ]),
    );
    for (const kind of ['deviceList', 'terminalPlan', 'connectionList', 'tableOfContents'] as const)
      expect(byKind.get(kind), kind).toBeGreaterThan(0);
    for (const kind of ['cablePlan', 'billOfMaterials', 'coverSheet'] as const)
      expect(byKind.get(kind), kind).toBe(0);
    expect(buildProjectPageOrder(s, new Map()).entries.length).toBeGreaterThan(0);
  });
});
