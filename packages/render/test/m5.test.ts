import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  DisplayItem,
  DocumentSnapshot,
  DrawCommand,
  PageDisplayList,
  ReportGraphic,
  ReportPageLayout,
  ReportSceneContext,
} from '@ecad/core';
import { BuiltinIds, StandardFontMetrics } from '@ecad/core';
import { buildEmptySnapshot, buildGoldenTerminalCable } from '@ecad/core/test-support';
import {
  CapHeightRatio,
  ReportInkColor,
  ReportItemChunkSize,
  ReportVerticalTextRotation,
  buildAffectedItems,
  buildPageDisplayList,
  buildReportPageDisplayList,
  displayListToJson,
  displayListToSvg,
  reportPageId,
} from '../src/index';
import { nonIntegerNumbers, projectInfo, sceneContext, stateOf } from './helpers';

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

const must = <T>(v: T | undefined | null): T => {
  if (v === undefined || v === null) throw new Error('fehlt');
  return v;
};

const objectIdOf = (i: DisplayItem): string | null =>
  i.source.type === 'object' ? i.source.objectId : null;

const textsOf = (commands: readonly DrawCommand[]): string[] =>
  commands.flatMap((c) => (c.op === 'text' ? [c.text] : []));

describe('Kabeldefinitionslinie (M5 T8)', () => {
  const { snapshot, ids } = buildGoldenTerminalCable();
  const state = stateOf(snapshot);
  const cableDefIds = snapshot.pageObjects
    .filter((o) => o.kind === 'cableDefinition')
    .map((o) => o.id);

  it('Golden page-foerderband-1/2 (JSON + SVG), ganzzahlig, Linien sichtbar', () => {
    ids.pages.forEach((pageId, i) => {
      const list = buildPageDisplayList(pageId, sceneContext(state));
      expect(nonIntegerNumbers(list)).toEqual([]);
      const name = `page-foerderband-${String(i + 1)}`;
      expectGolden(`${name}.displaylist.json`, displayListToJson(list));
      expectGolden(`${name}.svg`, displayListToSvg(list));
    });
    const all = ids.pages.flatMap((p) => buildPageDisplayList(p, sceneContext(state)).items);
    const defs = all.filter((i) => cableDefIds.includes(objectIdOf(i) ?? ''));
    expect(defs).toHaveLength(3);
    for (const d of defs) {
      expect(d.layerId).toBe(BuiltinIds.layers.cables);
      expect(d.role).toBeUndefined();
      // Linie + zwei Querstriche, dann Beschriftung (Kennzeichen, Typ, Kurzaufbau)
      expect(d.commands.slice(0, 3).map((c) => c.op)).toEqual(['line', 'line', 'line']);
      expect(textsOf(d.commands).length).toBeGreaterThanOrEqual(2);
    }
    const labels = defs.map((d) => textsOf(d.commands).join(' | ')).sort();
    expect(labels.join('\n')).toContain('-W1');
    expect(labels.join('\n')).toContain('4G1,5');
  });

  it('Strich nach Layer `cables`, Hüllkörper = core-Layout', () => {
    const layer = must(state.layers.get(BuiltinIds.layers.cables));
    const list = buildPageDisplayList(ids.pages[0], sceneContext(state));
    const d = must(list.items.find((i) => cableDefIds.includes(objectIdOf(i) ?? '')));
    const first = must(d.commands[0]);
    if (first.op !== 'line') throw new Error('Linie erwartet');
    expect(first.stroke).toEqual({
      color: layer.color,
      width: layer.lineWidth,
      lineType: layer.lineType,
    });
    for (const c of d.commands) {
      if (c.op === 'line') {
        expect(Math.min(c.x1, c.x2)).toBeGreaterThanOrEqual(d.bounds.minX);
        expect(Math.max(c.y1, c.y2)).toBeLessThanOrEqual(d.bounds.maxY);
      }
    }
  });

  it('Layer `cables` unsichtbar → keine Kabeldefinitionslinien (Bildschirm), Druck nach `printable`', () => {
    const hidden: DocumentSnapshot = {
      ...snapshot,
      layers: snapshot.layers.map((l) =>
        l.id === BuiltinIds.layers.cables ? { ...l, visible: false } : l,
      ),
    };
    const s = stateOf(hidden);
    for (const pageId of ids.pages) {
      const screen = buildPageDisplayList(pageId, sceneContext(s, 'screen'));
      expect(screen.items.some((i) => i.layerId === BuiltinIds.layers.cables)).toBe(false);
    }
    const printed = ids.pages.flatMap(
      (p) => buildPageDisplayList(p, sceneContext(s, 'print')).items,
    );
    expect(printed.filter((i) => i.layerId === BuiltinIds.layers.cables)).toHaveLength(3);
  });

  /** Inkrementelle Items gleich den Items des vollständigen Neuaufbaus. */
  function expectSameAsFull(
    next: DocumentSnapshot,
    change: Parameters<typeof buildAffectedItems>[2],
  ) {
    const s = stateOf(next);
    const res = buildAffectedItems(s, { language: 'de', purpose: 'screen' }, change);
    const full = ids.pages.flatMap((p) => buildPageDisplayList(p, sceneContext(s)).items);
    const changedDefs = res.changed.filter((i) => cableDefIds.includes(objectIdOf(i) ?? ''));
    for (const it of changedDefs) {
      expect(it).toEqual(
        full.find((f) => objectIdOf(f) === objectIdOf(it) && f.role === undefined),
      );
    }
    return { res, changedDefs, state: s };
  }

  it('inkrementell: Kabeltyp umbenannt (`cableTypeIds`) → nur Linien der Kabel dieses Typs', () => {
    const w1 = must(snapshot.cables.find((c) => c.id === ids.cables['W1']));
    const typeId = must(w1.cableTypeId);
    const next: DocumentSnapshot = {
      ...snapshot,
      cableTypes: snapshot.cableTypes.map((t) =>
        t.id === typeId ? { ...t, name: 'Motorleitung neu' } : t,
      ),
    };
    const { res, changedDefs } = expectSameAsFull(next, { cableTypeIds: [typeId] });
    const users = snapshot.cables.filter((c) => c.cableTypeId === typeId).map((c) => c.deviceId);
    const expected = snapshot.pageObjects.filter(
      (o) => o.kind === 'cableDefinition' && users.includes(o.deviceId),
    );
    expect(changedDefs.map(objectIdOf)).toEqual(expected.map((o) => o.id));
    expect(res.changed).toHaveLength(expected.length);
    expect(textsOf(must(changedDefs[0]).commands)).toContain('Motorleitung neu');
  });

  it('inkrementell: Ader geändert (`cableCoreIds`) und Kabel-Device (`deviceIds`)', () => {
    const w2 = must(ids.cables['W2']);
    const core = must(snapshot.cableCores.find((c) => c.cableId === w2 && c.crossSection !== null));
    const next: DocumentSnapshot = {
      ...snapshot,
      cableCores: snapshot.cableCores.map((c) =>
        c.id === core.id ? { ...c, crossSection: 1_500 } : c,
      ),
    };
    const a = expectSameAsFull(next, { cableCoreIds: [core.id] });
    expect(a.changedDefs.length).toBeGreaterThan(0);
    expect(a.res.changed).toHaveLength(a.changedDefs.length);
    // gelöschte Ader: Auflösung über `previous`
    const prevState = stateOf(next);
    const b = expectSameAsFull(snapshot, { cableCoreIds: [core.id], previous: prevState });
    expect(b.changedDefs.map(objectIdOf)).toEqual(a.changedDefs.map(objectIdOf));
    // Kabel-Device (Kennzeichen) wirkt über deviceIds
    const device = must(snapshot.cables.find((c) => c.id === w2)).deviceId;
    const c = expectSameAsFull(snapshot, { deviceIds: [device] });
    expect(c.changedDefs.map(objectIdOf)).toEqual(a.changedDefs.map(objectIdOf));
    // Kabel-Entität (`cableIds`)
    const d = expectSameAsFull(snapshot, { cableIds: [w2] });
    expect(d.changedDefs.map(objectIdOf)).toEqual(a.changedDefs.map(objectIdOf));
  });
});

describe('Review M4 N1: Rolle `crossReference` (M5 T8)', () => {
  it('CapHeightRatio kommt aus dem Contract `StandardFontMetrics`', () => {
    expect(CapHeightRatio).toBe(StandardFontMetrics.capHeightRatio);
  });
});

// ---------------------------------------------------------------------------
// Berichtsseiten
// ---------------------------------------------------------------------------

function syntheticReportPage(overrides?: Partial<ReportPageLayout>): ReportPageLayout {
  const graphics: ReportGraphic[] = [
    {
      kind: 'rect',
      x: 2000,
      y: 2000,
      width: 38_000,
      height: 800,
      strokeWidth: 35,
      fill: '#e6e6e6',
    },
    { kind: 'rect', x: 2000, y: 2800, width: 38_000, height: 700, strokeWidth: null, fill: null },
    { kind: 'line', x1: 2000, y1: 3500, x2: 40_000, y2: 3500, width: 18 },
    { kind: 'line', x1: 8000, y1: 2000, x2: 8000, y2: 6000, width: 18 },
    {
      kind: 'text',
      x: 2100,
      y: 2400,
      text: 'Klemmenleiste',
      height: 250,
      hAlign: 'left',
      vAlign: 'middle',
      rotation: 0,
      maxWidth: null,
    },
    {
      kind: 'text',
      x: 7900,
      y: 3150,
      text: 'Sehr langer Zelltext, der gestaucht werden muss',
      height: 250,
      hAlign: 'right',
      vAlign: 'middle',
      rotation: 0,
      maxWidth: 2000,
    },
    {
      kind: 'text',
      x: 2400,
      y: 5800,
      text: 'Ebene',
      height: 250,
      hAlign: 'left',
      vAlign: 'middle',
      rotation: 90_000,
      maxWidth: null,
    },
    {
      kind: 'text',
      x: 20_000,
      y: 5000,
      text: '1,5 mm² – Ω ± °',
      height: 350,
      hAlign: 'center',
      vAlign: 'baseline',
      rotation: 0,
      maxWidth: null,
    },
  ];
  return {
    reportKind: 'terminalPlan',
    index: 2,
    count: 3,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    title: 'Klemmenplan =A1+S1-X1',
    designation: 'KLP/2',
    functionNodeId: null,
    locationNodeId: null,
    graphics,
    ...overrides,
  };
}

describe('buildReportPageDisplayList (M5 T8)', () => {
  const snapshot = buildEmptySnapshot({ sessionId: 'report' });
  const state = stateOf(snapshot);
  const ctx = (translate: (key: string) => string = (k) => k): ReportSceneContext => ({
    state,
    projectInfo,
    language: 'de',
    translate,
  });

  it('Golden report-page-synthetic (JSON + SVG), deterministisch, ganzzahlig', () => {
    const page = syntheticReportPage();
    const list = buildReportPageDisplayList(page, ctx());
    expect(nonIntegerNumbers(list)).toEqual([]);
    expect(displayListToJson(buildReportPageDisplayList(page, ctx()))).toBe(
      displayListToJson(list),
    );
    expectGolden('report-page-synthetic.displaylist.json', displayListToJson(list));
    expectGolden('report-page-synthetic.svg', displayListToSvg(list));
  });

  it('Aufbau: pageId, Blatt A3 quer, Rahmen dann Inhalt (schwarz, layerId null)', () => {
    const list = buildReportPageDisplayList(syntheticReportPage(), ctx());
    expect(list.pageId).toBe('report:terminalPlan:2');
    expect(reportPageId({ reportKind: 'cablePlan', index: 1 })).toBe('report:cablePlan:1');
    expect([list.sheetWidth, list.sheetHeight]).toEqual([42_000, 29_700]);
    const kinds = list.items.map((i) => i.source.type);
    expect(kinds[0]).toBe('sheet');
    expect(kinds.lastIndexOf('frame')).toBeLessThan(kinds.indexOf('report'));
    const content = list.items.filter((i) => i.source.type === 'report');
    expect(content).toHaveLength(1);
    for (const it of content) {
      expect(it.layerId).toBeNull();
      for (const c of it.commands) {
        if (c.op === 'text') expect(c.color).toBe(ReportInkColor);
        if (c.op === 'line') expect(c.stroke.color).toBe(ReportInkColor);
        if (c.op === 'rect' && c.stroke !== null) expect(c.stroke.color).toBe(ReportInkColor);
      }
    }
    const cmds = must(content[0]).commands;
    expect(cmds.map((c) => c.op)).toEqual([
      'rect',
      'rect',
      'line',
      'line',
      'text',
      'text',
      'text',
      'text',
    ]);
    const squeezed = cmds.find((c) => c.op === 'text' && c.text.startsWith('Sehr'));
    if (squeezed?.op !== 'text') throw new Error('Text fehlt');
    expect(squeezed.scaleX).toBeGreaterThan(0);
    expect(squeezed.scaleX).toBeLessThan(1);
    const vertical = cmds.find((c) => c.op === 'text' && c.text === 'Ebene');
    // Contract: 90 000 = von unten nach oben lesbar → Seitenkonvention 270° (Uhrzeigersinn positiv)
    expect(vertical?.op === 'text' ? vertical.rotation : null).toBe(ReportVerticalTextRotation);
    const noStroke = cmds[1];
    expect(noStroke?.op === 'rect' ? noStroke.stroke : 'x').toBeNull();
  });

  it('Schriftfeld: Titel, Kennung, Blatt i/n und Berichtsname aus dem Seitenmodell', () => {
    const list = buildReportPageDisplayList(
      syntheticReportPage(),
      ctx((k) => (k === 'reportKinds.terminalPlan' ? 'Klemmenplan' : k)),
    );
    const frameTexts = list.items
      .filter((i) => i.source.type === 'frame')
      .flatMap((i) => textsOf(i.commands));
    expect(frameTexts).toContain('Klemmenplan =A1+S1-X1');
    expect(frameTexts).toContain('Testprojekt');
    // Kennung/Index aus dem Seitenmodell, nicht aus dem Seitenbaum
    const joined = frameTexts.join(' ');
    expect(joined).toMatch(/KLP\/2|\b2\b/);
  });

  it('ohne Vorlage im Zustand: kein Rahmen; viele Grafiken → mehrere Inhalts-Items in Reihenfolge', () => {
    const graphics: ReportGraphic[] = [];
    for (let i = 0; i < ReportItemChunkSize * 2 + 5; i++) {
      graphics.push({
        kind: 'line',
        x1: 1000,
        y1: 1000 + i * 100,
        x2: 5000,
        y2: 1000 + i * 100,
        width: 18,
      });
    }
    const list = buildReportPageDisplayList(
      syntheticReportPage({ templateId: 'fehlt', graphics }),
      ctx(),
    );
    expect(list.items.some((i) => i.source.type === 'frame')).toBe(false);
    const content = list.items.filter((i) => i.source.type === 'report');
    expect(content.map((i) => i.commands.length)).toEqual([
      ReportItemChunkSize,
      ReportItemChunkSize,
      5,
    ]);
    const ys = content.flatMap((i) => i.commands.map((c) => (c.op === 'line' ? c.y1 : -1)));
    expect(ys).toEqual(graphics.map((g) => (g.kind === 'line' ? g.y1 : 0)));
    const first = must(content[0]);
    expect(first.bounds.minY).toBeLessThanOrEqual(1000);
    expect(first.bounds.maxY).toBeLessThan(must(content[1]).bounds.minY + 100);
  });

  it('leere Seite: nur Blatt und Rahmen', () => {
    const list: PageDisplayList = buildReportPageDisplayList(
      syntheticReportPage({ graphics: [] }),
      ctx(),
    );
    expect(list.items.some((i) => i.source.type === 'report')).toBe(false);
  });
});
