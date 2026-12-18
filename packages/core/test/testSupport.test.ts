import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  IdPattern,
  applyChangeSet,
  createDocumentState,
  getObjectBounds,
  approximateTextMetrics,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenDocument,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
} from '../src/test-support/index';
import { must } from './helpers';

describe('test-support', () => {
  it('createSequentialIdGenerator liefert UUID-förmige, eindeutige, reproduzierbare IDs', () => {
    const a = createSequentialIdGenerator('x');
    const b = createSequentialIdGenerator('x');
    const first = a();
    expect(first).toBe(b());
    expect(IdPattern.test(first)).toBe(true);
    expect(a()).not.toBe(first);
    expect(createSequentialIdGenerator('y')()).not.toBe(first);
  });

  it('createRng ist deterministisch und im Bereich', () => {
    const r1 = createRng(5);
    const r2 = createRng(5);
    for (let i = 0; i < 100; i++) {
      const v = r1.int(-3, 3);
      expect(v).toBe(r2.int(-3, 3));
      expect(v >= -3 && v <= 3).toBe(true);
    }
  });

  it('buildEmptySnapshot: mitgelieferte Layer und Vorlage', () => {
    const s = buildEmptySnapshot({ sessionId: 'abc', revision: 3 });
    expect(s.sessionId).toBe('abc');
    expect(s.revision).toBe(3);
    expect(s.layers.map((l) => l.id).sort()).toEqual(Object.values(BuiltinIds.layers).sort());
    expect(s.titleBlockTemplates[0]?.id).toBe(BuiltinIds.defaultTitleBlockTemplate);
  });

  it('Golden-Dokument: zwei Seiten wie spezifiziert', () => {
    const g = buildGoldenDocument();
    const p1 = g.pages.find((p) => p.format === 'A3');
    const p2 = g.pages.find((p) => p.format === 'A4');
    expect(p1?.orientation).toBe('landscape');
    expect(p1?.kind).toBe('schematic');
    expect(p2?.orientation).toBe('portrait');
    expect(p2?.kind).toBe('cover');
    const on1 = g.pageObjects.filter((o) => o.pageId === p1?.id);
    // 12 Text-Ausrichtungen
    const aligns = new Set(
      on1.flatMap((o) => (o.kind === 'text' ? [`${o.hAlign}/${o.vAlign}`] : [])),
    );
    expect(aligns.size).toBeGreaterThanOrEqual(12);
    const rotations = new Set(on1.flatMap((o) => (o.kind === 'text' ? [o.rotation] : [])));
    for (const r of [0, 90_000, 45_000]) expect(rotations.has(r)).toBe(true);
    const lineTypes = new Set(
      on1.flatMap((o) =>
        o.kind === 'line' && o.stroke.lineType !== null ? [o.stroke.lineType] : [],
      ),
    );
    expect(lineTypes.size).toBe(5);
    const orientations = new Set(
      on1.flatMap((o) => (o.kind === 'dimension' ? [o.orientation] : [])),
    );
    expect(orientations.size).toBe(3);
    expect(
      on1.some(
        (o) =>
          (o.kind === 'rectangle' || o.kind === 'circle' || o.kind === 'polyline') &&
          o.fill !== null,
      ),
    ).toBe(true);
    expect(
      g.layers.some((l) => l.builtinKey === null) &&
        on1.some((o) => !(Object.values(BuiltinIds.layers) as string[]).includes(o.layerId)),
    ).toBe(true);
  });

  it('Golden-Objekte liegen innerhalb ihres Blattes', () => {
    const g = buildGoldenDocument();
    const state = must(createDocumentState(g));
    const sizes = { A3: [42_000, 29_700], A4: [21_000, 29_700] } as const;
    for (const o of g.pageObjects) {
      const page = state.pages.get(o.pageId);
      const [w, h] = sizes[page?.format === 'A3' ? 'A3' : 'A4'];
      const b = getObjectBounds(o, approximateTextMetrics);
      expect(b.minX).toBeGreaterThanOrEqual(0);
      expect(b.minY).toBeGreaterThanOrEqual(0);
      expect(b.maxX).toBeLessThanOrEqual(w);
      expect(b.maxY).toBeLessThanOrEqual(h);
    }
  });

  it('generatePerfObjects: deterministisch, Verteilung, innerhalb A3 quer, gültig', () => {
    const pageId = buildGoldenDocument().pages[0]?.id ?? '';
    const a = generatePerfObjects(pageId, 10_000, 42);
    const b = generatePerfObjects(pageId, 10_000, 42);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(generatePerfObjects(pageId, 100, 43))).not.toBe(
      JSON.stringify(generatePerfObjects(pageId, 100, 42)),
    );
    const count = (kind: string): number => a.filter((o) => o.kind === kind).length;
    expect(count('line')).toBe(6000);
    expect(count('polyline')).toBe(1000);
    expect(count('rectangle')).toBe(800);
    expect(count('circle')).toBe(500);
    expect(count('arc')).toBe(500);
    expect(count('text')).toBe(1000);
    expect(count('dimension')).toBe(200);
    expect(new Set(a.map((o) => o.id)).size).toBe(10_000);
    for (const o of a) {
      const bb = getObjectBounds(o, approximateTextMetrics);
      expect(bb.minX).toBeGreaterThanOrEqual(0);
      expect(bb.minY).toBeGreaterThanOrEqual(0);
      expect(bb.maxX).toBeLessThanOrEqual(42_000);
      expect(bb.maxY).toBeLessThanOrEqual(29_700);
    }
    // als ein ChangeSet in das Golden-Dokument einspielbar (Validierung inkl. Referenzen)
    const state = must(createDocumentState(buildGoldenDocument()));
    const next = must(
      applyChangeSet(state, {
        changes: a.map((o) => ({ kind: 'pageObject' as const, id: o.id, before: null, after: o })),
      }),
    );
    expect(next.getPageObjectIds(pageId).length).toBe(
      state.getPageObjectIds(pageId).length + 10_000,
    );
  });
});
