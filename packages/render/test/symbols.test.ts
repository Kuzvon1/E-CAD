import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DisplayItem, DocumentSnapshot, Layer } from '@ecad/core';
import { BuiltinIds } from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenDeviceDocument,
  generatePerfSymbols,
  testSymbols,
} from '@ecad/core/test-support';
import {
  buildAffectedItems,
  buildPageDisplayList,
  buildSymbolPreview,
  defaultPlaceholderText,
  displayListToJson,
  displayListToSvg,
  drawOverlay,
} from '../src/index';
import {
  RecordingContext,
  nonIntegerNumbers,
  sceneContext,
  stateOf,
  withoutCrossReferences,
} from './helpers';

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

// M2/M3-Golden ohne Querverweise (M4: eigene Golden page-xref-*)
const golden = withoutCrossReferences(buildGoldenDeviceDocument());
const state = stateOf(golden);
function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('missing');
  return v;
}

const pageIds: string[] = [...golden.pages].sort((a, b) => a.number - b.number).map((p) => p.id);
const page1 = must(pageIds[0]);
const page2 = must(pageIds[1]);

function withLayer(
  snapshot: DocumentSnapshot,
  layerId: string,
  patch: Partial<Layer>,
): DocumentSnapshot {
  return {
    ...snapshot,
    layers: snapshot.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
  };
}

const textsOf = (items: readonly DisplayItem[]): string[] =>
  items.flatMap((i) => i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])));

describe('Symbolinstanzen in der Display-Liste (T3)', () => {
  it('Golden Seite 1 und 2 (JSON + SVG), ganzzahlig', () => {
    pageIds.forEach((id, i) => {
      const list = buildPageDisplayList(id, sceneContext(state));
      expect(nonIntegerNumbers(list)).toEqual([]);
      expectGolden(`page-devices-${String(i + 1)}.displaylist.json`, displayListToJson(list));
      expectGolden(`page-devices-${String(i + 1)}.svg`, displayListToSvg(list));
    });
  });

  it('ein Item je Instanz mit Layout-Hüllkörper', () => {
    const list = buildPageDisplayList(page1, sceneContext(state));
    const symbols = [...state.pageObjects.values()].filter(
      (o) => o.kind === 'symbol' && o.pageId === pageIds[0],
    );
    const items = list.items.filter((i) => i.source.type === 'object');
    expect(items).toHaveLength(symbols.length);
    for (const it of items) expect(it.commands.length).toBeGreaterThan(0);
  });

  it('8 Lagen eines unsymmetrischen Symbols (Golden), Texte nie kopfstehend', () => {
    const k2Contacts = golden.pageObjects.filter(
      (o) =>
        o.kind === 'symbol' &&
        o.pageId === pageIds[0] &&
        o.position.y === 14_000 &&
        o.position.x >= 4000,
    );
    expect(k2Contacts).toHaveLength(8);
    const snap = { ...golden, pageObjects: k2Contacts };
    const list = buildPageDisplayList(page1, sceneContext(stateOf(snap)));
    const rotations = new Set<number>();
    for (const it of list.items) {
      for (const c of it.commands)
        if (c.op === 'text' && it.source.type === 'object') rotations.add(c.rotation);
    }
    for (const rot of rotations) expect([0, 90_000]).toContain(rot);
    expect(textsOf(list.items.filter((i) => i.source.type === 'object')).length).toBeGreaterThan(8);
    expectGolden('symbol-orientations.svg', displayListToSvg(list));
    expectGolden('symbol-orientations.displaylist.json', displayListToJson(list));
  });

  it('Layer connectionNames unsichtbar: keine Anschlussnamen, Grafik unverändert', () => {
    const page = page2; // Seite 2: Kontakte mit 13/14
    const base = buildPageDisplayList(page, sceneContext(state));
    expect(textsOf(base.items)).toContain('13');
    const hidden = stateOf(
      withLayer(golden, BuiltinIds.layers.connectionNames, { visible: false }),
    );
    const list = buildPageDisplayList(page, sceneContext(hidden));
    expect(textsOf(list.items)).not.toContain('13');
    expect(textsOf(list.items)).toContain('-K1');
    const graphicsOf = (l: typeof list): string[] =>
      l.items.flatMap((i) =>
        i.commands.filter((c) => c.op !== 'text').map((c) => JSON.stringify(c)),
      );
    expect(graphicsOf(list)).toEqual(graphicsOf(base));
  });

  it('print: nicht druckbarer Layer deviceTexts → keine Gerätetexte', () => {
    const page = page1;
    const s = stateOf(withLayer(golden, BuiltinIds.layers.deviceTexts, { printable: false }));
    const print = textsOf(buildPageDisplayList(page, sceneContext(s, 'print')).items);
    expect(print).not.toContain('-K1');
    expect(print).not.toContain('Netzschütz');
    // Bildschirm zeigt sie weiter (visible bleibt true)
    expect(textsOf(buildPageDisplayList(page, sceneContext(s, 'screen')).items)).toContain('-K1');
  });

  it('Kennzeichenänderung eines Betriebsmittels mit 3 Darstellungen aktualisiert genau 3 Items', () => {
    const k1 = must(golden.devices.find((d) => d.productCode === 'K1'));
    const changedSnap = {
      ...golden,
      devices: golden.devices.map((d) => (d.id === k1.id ? { ...d, productCode: 'K9' } : d)),
    };
    const next = stateOf(changedSnap);
    const ctx = sceneContext(next);
    const res = buildAffectedItems(next, ctx, { deviceIds: [k1.id] });
    expect(res.changed).toHaveLength(3);
    expect(res.removedObjectIds).toEqual([]);
    expect(textsOf(res.changed).filter((t) => t === '-K9')).toHaveLength(3);
    expect(textsOf(res.changed)).toContain('-K9');
    expect(textsOf(res.changed)).not.toContain('-K1');
    // beschränkt auf Seite 2: zwei Darstellungen
    const p2 = buildAffectedItems(next, ctx, { deviceIds: [k1.id] }, { pageId: page2 });
    expect(p2.changed).toHaveLength(2);
    // Projektsymbol: alle Instanzen
    const coil = must(golden.projectSymbols.find((p) => p.definition.key === testSymbols.coil.key));
    const bySym = buildAffectedItems(next, ctx, { projectSymbolIds: [coil.id] });
    expect(bySym.changed).toHaveLength(next.getSymbolUsage(coil.id).length);
    // inkrementelles Ergebnis stimmt mit Gesamtaufbau überein
    const full = buildPageDisplayList(page2, ctx);
    for (const it of p2.changed) {
      const same = full.items.find(
        (f) =>
          f.source.type === 'object' &&
          it.source.type === 'object' &&
          f.source.objectId === it.source.objectId,
      );
      expect(same).toEqual(it);
    }
  });
});

describe('buildSymbolPreview', () => {
  it('M7: SPS-Kanaltexte bleiben in der Vorschau leer', () => {
    expect(defaultPlaceholderText(testSymbols.coil, 'plc.address.1')).toBe('');
    expect(defaultPlaceholderText(testSymbols.coil, 'plc.comment.1')).toBe('');
  });

  it('Platzhaltertext, Anschlüsse, ganzzahlig, deterministisch', () => {
    const p = buildSymbolPreview(testSymbols.coil);
    const texts = p.commands.flatMap((c) => (c.op === 'text' ? [c.text] : []));
    expect(texts).toContain('-K?');
    expect(p.connections).toHaveLength(testSymbols.coil.connections.length);
    expect(JSON.stringify(p)).toBe(JSON.stringify(buildSymbolPreview(testSymbols.coil)));
    const flat = JSON.stringify(p).match(/-?\d+\.\d+/g);
    expect(flat?.filter((x) => !x.endsWith('.0')) ?? []).toEqual([]);
  });
});

describe('Overlay-Anschlussmarken', () => {
  it('zeichnet je Marke einen Kreis fester Bildschirmgröße', () => {
    const ctx = new RecordingContext();
    drawOverlay(
      ctx,
      {
        selectedIds: new Set(),
        hoverId: null,
        preview: [],
        selectionBox: null,
        snapMarker: null,
        connectionMarkers: [
          { x: 1000, y: 1000 },
          { x: 2000, y: 3000 },
        ],
      },
      new Map(),
      {
        camera: { center: { x: 0, y: 0 }, scale: 0.05 },
        viewport: { width: 100, height: 100, devicePixelRatio: 1 },
        visible: { minX: -9999, minY: -9999, maxX: 9999, maxY: 9999 },
      },
    );
    const arcs = ctx.calls.filter((c) => c.name === 'arc');
    expect(arcs).toHaveLength(2);
    expect(arcs[0]?.args[2]).toBeCloseTo(4 / 0.05);
  });
});

describe('Benchmark Symbole', () => {
  it('Display-Liste mit 2 000 Symbolinstanzen < 300 ms', () => {
    const pageId = '00000000-0000-4000-8000-0000000000a3';
    const empty = buildEmptySnapshot({ sessionId: 'perf-symbols' });
    const perf = generatePerfSymbols(pageId, 2000, 7);
    const snap: DocumentSnapshot = {
      ...empty,
      pages: [
        {
          id: pageId,
          kind: 'schematic',
          functionNodeId: null,
          locationNodeId: null,
          number: 1,
          title: 'Last',
          format: 'A3',
          orientation: 'landscape',
          templateId: BuiltinIds.defaultTitleBlockTemplate,
          gridSize: null,
          fieldValues: {},
        },
      ],
      projectSymbols: [...perf.projectSymbols],
      devices: [...perf.devices],
      pageObjects: [...perf.objects],
    };
    const s = stateOf(snap);
    const ctx = sceneContext(s);
    buildPageDisplayList(pageId, ctx);
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const list = buildPageDisplayList(pageId, ctx);
      times.push(performance.now() - t0);
      expect(list.items.length).toBeGreaterThan(2000);
    }
    const med = [...times].sort((a, b) => a - b)[2] ?? 0;
    process.stdout.write(
      `[perf] buildPageDisplayList 2000 Symbolinstanzen: Median ${med.toFixed(1)} ms, min ${Math.min(...times).toFixed(1)} ms\n`,
    );
    expect(med).toBeLessThan(300);
  });
});
