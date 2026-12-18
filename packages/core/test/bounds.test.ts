import { describe, expect, it } from 'vitest';
import type { PageObject, TextObject } from '../src/index';
import {
  approximateTextMetrics,
  computeDimensionGeometry,
  formatMeasure,
  getObjectBounds,
  layoutText,
} from '../src/index';

const base = { id: 'a', pageId: 'p', layerId: 'l', z: 0 };
const solid = (width: number | null) => ({ color: null, width, lineType: null });
const m = approximateTextMetrics;

describe('Textlayout', () => {
  const text = (over: Partial<TextObject>): TextObject => ({
    ...base,
    kind: 'text',
    position: { x: 0, y: 0 },
    content: 'AB',
    height: 1000,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'baseline',
    font: 'standard',
    color: null,
    ...over,
  });

  it('Näherung: 0,6 × Höhe je Zeichen, Zeilenabstand 1,5', () => {
    expect(m.measureLine('ABC', 350, 'standard')).toBe(630);
    expect(m.measureLine('', 350, 'standard')).toBe(0);
    expect(m.lineSpacing).toBe(1.5);
  });

  it('einzeilig links/Grundlinie: exakte Box inkl. Unterlängen', () => {
    const l = layoutText(text({}), m);
    expect(l.bounds).toEqual({ minX: 0, minY: -1000, maxX: 1200, maxY: 250 });
    expect(l.lines).toEqual([{ text: 'AB', origin: { x: 0, y: 0 }, width: 1200 }]);
  });

  it('um 90° gedreht (im Uhrzeigersinn)', () => {
    const l = layoutText(text({ rotation: 90_000 }), m);
    expect(l.bounds).toEqual({ minX: -250, minY: 0, maxX: 1000, maxY: 1200 });
  });

  it('um 45° gedreht liegt die Box um den Drehpunkt', () => {
    const l = layoutText(text({ rotation: 45_000, hAlign: 'center', vAlign: 'middle' }), m);
    // Rechteck 1200 × 1250 um (0,-?)... Hüllkörper ist symmetrisch genug, um Breite = Höhe zu haben
    const w = l.bounds.maxX - l.bounds.minX;
    const h = l.bounds.maxY - l.bounds.minY;
    expect(w).toBeCloseTo(((1200 + 1250) * Math.SQRT2) / 2, 6);
    expect(h).toBeCloseTo(w, 6);
  });

  it('zentriert/mittig, zweizeilig', () => {
    const l = layoutText(text({ content: 'A\nBB', hAlign: 'center', vAlign: 'middle' }), m);
    expect(l.lines.map((x) => x.origin)).toEqual([
      { x: -300, y: -250 },
      { x: -600, y: 1250 },
    ]);
    expect(l.bounds).toEqual({ minX: -600, minY: -1250, maxX: 600, maxY: 1500 });
  });

  it('rechts/unten und oben', () => {
    const r = layoutText(text({ hAlign: 'right', vAlign: 'bottom', content: 'A\nB' }), m);
    expect(r.lines[1]?.origin).toEqual({ x: -600, y: 0 });
    expect(r.lines[0]?.origin).toEqual({ x: -600, y: -1500 });
    const t = layoutText(text({ vAlign: 'top' }), m);
    expect(t.bounds).toEqual({ minX: 0, minY: 0, maxX: 1200, maxY: 1250 });
  });

  it('maxWidth staucht horizontal, nie darüber hinaus', () => {
    const l = layoutText({ ...text({ content: 'ABCDEFGHIJ' }), maxWidth: 3000 }, m);
    expect(l.scaleX).toBeCloseTo(0.5, 12);
    expect(l.bounds.maxX - l.bounds.minX).toBeCloseTo(3000, 9);
    expect(layoutText({ ...text({}), maxWidth: 5000 }, m).scaleX).toBe(1);
  });
});

describe('getObjectBounds', () => {
  it('Linie inkl. halber Linienbreite, ByLayer über Auflösung', () => {
    const line: PageObject = {
      ...base,
      kind: 'line',
      start: { x: 1000, y: 500 },
      end: { x: 0, y: 0 },
      stroke: solid(50),
    };
    expect(getObjectBounds(line, m)).toEqual({ minX: -25, minY: -25, maxX: 1025, maxY: 525 });
    const byLayer: PageObject = { ...line, stroke: solid(null) };
    expect(getObjectBounds(byLayer, m)).toEqual({ minX: 0, minY: 0, maxX: 1000, maxY: 500 });
    expect(getObjectBounds(byLayer, m, { resolveLineWidth: () => 100 })).toEqual({
      minX: -50,
      minY: -50,
      maxX: 1050,
      maxY: 550,
    });
  });

  it('Polylinie, Rechteck, Kreis', () => {
    const poly: PageObject = {
      ...base,
      kind: 'polyline',
      points: [
        { x: -100, y: 0 },
        { x: 300, y: 50 },
        { x: 200, y: -80 },
      ],
      closed: false,
      stroke: solid(20),
      fill: null,
    };
    expect(getObjectBounds(poly, m)).toEqual({ minX: -110, minY: -90, maxX: 310, maxY: 60 });
    const rect: PageObject = {
      ...base,
      kind: 'rectangle',
      origin: { x: 100, y: 200 },
      width: 300,
      height: 400,
      stroke: solid(20),
      fill: null,
    };
    expect(getObjectBounds(rect, m)).toEqual({ minX: 90, minY: 190, maxX: 410, maxY: 610 });
    const circle: PageObject = {
      ...base,
      kind: 'circle',
      center: { x: 0, y: 0 },
      radius: 500,
      stroke: solid(100),
      fill: null,
    };
    expect(getObjectBounds(circle, m)).toEqual({ minX: -550, minY: -550, maxX: 550, maxY: 550 });
  });

  it('Bögen über Quadrantengrenzen', () => {
    const arc = (startAngle: number, sweepAngle: number): PageObject => ({
      ...base,
      kind: 'arc',
      center: { x: 0, y: 0 },
      radius: 1000,
      startAngle,
      sweepAngle,
      stroke: solid(null),
    });
    const a = getObjectBounds(arc(315_000, 90_000), m);
    expect(a.maxX).toBe(1000);
    expect(a.minX).toBeCloseTo(707.1067811865476, 9);
    expect(a.minY).toBeCloseTo(-707.1067811865476, 9);
    expect(a.maxY).toBeCloseTo(707.1067811865476, 9);
    expect(getObjectBounds(arc(0, 270_000), m)).toEqual({
      minX: -1000,
      minY: -1000,
      maxX: 1000,
      maxY: 1000,
    });
    // Bogen innerhalb eines Quadranten: nur Endpunkte
    const q = getObjectBounds(arc(10_000, 20_000), m);
    expect(q.maxY).toBeCloseTo(500, 9);
    expect(q.minY).toBeCloseTo(1000 * Math.sin(Math.PI / 18), 9);
  });

  it('Text = Layout-Hüllkörper (auch gedreht)', () => {
    const t: PageObject = {
      ...base,
      kind: 'text',
      position: { x: 0, y: 0 },
      content: 'AB',
      height: 1000,
      rotation: 90_000,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    };
    expect(getObjectBounds(t, m)).toEqual({ minX: -250, minY: 0, maxX: 1000, maxY: 1200 });
  });

  it('Bemaßung umfasst Hilfslinien, Maßlinie, Pfeile und Text', () => {
    const d: PageObject = {
      ...base,
      kind: 'dimension',
      start: { x: 0, y: 0 },
      end: { x: 10_000, y: 0 },
      orientation: 'aligned',
      offset: 1000,
      decimals: 1,
      textOverride: null,
      textHeight: 350,
      stroke: solid(null),
    };
    expect(getObjectBounds(d, m)).toEqual({ minX: 0, minY: 100, maxX: 10_000, maxY: 1200 });
    // Mit Text breiter als die Maßlinie: Text ragt über
    const longText: PageObject = { ...d, end: { x: 300, y: 0 }, textOverride: 'sehr langer Text' };
    const b = getObjectBounds(longText, m);
    expect(b.minX).toBeLessThan(0);
    expect(b.maxX).toBeGreaterThan(300);
  });
});

describe('computeDimensionGeometry', () => {
  const dim = (over: Partial<Parameters<typeof computeDimensionGeometry>[0]>) =>
    computeDimensionGeometry({
      start: { x: 0, y: 0 },
      end: { x: 10_000, y: 0 },
      orientation: 'aligned',
      offset: 1000,
      decimals: 1,
      textOverride: null,
      textHeight: 350,
      ...over,
    });

  it('ausgerichtet entlang x: Maßlinie unten, Wert mit Dezimalkomma', () => {
    const g = dim({});
    expect(g.dimensionLine).toEqual({ start: { x: 0, y: 1000 }, end: { x: 10_000, y: 1000 } });
    expect(g.extensionLines[0]).toEqual({ start: { x: 0, y: 100 }, end: { x: 0, y: 1200 } });
    expect(g.extensionLines[1]).toEqual({
      start: { x: 10_000, y: 100 },
      end: { x: 10_000, y: 1200 },
    });
    expect(g.value).toBe(100);
    expect(g.text).toBe('100,0');
    expect(g.textRotation).toBe(0);
    expect(g.textPosition.x).toBe(5000);
    expect(g.textPosition.y).toBeCloseTo(895, 9);
    // Pfeile innen: Spitze auf der Maßlinie, Basis 3,5 mm dahinter
    expect(g.arrowheads[0].tip).toEqual({ x: 0, y: 1000 });
    expect(g.arrowheads[0].base1.x).toBe(350);
    expect(g.arrowheads[1].base1.x).toBe(9650);
  });

  it('Zahlformat und Überschreibung', () => {
    expect(formatMeasure(12.345, 2, 'de')).toBe('12,35');
    expect(formatMeasure(12.345, 0, 'en')).toBe('12');
    expect(dim({ decimals: 2 }).text).toBe('100,00');
    expect(
      computeDimensionGeometry(
        {
          ...dim({}),
          start: { x: 0, y: 0 },
          end: { x: 10_000, y: 0 },
          orientation: 'aligned',
          offset: 1,
          decimals: 0,
          textOverride: 'X',
          textHeight: 350,
        },
        { locale: 'en' },
      ).text,
    ).toBe('X');
    expect(
      computeDimensionGeometry(
        {
          start: { x: 0, y: 0 },
          end: { x: 12_345, y: 0 },
          orientation: 'aligned',
          offset: 1,
          decimals: 1,
          textOverride: null,
          textHeight: 350,
        },
        { locale: 'en' },
      ).text,
    ).toBe('123.5');
  });

  it('waagerecht/senkrecht messen die Projektion', () => {
    const h = dim({ orientation: 'horizontal', end: { x: 4000, y: 3000 }, offset: 2000 });
    expect(h.value).toBe(40);
    expect(h.dimensionLine).toEqual({ start: { x: 0, y: 2000 }, end: { x: 4000, y: 2000 } });
    const v = dim({ orientation: 'vertical', end: { x: 4000, y: 3000 }, offset: -800 });
    expect(v.value).toBe(30);
    expect(v.dimensionLine).toEqual({ start: { x: -800, y: 0 }, end: { x: -800, y: 3000 } });
    // Text senkrechter Maße liest von unten nach oben
    expect(v.textRotation).toBe(270_000);
  });

  it('Text ist nie auf dem Kopf', () => {
    const left = dim({ start: { x: 5000, y: 0 }, end: { x: 0, y: 0 } });
    expect(left.textRotation).toBe(0);
    const diag = dim({ end: { x: 3000, y: 3000 } });
    expect(diag.textRotation).toBe(45_000);
    const up = dim({ end: { x: -3000, y: 3000 } }); // Richtung 135° → lesbar als -45°
    expect(up.textRotation).toBe(315_000);
  });

  it('kurze Maßlinie: Pfeile außen; Offset 0: Hilfslinien ab Messpunkt', () => {
    const g = dim({ end: { x: 500, y: 0 }, offset: 0 });
    expect(g.arrowheads[0].base1.x).toBe(-350); // außen
    expect(g.extensionLines[0].start).toEqual({ x: 0, y: 0 });
    expect(g.extensionLines[0].end).toEqual({ x: 0, y: 200 });
  });

  it('Start = Ende: kein NaN', () => {
    const g = dim({ end: { x: 0, y: 0 } });
    for (const n of [g.dimensionLine.start.x, g.textPosition.x, g.textPosition.y, g.value]) {
      expect(Number.isFinite(n)).toBe(true);
    }
  });
});
