import { describe, expect, it } from 'vitest';
import { approximateTextMetrics, BuiltinIds } from '@ecad/core';
import { buildEmptySnapshot, generatePerfObjects } from '@ecad/core/test-support';
import { buildObjectItems, buildPageDisplayList, drawScene } from '../src/index';
import { RecordingContext, sceneContext, stateOf } from './helpers';

const pageId = '00000000-0000-4000-8000-0000000000a3';

function perfState(count: number) {
  const empty = buildEmptySnapshot({ sessionId: 'perf' });
  const page = {
    id: pageId,
    kind: 'schematic' as const,
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: 'Last',
    format: 'A3' as const,
    orientation: 'landscape' as const,
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };
  return stateOf({ ...empty, pages: [page], pageObjects: generatePerfObjects(pageId, count, 42) });
}

const report = (line: string): void => {
  process.stdout.write(line + '\n');
};
const median = (xs: number[]): number =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

describe('Benchmark (Node)', () => {
  const state = perfState(10_000);
  const ctx = sceneContext(state);

  it('buildPageDisplayList für 10 000 Objekte < 150 ms', () => {
    buildPageDisplayList(pageId, ctx); // Aufwärmen
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      const list = buildPageDisplayList(pageId, ctx);
      times.push(performance.now() - t0);
      expect(list.items.length).toBeGreaterThan(10_000);
    }
    const med = median(times);
    report(
      `[perf] buildPageDisplayList 10000 Objekte: Median ${med.toFixed(1)} ms, min ${Math.min(...times).toFixed(1)} ms`,
    );
    expect(med).toBeLessThan(150);
  });

  it('buildObjectItems je Objekt < 0,1 ms (Median)', () => {
    const objects = [...state.pageObjects.values()].slice(0, 2000);
    const oc = { layers: state.layers, metrics: approximateTextMetrics, language: 'de' as const };
    for (const o of objects) buildObjectItems(o, oc);
    const times: number[] = [];
    for (const o of objects) {
      const t0 = performance.now();
      buildObjectItems(o, oc);
      times.push(performance.now() - t0);
    }
    const med = median(times);
    report(`[perf] buildObjectItems Median ${(med * 1000).toFixed(1)} µs`);
    expect(med).toBeLessThan(0.1);
  });

  it('Zeichnen (Aufzeichnungs-Fake) der ganzen Seite: Zeit und Aufrufe', () => {
    const list = buildPageDisplayList(pageId, ctx);
    const rc = new RecordingContext();
    const t0 = performance.now();
    const res = drawScene(rc, list, {
      camera: { center: { x: 21_000, y: 14_850 }, scale: 0.03 },
      viewport: { width: 1280, height: 900, devicePixelRatio: 1 },
      visible: { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 },
      layers: state.layers,
      grid: null,
    });
    const ms = performance.now() - t0;
    report(
      `[perf] drawScene (Fake-Kontext) ${ms.toFixed(1)} ms, stroke ${String(res.strokeCalls)}, text ${String(res.textCalls)}, Balken ${String(res.barCalls)}`,
    );
    expect(res.drawnItems).toBeGreaterThan(10_000);
  });
});
