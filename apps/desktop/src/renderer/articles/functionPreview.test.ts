import type { SymbolDefinition } from '@ecad/core/contracts';
import { builtinLibraries } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import {
  PreviewSize,
  PreviewVariants,
  functionPreview,
  labelLeft,
  spread,
} from './functionPreview';

const symbols = builtinLibraries
  .flatMap((l) => l.symbols)
  .filter((s) => s.representation === 'multiLine');

/** Rahmen der Namen; die Höhe ist die der Großbuchstaben. */
const boxes = (d: SymbolDefinition, variant: 'row' | 'large') => {
  const p = functionPreview(d, '#000000', variant);
  return {
    p,
    labels: p.labels.map((l) => ({
      text: l.text,
      left: labelLeft(l),
      right: labelLeft(l) + l.width,
      top: l.y - PreviewSize.font * 0.72,
      bottom: l.y,
    })),
  };
};
interface Rect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
const overlap = (a: Rect, b: Rect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const longNames = (d: SymbolDefinition): SymbolDefinition => ({
  ...d,
  connections: d.connections.map((c, i) => ({ ...c, defaultName: `WWWWWWWWWWWW${String(i)}` })),
});

describe('functionPreview', () => {
  it.each([
    ['Zeile, Namen des Schaltzeichens', 'row', (d: SymbolDefinition) => d],
    ['Zeile, sehr lange Namen', 'row', longNames],
    ['groß, Namen des Schaltzeichens', 'large', (d: SymbolDefinition) => d],
    ['groß, sehr lange Namen', 'large', longNames],
  ] as const)(
    'jedes Schaltzeichen: gleiche Höhe, Namen neben der Zeichnung und getrennt (%s)',
    (_n, variant, make) => {
      expect(symbols.length).toBeGreaterThan(100);
      for (const s of symbols) {
        const { p, labels } = boxes(make(s), variant);
        expect(p.height, s.key).toBe(PreviewVariants[variant].height);
        labels.forEach((l, i) => {
          expect(overlap(l, p.drawing), `${s.key}: ${l.text} auf der Zeichnung`).toBe(false);
          expect(l.left >= 0 && l.right <= p.width, `${s.key}: ${l.text} abgeschnitten`).toBe(true);
          expect(l.top >= 0 && l.bottom <= p.height, `${s.key}: ${l.text} abgeschnitten`).toBe(
            true,
          );
          for (const o of labels.slice(i + 1)) {
            expect(overlap(l, o), `${s.key}: ${l.text} und ${o.text}`).toBe(false);
          }
        });
      }
    },
  );

  it('zeigt jeden benannten Anschluss', () => {
    for (const s of symbols) {
      const names = s.connections.map((c) => c.defaultName).filter((n) => n !== '');
      expect(
        functionPreview(s, '#000000')
          .labels.map((l) => l.text)
          .sort(),
        s.key,
      ).toEqual(names.sort());
    }
  });

  it('lange Namen: ausgeschrieben, solange Platz ist, sonst am Ende noch zu unterscheiden', () => {
    const labels = (key: string, names: readonly string[]) => {
      const s = symbols.find((x) => x.key === key);
      if (s === undefined) throw new Error(key);
      const connections = s.connections.map((c, i) => ({ ...c, defaultName: names[i] ?? '' }));
      return functionPreview({ ...s, connections }, '#000000').labels.map((l) => l.text);
    };
    expect(labels('lamp', ['ANSCHLUSS-PLUS', 'ANSCHLUSS-MINUS'])).toEqual([
      'ANSCHLUSS-PLUS',
      'ANSCHLUSS-MINUS',
    ]);
    const long = ['A', 'B', 'C'].map((x) => `KLEMME-AUSSEN-${x}`);
    expect(labels('motor.3ph', long)).toEqual(['KLEM…N-A', 'KLEM…N-B', 'KLEM…N-C']);
  });

  it('spread: lässt Platz, behält Reihenfolge und Schwerpunkt', () => {
    expect(
      spread(
        [
          { at: 0, size: 4 },
          { at: 20, size: 4 },
        ],
        2,
      ),
    ).toEqual([0, 20]);
    expect(
      spread(
        [
          { at: 10, size: 10 },
          { at: 0, size: 10 },
        ],
        2,
      ),
    ).toEqual([11, -1]);
    expect(spread([], 2)).toEqual([]);
  });
});
