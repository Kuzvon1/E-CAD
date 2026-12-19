import { describe, expect, it } from 'vitest';
import { PageFormats } from '../../src/contracts/document';
import type { FrameDefinition } from '../../src/contracts/titleBlock';
import { computeFrameLayout, zoneRowLabel } from '../../src/rules/index';

const frame: FrameDefinition = {
  margins: { left: 2000, top: 500, right: 500, bottom: 500 },
  lineWidth: 50,
  zones: { targetSize: 5000, stripWidth: 500, textHeight: 250 },
};
const titleBlock = { width: 18000, height: 5500 };

function layout(w: number, h: number) {
  return computeFrameLayout(w, h, frame, titleBlock);
}

const A4p = layout(PageFormats.A4.width, PageFormats.A4.height);
const A3l = layout(PageFormats.A3.height, PageFormats.A3.width);
const A0l = layout(PageFormats.A0.height, PageFormats.A0.width);

describe('computeFrameLayout', () => {
  it('A4 hoch: Linien, Zonenzahl und Beschriftung', () => {
    expect(A4p.outer).toEqual({ x: 2000, y: 500, width: 18500, height: 28700 });
    expect(A4p.inner).toEqual({ x: 2500, y: 1000, width: 17500, height: 27700 });
    expect(A4p.zones?.columns.map((z) => z.label)).toEqual(['1', '2', '3', '4']);
    expect(A4p.zones?.rows.map((z) => z.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(A4p.titleBlockOrigin).toEqual({ x: 2500 + 17500 - 18000, y: 1000 + 27700 - 5500 });
  });

  it('A3 quer: Zonenzahl und Beschriftung', () => {
    expect(A3l.zones?.columns.map((z) => z.label)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
    ]);
    expect(A3l.zones?.rows.map((z) => z.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('A0 quer: Zonenzahl und Beschriftung, I und O entfallen', () => {
    expect(A0l.zones?.columns).toHaveLength(24);
    expect(A0l.zones?.columns.at(-1)?.label).toBe('24');
    const rows = A0l.zones?.rows.map((z) => z.label) ?? [];
    expect(rows.join('')).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ'.slice(0, rows.length));
    expect(rows).not.toContain('I');
    expect(rows).not.toContain('O');
  });

  it('gerade Feldzahl je Richtung (ISO 5457), mindestens 2', () => {
    for (const l of [A4p, A3l, A0l, layout(PageFormats.A2.height, PageFormats.A2.width)]) {
      expect((l.zones?.columns.length ?? 1) % 2).toBe(0);
      expect((l.zones?.rows.length ?? 1) % 2).toBe(0);
    }
    const tiny = computeFrameLayout(8000, 8000, frame, { width: 0, height: 0 });
    expect(tiny.zones?.columns).toHaveLength(2);
  });

  it('Snapshot der drei Layouts', () => {
    expect({ A4p, A3l, A0l }).toMatchSnapshot();
  });

  for (const [name, l] of [
    ['A4 hoch', A4p],
    ['A3 quer', A3l],
    ['A0 quer', A0l],
  ] as const) {
    it(`${name}: ganzzahlig, lückenlos, Felder >= 50 % der Zielweite`, () => {
      const z = l.zones;
      expect(z).not.toBeNull();
      for (const [bands, from, len] of [
        [z?.columns ?? [], l.inner.x, l.inner.width],
        [z?.rows ?? [], l.inner.y, l.inner.height],
      ] as const) {
        expect(bands[0]?.start).toBe(from);
        expect(bands.at(-1)?.end).toBe(from + len);
        bands.forEach((b, i) => {
          expect(
            Number.isInteger(b.start) && Number.isInteger(b.end) && Number.isInteger(b.center),
          ).toBe(true);
          expect(b.end - b.start).toBeGreaterThanOrEqual(2500);
          if (i > 0) expect(b.start).toBe(bands[i - 1]?.end);
        });
      }
    });
  }

  it('ohne Feldeinteilung nur eine Linie', () => {
    const l = computeFrameLayout(21000, 29700, { ...frame, zones: null }, titleBlock);
    expect(l.zones).toBeNull();
    expect(l.inner).toEqual(l.outer);
  });

  it('Zeilenbeschriftung jenseits Z läuft mit Doppelbuchstaben weiter', () => {
    expect(zoneRowLabel(23)).toBe('Z');
    expect(zoneRowLabel(24)).toBe('AA');
  });

  it('wirft bei ungültigen Eingaben', () => {
    expect(() => computeFrameLayout(21000.5, 29700, frame, titleBlock)).toThrow(RangeError);
    expect(() => computeFrameLayout(1000, 29700, frame, titleBlock)).toThrow(RangeError);
  });
});
