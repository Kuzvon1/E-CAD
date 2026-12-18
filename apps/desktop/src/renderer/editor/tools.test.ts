import { describe, expect, it } from 'vitest';
import {
  arcFromPoints,
  buildObject,
  dedupePoints,
  dimensionOffset,
  previewCommands,
  requiredPoints,
} from './tools';

const opts = { textHeight: 350 };

describe('tools', () => {
  it('Punktanzahl je Werkzeug', () => {
    expect(requiredPoints('line')).toBe(2);
    expect(requiredPoints('arc')).toBe(3);
    expect(requiredPoints('dimension')).toBe(3);
    expect(requiredPoints('text')).toBe(1);
    expect(requiredPoints('polyline')).toBeNull();
  });

  it('Linie, Rechteck (normalisiert), Kreis', () => {
    expect(
      buildObject(
        'line',
        'p',
        [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
        ],
        opts,
      ),
    ).toMatchObject({
      kind: 'line',
      start: { x: 0, y: 0 },
      end: { x: 1000, y: 0 },
    });
    expect(
      buildObject(
        'rectangle',
        'p',
        [
          { x: 2000, y: 3000 },
          { x: 1000, y: 1000 },
        ],
        opts,
      ),
    ).toMatchObject({ origin: { x: 1000, y: 1000 }, width: 1000, height: 2000 });
    expect(
      buildObject(
        'rectangle',
        'p',
        [
          { x: 0, y: 0 },
          { x: 0, y: 500 },
        ],
        opts,
      ),
    ).toBeNull();
    expect(
      buildObject(
        'circle',
        'p',
        [
          { x: 0, y: 0 },
          { x: 300, y: 400 },
        ],
        opts,
      ),
    ).toMatchObject({
      radius: 500,
    });
    expect(
      buildObject(
        'circle',
        'p',
        [
          { x: 5, y: 5 },
          { x: 5, y: 5 },
        ],
        opts,
      ),
    ).toBeNull();
  });

  it('Polylinie entfernt doppelte Punkte (Doppelklick) und braucht zwei Punkte', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(dedupePoints(pts)).toHaveLength(3);
    expect(buildObject('polyline', 'p', pts, opts)).toMatchObject({ kind: 'polyline' });
    expect(
      buildObject(
        'polyline',
        'p',
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        opts,
      ),
    ).toBeNull();
  });

  it('Bogen läuft gegen den Uhrzeigersinn von Start nach Ende', () => {
    const c = { x: 0, y: 0 };
    // Start rechts (0°), Ende oben (auf dem Bildschirm y negativ = 270° in der Modellkonvention)
    const arc = arcFromPoints(c, { x: 1000, y: 0 }, { x: 0, y: -1000 });
    expect(arc).toEqual({ radius: 1000, startAngle: 0, sweepAngle: -90_000 });
    expect(arcFromPoints(c, { x: 1000, y: 0 }, { x: 2000, y: 0 })).toBeNull();
    expect(arcFromPoints(c, c, { x: 5, y: 5 })).toBeNull();
  });

  it('Bemaßung: Abstand der Maßlinie mit Vorzeichen (Normale (-dy, dx))', () => {
    const s = { x: 0, y: 0 };
    const e = { x: 1000, y: 0 };
    expect(dimensionOffset(s, e, { x: 400, y: 300 })).toBe(300);
    expect(dimensionOffset(s, e, { x: 400, y: -300 })).toBe(-300);
    expect(buildObject('dimension', 'p', [s, e, { x: 400, y: 300 }], opts)).toMatchObject({
      kind: 'dimension',
      orientation: 'aligned',
      offset: 300,
      textHeight: 350,
    });
  });

  it('Text braucht Inhalt', () => {
    expect(buildObject('text', 'p', [{ x: 1, y: 2 }], opts)).toBeNull();
    expect(buildObject('text', 'p', [{ x: 1, y: 2 }], { ...opts, content: 'Hallo' })).toMatchObject(
      { kind: 'text', content: 'Hallo', height: 350, vAlign: 'baseline' },
    );
  });

  it('Vorschau: Gummiband je Werkzeug', () => {
    const cursor = { x: 500, y: 500 };
    expect(previewCommands('line', 'p', [{ x: 0, y: 0 }], cursor, opts)[0]?.op).toBe('line');
    expect(previewCommands('rectangle', 'p', [{ x: 0, y: 0 }], cursor, opts)[0]?.op).toBe('rect');
    expect(previewCommands('circle', 'p', [{ x: 0, y: 0 }], cursor, opts)[0]?.op).toBe('circle');
    expect(previewCommands('arc', 'p', [{ x: 0, y: 0 }], cursor, opts)[0]?.op).toBe('line');
    expect(
      previewCommands(
        'arc',
        'p',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        cursor,
        opts,
      )[0]?.op,
    ).toBe('arc');
    expect(previewCommands('polyline', 'p', [{ x: 0, y: 0 }], cursor, opts)[0]?.op).toBe(
      'polyline',
    );
    expect(previewCommands('text', 'p', [], cursor, opts)).toEqual([]);
    expect(previewCommands('line', 'p', [], cursor, opts)).toEqual([]);
  });
});
