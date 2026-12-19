import { describe, expect, it } from 'vitest';
import type { DrawCommand, PageObject } from '@ecad/core';
import { BuiltinIds, approximateTextMetrics } from '@ecad/core';
import { buildEmptySnapshot, buildGoldenDocument } from '@ecad/core/test-support';
import {
  buildObjectItems,
  buildPageDisplayList,
  displayListToJson,
  resolveStroke,
} from '../src/index';
import { nonIntegerNumbers, pageIdBy, sceneContext, stateOf } from './helpers';

const golden = buildGoldenDocument();
const state = stateOf(golden);
const a3 = pageIdBy(golden, 'A3');
const a4 = pageIdBy(golden, 'A4');

describe('buildPageDisplayList', () => {
  it('ist rein: zweimal aufgerufen bytegleiches JSON', () => {
    const a = displayListToJson(buildPageDisplayList(a3, sceneContext(state)));
    const b = displayListToJson(
      buildPageDisplayList(a3, sceneContext(stateOf(buildGoldenDocument()))),
    );
    expect(a).toBe(b);
  });

  it('alle Zahlen sind ganzzahlig (außer scaleX)', () => {
    for (const id of [a3, a4]) {
      expect(nonIntegerNumbers(buildPageDisplayList(id, sceneContext(state)))).toEqual([]);
    }
  });

  it('Blattmaße nach Ausrichtung, Blatt zuerst, Rahmen vor Objekten', () => {
    const l3 = buildPageDisplayList(a3, sceneContext(state));
    expect([l3.sheetWidth, l3.sheetHeight]).toEqual([42_000, 29_700]);
    const l4 = buildPageDisplayList(a4, sceneContext(state));
    expect([l4.sheetWidth, l4.sheetHeight]).toEqual([21_000, 29_700]);
    expect(l3.items[0]?.source.type).toBe('sheet');
    expect(l3.items[1]?.source.type).toBe('frame');
    const firstObj = l3.items.findIndex((i) => i.source.type === 'object');
    expect(l3.items.slice(0, firstObj).every((i) => i.source.type !== 'object')).toBe(true);
  });

  it('alle sieben Objektarten kommen als Befehle vor', () => {
    const ops = new Set<string>();
    for (const it of buildPageDisplayList(a3, sceneContext(state)).items) {
      if (it.source.type === 'object') it.commands.forEach((c) => ops.add(c.op));
    }
    expect([...ops].sort()).toEqual(['arc', 'circle', 'line', 'polyline', 'rect', 'text']);
  });

  it('unbekannte Seite wirft', () => {
    expect(() => buildPageDisplayList('x', sceneContext(state))).toThrow(RangeError);
  });
});

describe('ByLayer und Layersichtbarkeit', () => {
  it('ByLayer übernimmt Farbe, Breite, Linienart des Layers', () => {
    const layer = state.layers.get(BuiltinIds.layers.graphics);
    expect(resolveStroke({ color: null, width: null, lineType: null }, layer)).toEqual({
      color: layer?.color,
      width: layer?.lineWidth,
      lineType: layer?.lineType,
    });
    expect(resolveStroke({ color: '#ff0000', width: 70, lineType: 'dashed' }, layer)).toEqual({
      color: '#ff0000',
      width: 70,
      lineType: 'dashed',
    });
  });

  function withLayer(patch: { visible?: boolean; printable?: boolean }) {
    const snap = buildGoldenDocument();
    const custom = snap.layers.find((l) => l.builtinKey === null);
    if (!custom) throw new Error('kein eigener Layer');
    const layers = snap.layers.map((l) => (l.id === custom.id ? { ...l, ...patch } : l));
    return { st: stateOf({ ...snap, layers }), id: custom.id };
  }
  const count = (list: ReturnType<typeof buildPageDisplayList>, layerId: string): number =>
    list.items.filter((i) => i.layerId === layerId).length;

  it('screen entfernt unsichtbare Layer, print behält sie', () => {
    const { st, id } = withLayer({ visible: false });
    expect(count(buildPageDisplayList(a3, sceneContext(st, 'screen')), id)).toBe(0);
    expect(count(buildPageDisplayList(a3, sceneContext(st, 'print')), id)).toBe(2);
  });

  it('print entfernt nicht druckbare Layer, screen behält sie', () => {
    const { st, id } = withLayer({ printable: false });
    expect(count(buildPageDisplayList(a3, sceneContext(st, 'print')), id)).toBe(0);
    expect(count(buildPageDisplayList(a3, sceneContext(st, 'screen')), id)).toBe(2);
  });

  it('unsichtbarer Rahmen-Layer entfernt Rahmen und Schriftfeld', () => {
    const snap = buildGoldenDocument();
    const layers = snap.layers.map((l) =>
      l.id === BuiltinIds.layers.frame ? { ...l, visible: false } : l,
    );
    const l = buildPageDisplayList(a3, sceneContext(stateOf({ ...snap, layers })));
    expect(l.items.some((i) => i.source.type === 'frame')).toBe(false);
  });
});

describe('Rahmen und Schriftfeld', () => {
  it('unbrauchbare Ränder werfen nicht: nur Blattkante', () => {
    // Die Validierung lässt so etwas nicht mehr zu; der Renderer muss trotzdem robust bleiben.
    const templates = new Map(
      [...state.titleBlockTemplates].map(([id, t]) => [
        id,
        {
          ...t,
          definition: {
            ...t.definition,
            frame: {
              ...t.definition.frame,
              margins: { left: 15_000, right: 15_000, top: 500, bottom: 500 },
            },
          },
        },
      ]),
    );
    const broken = { ...state, titleBlockTemplates: templates };
    const l = buildPageDisplayList(a4, sceneContext(broken));
    const frame = l.items.filter((i) => i.source.type === 'frame');
    expect(frame).toHaveLength(1);
    expect(frame[0]?.commands).toHaveLength(1);
    expect(frame[0]?.commands[0]?.op).toBe('rect');
  });

  const texts = (id: string): DrawCommand[] =>
    buildPageDisplayList(id, sceneContext(state))
      .items.filter((i) => i.source.type === 'frame')
      .flatMap((i) => i.commands)
      .filter((c) => c.op === 'text');
  const textOf = (cmds: DrawCommand[]): string[] =>
    cmds.map((c) => (c.op === 'text' ? c.text : ''));

  it('Felder sind aufgelöst', () => {
    const t = textOf(texts(a3));
    expect(t).toContain('Beispiel GmbH'); // project.property.customer
    expect(t).toContain('Testprojekt');
    expect(t).toContain('=A1+S1/1'); // page.designation
    expect(t).toContain('Gesamtübersicht');
    expect(t).toContain('LK');
    expect(t).toContain('P-2026-001');
  });

  it('Blatt x von y', () => {
    const t = textOf(texts(a3));
    expect(t).toContain('1');
    expect(t).toContain('2');
  });

  it('Feldeinteilung: Spalten 1.. und Zeilen A.. (ohne I/O)', () => {
    const t = textOf(texts(a3));
    expect(t).toContain('A');
    expect(t).toContain('F');
    expect(t).not.toContain('I');
    expect(t).not.toContain('O');
  });

  it('maxWidth staucht (scaleX < 1) statt abzuschneiden', () => {
    const snap = buildGoldenDocument();
    const long = 'x'.repeat(80);
    const pages = snap.pages.map((p) => (p.id === a3 ? { ...p, title: long } : p));
    const l = buildPageDisplayList(a3, sceneContext(stateOf({ ...snap, pages })));
    const cmd = l.items.flatMap((i) => i.commands).find((c) => c.op === 'text' && c.text === long);
    expect(cmd?.op === 'text' && cmd.scaleX).toBeLessThan(1);
    expect(cmd?.op === 'text' && cmd.scaleX).toBeGreaterThan(0);
  });

  it('Seite ohne Vorlage hat keinen Rahmen', () => {
    const snap = buildGoldenDocument();
    const pages = snap.pages.map((p) => (p.id === a3 ? { ...p, templateId: null } : p));
    const l = buildPageDisplayList(a3, sceneContext(stateOf({ ...snap, pages })));
    expect(l.items.some((i) => i.source.type === 'frame')).toBe(false);
  });
});

describe('Objekte', () => {
  it('Bemaßung: Linien, Pfeile, Text mit Dezimalkomma (de) bzw. -punkt (en)', () => {
    const dim = [...state.pageObjects.values()].find(
      (o): o is Extract<PageObject, { kind: 'dimension' }> =>
        o.kind === 'dimension' && o.textOverride === null && o.decimals === 1,
    );
    if (!dim) throw new Error('keine Bemaßung');
    const mk = (language: 'de' | 'en') => {
      return buildObjectItems(dim, {
        layers: state.layers,
        metrics: approximateTextMetrics,
        language,
      })[0];
    };
    const de = mk('de')?.commands ?? [];
    const en = mk('en')?.commands ?? [];
    expect(de.filter((c) => c.op === 'line')).toHaveLength(3);
    expect(de.filter((c) => c.op === 'polyline')).toHaveLength(2);
    const txt = (cs: readonly DrawCommand[]): string =>
      cs.map((c) => (c.op === 'text' ? c.text : '')).join('');
    expect(txt(de)).toContain(',');
    expect(txt(en)).toContain('.');
  });

  it('Text: eine Zeile je nichtleerer Textzeile, Drehung ganzzahlig', () => {
    const t = [...state.pageObjects.values()].find(
      (o) => o.kind === 'text' && o.content.includes('\n') && o.rotation === 45_000,
    );
    if (t?.kind !== 'text') throw new Error('kein Text');
    const item = buildObjectItems(t, {
      layers: state.layers,
      metrics: approximateTextMetrics,
      language: 'de',
    })[0];
    expect(item?.commands).toHaveLength(3);
    expect(item?.commands.every((c) => c.op === 'text' && c.rotation === 45_000)).toBe(true);
  });
});

describe('Leere Dokumente', () => {
  it('leere Seite: nur Blatt und Rahmen', () => {
    const snap = buildEmptySnapshot({ sessionId: 's' });
    const page = {
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'schematic' as const,
      functionNodeId: null,
      locationNodeId: null,
      number: 1,
      title: '',
      format: 'A4' as const,
      orientation: 'portrait' as const,
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    const l = buildPageDisplayList(page.id, sceneContext(stateOf({ ...snap, pages: [page] })));
    expect(l.items.every((i) => i.source.type !== 'object')).toBe(true);
  });
});
