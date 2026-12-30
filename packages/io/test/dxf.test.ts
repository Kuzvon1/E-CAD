import { describe, expect, it } from 'vitest';
import type { DrawCommand, DxfDrawing, DxfEntity, PageDisplayList } from '@ecad/core';
import { DxfImportLimits, TextHAligns } from '@ecad/core';
import { readDxf, writeDxf } from '../src/index';
import { nearestAci, aciColor } from '../src/dxf/colors';
import { allCommandsPage, bestOf, expectGoldenBytes, item, latin1, stroke } from './helpers';

const options = { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 };

function write(page: PageDisplayList, extra: Partial<typeof options> = {}): Uint8Array {
  const r = writeDxf(page, { ...options, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function read(bytes: Uint8Array): DxfDrawing {
  const r = readDxf(bytes);
  if (!r.ok) throw new Error(`${String(r.error.params?.['reason'])}: ${r.error.detail ?? ''}`);
  return r.value;
}

const reasonOf = (bytes: Uint8Array): unknown => {
  const r = readDxf(bytes);
  if (r.ok) return 'ok';
  expect(r.error.code).toBe('VALIDATION_FAILED');
  return r.error.params?.['reason'];
};

/** Handgeschriebene Datei aus `code, wert, code, wert …`. */
const groups = (...pairs: (string | number)[]): string => pairs.map((v) => `${v}\n`).join('');
const section = (name: string, ...body: string[]): string =>
  groups(0, 'SECTION', 2, name) + body.join('') + groups(0, 'ENDSEC');
const file = (...sections: string[]): Uint8Array =>
  new Uint8Array(Buffer.from(sections.join('') + groups(0, 'EOF'), 'utf8'));
const entities = (...body: string[]): Uint8Array => file(section('ENTITIES', ...body));
const block = (name: string, ...body: string[]): string =>
  groups(0, 'BLOCK', 2, name, 10, 0, 20, 0) + body.join('') + groups(0, 'ENDBLK');
const insert = (name: string, ...extra: (string | number)[]): string =>
  groups(0, 'INSERT', 2, name, ...extra);
const line = (x1: number, y1: number, x2: number, y2: number, ...extra: (string | number)[]) =>
  groups(0, 'LINE', ...extra, 10, x1, 20, y1, 11, x2, 21, y2);

function must(e: DxfEntity | undefined): DxfEntity {
  if (!e) throw new Error('Element fehlt');
  return e;
}

/** Geometrie ohne Stil, Zahlen auf 6 Stellen. */
function geometry(e: DxfEntity): unknown {
  const { layer: _l, color: _c, lineWidth: _w, lineType: _t, ...rest } = e;
  return JSON.parse(
    JSON.stringify(rest, (_k, v: unknown) =>
      typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v,
    ),
  );
}

describe('writeDxf', () => {
  const page = (): PageDisplayList => {
    const base = allCommandsPage();
    return {
      ...base,
      items: [
        item([{ op: 'rect', x: 0, y: 0, width: 42000, height: 29700, stroke, fill: null }], {
          type: 'sheet',
        }),
        ...base.items,
        { ...item([{ op: 'line', x1: 1, y1: 2, x2: 3, y2: 4, stroke }]), layerId: 'l1' },
        { ...item([{ op: 'line', x1: 5, y1: 6, x2: 7, y2: 8, stroke }]), layerId: 'l2' },
      ],
    };
  };
  const layers = { layerNames: { l1: 'Ader/N:1', l2: 'ader_n_1' } };

  it('Golden: alle Zeichenbefehle, zweimal bytegleich', () => {
    const a = write(page(), layers);
    expect(Buffer.from(a).equals(Buffer.from(write(page(), layers)))).toBe(true);
    expectGoldenBytes('dxf-all-commands.dxf', a);
  });

  it('Aufbau: Version, Einheit, Abschnitte, CRLF, eindeutige Handles, Layer', () => {
    const text = latin1(write(page(), layers));
    expect(text.split('\r\n').join('')).not.toContain('\n');
    const lines = text.split('\r\n');
    const sections = lines.filter((_, i) => lines[i - 2] === 'SECTION' || lines[i - 3] === '  0');
    for (const name of ['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS']) {
      expect(sections).toContain(name);
    }
    expect(text).toContain('$ACADVER\r\n  1\r\nAC1015\r\n');
    expect(text).toContain('$INSUNITS\r\n 70\r\n4\r\n');
    expect(text).toContain('$MEASUREMENT\r\n 70\r\n1\r\n');
    const handles = lines.flatMap((l, i) =>
      (l === '  5' || l === '105') && lines[i - 1] !== '$HANDSEED' ? [lines[i + 1] ?? ''] : [],
    );
    const seed = parseInt(/\$HANDSEED\r\n {2}5\r\n([0-9A-F]+)/.exec(text)?.[1] ?? '', 16);
    expect(new Set(handles).size).toBe(handles.length);
    expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBe(seed - 1);
    // Strichlängen in mm: gestrichelt 12/6 × 0,35 mm
    expect(text).toContain('ECAD_DASHED_35');
    expect(text).toMatch(/ 49\r\n4\.20\r\n 74\r\n0\r\n 49\r\n-2\.10\r\n/);
    const drawing = read(write(page(), layers));
    expect(drawing.layers.map((l) => l.name)).toEqual(['0', 'Rahmen', 'Ader_N_1', 'ader_n_1_2']);
    expect(drawing.millimetersPerUnit).toBe(1);
    expect(drawing.version).toBe('AC1015');
    expect(drawing.warnings).toEqual([]);
  });

  it('Rechenbeispiel: Linie und Bogen auf A3 quer', () => {
    const drawing = read(
      write({
        pageId: 'p',
        sheetWidth: 42000,
        sheetHeight: 29700,
        items: [
          item([
            { op: 'line', x1: 1000, y1: 2000, x2: 11000, y2: 2000, stroke },
            { op: 'arc', cx: 10000, cy: 10000, r: 500, startAngle: 0, sweepAngle: 90_000, stroke },
          ]),
        ],
      }),
    );
    expect(drawing.entities.map(geometry)).toEqual([
      { kind: 'line', x1: 10, y1: 277, x2: 110, y2: 277 },
      { kind: 'arc', cx: 100, cy: 197, r: 5, startAngle: 270, sweep: 90 },
    ]);
  });

  it('Faktor gilt für Längen und Texthöhe', () => {
    const drawing = read(write(allCommandsPage(), { scale: 5 }));
    const text = drawing.entities.find((e) => e.kind === 'text');
    expect(text).toMatchObject({ x: 100, y: (297 - 80) * 5, height: 17.5 });
  });

  it('ungültige Eingaben → VALIDATION_FAILED', () => {
    const bad = writeDxf(allCommandsPage(), { ...options, scale: 0.5 });
    expect(bad.ok ? 'ok' : bad.error.params?.['reason']).toBe('invalidScale');
    const nan = writeDxf({ ...allCommandsPage(), sheetHeight: NaN }, options);
    expect(nan.ok).toBe(false);
  });

  it('Farbpalette: Schwarz/Weiß → 7, Grundfarben exakt', () => {
    expect(nearestAci('#000000')).toBe(7);
    expect(nearestAci('#ffffff')).toBe(7);
    expect(nearestAci('#ff0000')).toBe(1);
    expect(nearestAci('#0000ff')).toBe(5);
    expect(aciColor(nearestAci('#808080'))).toBe('#808080');
  });
});

// ---------------------------------------------------------------------------
// Roundtrip
// ---------------------------------------------------------------------------

function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

const Alphabet = [
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- nur Zeichen der Grundebene
  ...'abcXYZ019 äöüÄÖÜß°±²µΩ€–—„“%^\\U+{};~#|<>/*?"=\'`,.:-_()[]!§$&@',
  '%%',
  '%%d',
  '\\U+0041',
  '\\P',
  '^J',
  '😀',
  '中',
];

function randomPage(seed: number): PageDisplayList {
  const r = random(seed);
  const int = (min: number, max: number): number => min + Math.floor(r() * (max - min + 1));
  const x = (): number => int(-5000, 90_000);
  const paint = (): { stroke: typeof stroke | null; fill: string | null } => {
    const which = int(0, 2);
    return { stroke: which === 1 ? null : stroke, fill: which === 0 ? null : '#ff0000' };
  };
  const command = (): DrawCommand => {
    switch (int(0, 5)) {
      case 0:
        return { op: 'line', x1: x(), y1: x(), x2: x(), y2: x(), stroke };
      case 1: {
        const points = Array.from({ length: int(2, 7) * 2 }, x);
        return { op: 'polyline', points, closed: r() < 0.5, ...paint() };
      }
      case 2:
        return {
          op: 'rect',
          x: x(),
          y: x(),
          width: int(1, 9000),
          height: int(1, 9000),
          ...paint(),
        };
      case 3:
        return { op: 'circle', cx: x(), cy: x(), r: int(1, 20_000), ...paint() };
      case 4: {
        const sweep = (r() < 0.5 ? -1 : 1) * int(1, 359_999);
        return {
          op: 'arc',
          cx: x(),
          cy: x(),
          r: int(1, 20_000),
          startAngle: int(-720_000, 720_000),
          sweepAngle: r() < 0.05 ? 360_000 : sweep,
          stroke,
        };
      }
      default:
        return {
          op: 'text',
          x: x(),
          y: x(),
          text: Array.from(
            { length: int(1, 20) },
            () => Alphabet[int(0, Alphabet.length - 1)],
          ).join(''),
          height: int(1, 2000),
          rotation: int(-360_000, 360_000),
          hAlign: TextHAligns[int(0, 2)] ?? 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: '#000000',
          scaleX: 1,
        };
    }
  };
  return {
    pageId: `p${seed}`,
    sheetWidth: int(21_000, 84_100),
    sheetHeight: int(14_800, 59_400),
    items: [item(Array.from({ length: int(1, 40) }, command))],
  };
}

const turn = (v: number): number => ((v % 360_000) + 360_000) % 360_000;

/** Erwartung nach ADR 0052 in 1/100 mm und 1/1000 Grad, y nach unten. */
function expected(c: DrawCommand): unknown[] {
  const polygon = (points: readonly number[], closed: boolean, s: unknown, fill: unknown) => [
    ...(fill !== null && closed
      ? [{ kind: 'polyline', points, closed: true, filled: true, outlined: false }]
      : []),
    ...(s !== null ? [{ kind: 'polyline', points, closed, filled: false, outlined: true }] : []),
  ];
  switch (c.op) {
    case 'image':
      return [];
    case 'line':
      return [{ kind: 'line', x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2 }];
    case 'polyline':
      return polygon(c.points, c.closed, c.stroke, c.fill);
    case 'rect': {
      const x2 = c.x + c.width;
      const y2 = c.y + c.height;
      return polygon([c.x, c.y, x2, c.y, x2, y2, c.x, y2], true, c.stroke, c.fill);
    }
    case 'circle': {
      const base = { kind: 'circle', cx: c.cx, cy: c.cy, r: c.r };
      return [
        ...(c.fill !== null ? [{ ...base, filled: true, outlined: false }] : []),
        ...(c.stroke !== null ? [{ ...base, filled: false, outlined: true }] : []),
      ];
    }
    case 'arc': {
      const base = { cx: c.cx, cy: c.cy, r: c.r };
      if (Math.abs(c.sweepAngle) >= 360_000) {
        return [{ kind: 'circle', ...base, filled: false, outlined: true }];
      }
      const start = turn(c.sweepAngle > 0 ? c.startAngle : c.startAngle + c.sweepAngle);
      return [{ kind: 'arc', ...base, start, sweep: Math.abs(c.sweepAngle) }];
    }
    case 'text':
      return [
        {
          kind: 'text',
          x: c.x,
          y: c.y,
          content: c.text,
          height: c.height,
          rotation: turn(c.rotation),
          hAlign: c.hAlign,
          vAlign: 'baseline',
        },
      ];
  }
}

/** Gelesenes Element zurück in Seitenkoordinaten; muss ohne Rest aufgehen. */
function back(e: DxfEntity, height: number): unknown {
  const whole = (v: number, unit: number): number => {
    const n = Math.round(v * unit);
    expect(Math.abs(v * unit - n)).toBeLessThan(1e-6);
    return n + 0;
  };
  const x = (v: number): number => whole(v, 100);
  const y = (v: number): number => height - whole(v, 100);
  switch (e.kind) {
    case 'line':
      return { kind: e.kind, x1: x(e.x1), y1: y(e.y1), x2: x(e.x2), y2: y(e.y2) };
    case 'polyline':
      return {
        kind: e.kind,
        points: e.points.map((v, i) => (i % 2 === 0 ? x(v) : y(v))),
        closed: e.closed,
        filled: e.filled,
        outlined: e.outlined,
      };
    case 'circle':
      return {
        kind: e.kind,
        cx: x(e.cx),
        cy: y(e.cy),
        r: x(e.r),
        filled: e.filled,
        outlined: e.outlined,
      };
    case 'arc': {
      const sweep = whole(e.sweep, 1000);
      const start = turn(-(whole(e.startAngle, 1000) + sweep));
      return { kind: e.kind, cx: x(e.cx), cy: y(e.cy), r: x(e.r), start, sweep };
    }
    case 'text':
      return {
        kind: e.kind,
        x: x(e.x),
        y: y(e.y),
        content: e.content,
        height: x(e.height),
        rotation: turn(-whole(e.rotation, 1000)),
        hAlign: e.hAlign,
        vAlign: e.vAlign,
      };
  }
}

describe('readDxf(writeDxf(p)) = p', () => {
  it('200 Zufallsseiten', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const page = randomPage(seed);
      const drawing = read(write(page));
      expect(drawing.warnings, `Seite ${seed}`).toEqual([]);
      expect(
        drawing.entities.map((e) => back(e, page.sheetHeight)),
        `Seite ${seed}`,
      ).toEqual(page.items.flatMap((i) => i.commands.flatMap(expected)));
    }
  });
});

// ---------------------------------------------------------------------------
// Fremddateien
// ---------------------------------------------------------------------------

describe('readDxf: handgeschriebene Fremddateien', () => {
  it('R12 ohne HEADER: POLYLINE mit Ausbuchtung, TEXT mit %%-Folgen, SOLID, Windows-1252', () => {
    const text = [
      section(
        'ENTITIES',
        line(0, 0, 10, 0, 8, 'K', 62, 1),
        groups(0, 'POLYLINE', 8, 'K', 66, 1, 70, 0),
        groups(0, 'VERTEX', 8, 'K', 10, 0, 20, 0),
        groups(0, 'VERTEX', 8, 'K', 10, 10, 20, 0, 42, 1),
        groups(0, 'VERTEX', 8, 'K', 10, 20, 20, 0),
        groups(0, 'SEQEND'),
        groups(0, 'CIRCLE', 10, 5, 20, 5, 40, 2),
        groups(0, 'ARC', 10, 0, 20, 0, 40, 3, 50, 350, 51, 10),
        groups(0, 'TEXT', 10, 1, 20, 2, 40, 2.5, 1, 'Ma\xdf 45%%d %%p1 %%c8 %%uX%%u'),
        groups(0, 'SOLID', 10, 0, 20, 0, 11, 4, 21, 0, 12, 0, 22, 4, 13, 4, 23, 4),
      ),
      groups(0, 'EOF'),
    ].join('');
    const drawing = read(new Uint8Array(Buffer.from(text, 'latin1')));
    expect(drawing.version).toBe('');
    expect(drawing.millimetersPerUnit).toBeNull();
    expect(drawing.warnings).toEqual([]);
    expect(drawing.entities.map(geometry)).toEqual([
      { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 0 },
      { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 0 },
      { kind: 'arc', cx: 15, cy: 0, r: 5, startAngle: 180, sweep: 180 },
      { kind: 'circle', cx: 5, cy: 5, r: 2, filled: false, outlined: true },
      { kind: 'arc', cx: 0, cy: 0, r: 3, startAngle: 350, sweep: 20 },
      {
        kind: 'text',
        x: 1,
        y: 2,
        content: 'Maß 45° ±1 Ø8 X',
        height: 2.5,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
      },
      {
        kind: 'polyline',
        points: [0, 0, 4, 0, 4, 4, 0, 4],
        closed: true,
        filled: true,
        outlined: false,
      },
    ]);
    expect(drawing.entities[0]).toMatchObject({ layer: 'K', color: '#ff0000' });
    expect(drawing.layers).toMatchObject([
      { name: 'K', entityCount: 3 },
      { name: '0', entityCount: 4 },
    ]);
    expect(drawing.bounds).toEqual({ minX: 0, minY: -5, maxX: 20, maxY: 7 });
  });

  it('2007 in UTF-8: Layertabelle, Einheit Zoll, Linientypen, verstecktes Layer', () => {
    const drawing = read(
      file(
        section('HEADER', groups(9, '$ACADVER', 1, 'AC1021', 9, '$INSUNITS', 70, 1)),
        section(
          'TABLES',
          groups(0, 'TABLE', 2, 'LAYER'),
          groups(0, 'LAYER', 2, 'Wände', 70, 0, 62, 5, 6, 'HIDDEN2', 370, 50),
          groups(0, 'LAYER', 2, 'Aus', 70, 0, 62, -3, 6, 'CONTINUOUS'),
          groups(0, 'ENDTAB'),
        ),
        section(
          'ENTITIES',
          groups(0, 'TEXT', 8, 'WÄNDE', 10, 0, 20, 0, 40, 1, 1, 'Größe Ω 中'),
          line(0, 0, 1, 1, 8, 'Aus', 420, 0x123456, 6, 'CENTER', 370, 25),
        ),
      ),
    );
    expect(drawing.millimetersPerUnit).toBe(25.4);
    expect(drawing.layers).toEqual([
      {
        name: 'Wände',
        color: '#0000ff',
        lineWidth: 50,
        lineType: 'dashed',
        hidden: false,
        entityCount: 1,
      },
      {
        name: 'Aus',
        color: '#00ff00',
        lineWidth: null,
        lineType: 'solid',
        hidden: true,
        entityCount: 1,
      },
    ]);
    expect(drawing.entities[0]).toMatchObject({ layer: 'Wände', content: 'Größe Ω 中' });
    expect(drawing.entities[1]).toMatchObject({
      color: '#123456',
      lineType: 'dashDot',
      lineWidth: 25,
    });
  });

  it('Blöcke gedreht, gespiegelt, ungleich skaliert, verschachtelt, mit „Von Block“', () => {
    const parts = block(
      'T',
      line(0, 0, 10, 0, 8, '0', 62, 0),
      groups(0, 'ARC', 8, 'Fest', 10, 0, 20, 0, 40, 5, 50, 0, 51, 90),
    );
    const drawing = read(
      file(
        section('BLOCKS', parts, block('AUSSEN', insert('t', 10, 1, 20, 0))),
        section(
          'ENTITIES',
          insert('T', 10, 100, 20, 0, 50, 90),
          insert('T', 10, 0, 20, 0, 41, -1),
          insert('AUSSEN', 10, 0, 20, 50, 41, 2, 42, 2, 8, 'A', 62, 1),
        ),
      ),
    );
    expect(drawing.entities.map(geometry)).toEqual([
      { kind: 'line', x1: 100, y1: 0, x2: 100, y2: 10 },
      { kind: 'arc', cx: 100, cy: 0, r: 5, startAngle: 90, sweep: 90 },
      { kind: 'line', x1: 0, y1: 0, x2: -10, y2: 0 },
      { kind: 'arc', cx: 0, cy: 0, r: 5, startAngle: 90, sweep: 90 },
      { kind: 'line', x1: 2, y1: 50, x2: 22, y2: 50 },
      { kind: 'arc', cx: 2, cy: 50, r: 10, startAngle: 0, sweep: 90 },
    ]);
    // Layer 0 erbt den Layer des Verweises, „Von Block“ dessen Farbe.
    expect(drawing.entities[4]).toMatchObject({ layer: 'A', color: null });
    expect(drawing.entities[5]).toMatchObject({ layer: 'Fest' });
  });

  it('Layer 0 und Farbe „Von Block“ kommen vom Verweis', () => {
    const drawing = read(
      file(
        section('BLOCKS', block('T', line(0, 0, 1, 0, 8, '0', 62, 0))),
        section('ENTITIES', insert('T', 8, 'Rot', 62, 1)),
      ),
    );
    expect(drawing.entities[0]).toMatchObject({ layer: 'Rot', color: '#ff0000' });
  });

  it('ungleich skaliert: Kreis wird Linienzug; Rasterverweis; OCS-Spiegelung', () => {
    const drawing = read(
      file(
        section('BLOCKS', block('K', groups(0, 'CIRCLE', 10, 0, 20, 0, 40, 1))),
        section(
          'ENTITIES',
          insert('K', 41, 4, 42, 2),
          insert('K', 70, 2, 71, 2, 44, 10, 45, 20),
          groups(0, 'CIRCLE', 10, 5, 20, 1, 40, 2, 210, 0, 220, 0, 230, -1),
          groups(0, 'ARC', 10, 0, 20, 0, 40, 2, 50, 0, 51, 90, 230, -1),
        ),
      ),
    );
    const [ellipse, ...rest] = drawing.entities;
    expect(ellipse).toMatchObject({ kind: 'polyline', closed: true });
    if (ellipse?.kind === 'polyline') {
      for (let i = 0; i < ellipse.points.length; i += 2) {
        const x = ellipse.points[i] ?? 0;
        const y = ellipse.points[i + 1] ?? 0;
        expect((x / 4) ** 2 + (y / 2) ** 2).toBeCloseTo(1, 9);
      }
      expect(ellipse.points.length / 2).toBeGreaterThan(60);
    }
    expect(rest.map((e) => (e.kind === 'circle' ? [e.cx, e.cy] : null))).toEqual([
      [0, 0],
      [10, 0],
      [0, 20],
      [10, 20],
      [-5, 1],
      null,
    ]);
    expect(geometry(must(rest[5]))).toEqual({
      kind: 'arc',
      cx: 0,
      cy: 0,
      r: 2,
      startAngle: 90,
      sweep: 90,
    });
    expect(drawing.warnings).toEqual([{ code: 'curveApproximated', params: { count: 1 } }]);
  });

  it('LWPOLYLINE mit Bogenstücken (auch im Uhrzeigersinn, geschlossen)', () => {
    const drawing = read(
      entities(
        groups(0, 'LWPOLYLINE', 90, 3, 70, 1, 10, 0, 20, 0, 42, -1, 10, 4, 20, 0, 10, 4, 20, -3),
      ),
    );
    expect(drawing.entities.map(geometry)).toEqual([
      { kind: 'arc', cx: 2, cy: 0, r: 2, startAngle: 0, sweep: 180 },
      { kind: 'line', x1: 4, y1: 0, x2: 4, y2: -3 },
      { kind: 'line', x1: 4, y1: -3, x2: 0, y2: 0 },
    ]);
  });

  it('MTEXT mit Formatcodes, Fortsetzungsgruppen, Ausrichtung und Richtungsvektor', () => {
    const drawing = read(
      entities(
        groups(0, 'MTEXT', 10, 3, 20, 4, 40, 2, 71, 5, 11, 0, 21, 1),
        groups(3, '{\\fArial|b1;Zeile\\~1}\\P\\H0.7x;', 1, '\\S1^2; \\{a\\} \\LU\\l \\U+00B5'),
      ),
    );
    expect(drawing.entities.map(geometry)).toEqual([
      {
        kind: 'text',
        x: 3,
        y: 4,
        content: 'Zeile\u00a01\n1/2 {a} U µ',
        height: 2,
        rotation: 90,
        hAlign: 'center',
        vAlign: 'middle',
      },
    ]);
  });

  it('HATCH, ELLIPSE, SPLINE, DIMENSION; Unbekanntes und Papierbereich gezählt', () => {
    const drawing = read(
      file(
        section('BLOCKS', block('*D1', line(1, 1, 2, 2), groups(0, 'POINT', 10, 0, 20, 0))),
        section(
          'ENTITIES',
          groups(0, 'HATCH', 2, 'SOLID', 70, 1, 91, 2),
          groups(92, 1, 93, 3, 72, 1, 10, 0, 20, 0, 11, 4, 21, 0),
          groups(72, 1, 10, 4, 20, 0, 11, 4, 21, 3, 72, 1, 10, 4, 20, 3, 11, 0, 21, 0, 97, 0),
          groups(92, 1, 93, 1, 72, 2, 10, 9, 20, 9, 40, 1, 50, 0, 51, 360, 73, 1, 97, 0),
          groups(75, 0, 76, 1, 98, 0),
          groups(0, 'HATCH', 2, 'ANSI31', 70, 0, 91, 0),
          groups(0, 'ELLIPSE', 10, 0, 20, 0, 11, 4, 21, 0, 40, 0.5, 41, 0, 42, 6.283185307179586),
          groups(0, 'SPLINE', 70, 0, 71, 2, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1),
          groups(10, 0, 20, 0, 10, 5, 20, 10, 10, 10, 20, 0),
          groups(0, 'DIMENSION', 2, '*D1', 10, 50, 20, 50),
          groups(0, '3DFACE', 10, 0, 20, 0),
          groups(0, '3DFACE', 10, 0, 20, 0),
          line(0, 0, 1, 1, 67, 1),
          line(0, 0, 1, 1, 30, 5, 31, 5),
          insert('FEHLT'),
        ),
      ),
    );
    const [hatch, circle, ellipse, spline, dimension, flat] = drawing.entities;
    expect(geometry(must(hatch))).toEqual({
      kind: 'polyline',
      points: [0, 0, 4, 0, 4, 3],
      closed: true,
      filled: true,
      outlined: false,
    });
    expect(circle).toMatchObject({ kind: 'circle', cx: 9, cy: 9, r: 1, filled: true });
    expect(ellipse).toMatchObject({ kind: 'polyline', closed: true });
    expect(spline).toMatchObject({ kind: 'polyline', closed: false });
    if (spline?.kind === 'polyline') {
      expect(spline.points.slice(0, 2)).toEqual([0, 0]);
      expect(spline.points.slice(-2)).toEqual([10, 0]);
      expect(Math.max(...spline.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(5, 6);
    }
    expect(dimension).toMatchObject({ kind: 'line', x1: 1, y1: 1, x2: 2, y2: 2 });
    expect(flat).toMatchObject({ kind: 'line' });
    expect(drawing.entities).toHaveLength(6);
    expect(drawing.warnings).toEqual([
      { code: 'entitySkipped', params: { type: '3DFACE', count: 2 } },
      { code: 'entitySkipped', params: { type: 'HATCH', count: 1 } },
      { code: 'entitySkipped', params: { type: 'POINT', count: 1 } },
      { code: 'curveApproximated', params: { count: 2 } },
      { code: 'blockSkipped', params: { name: 'FEHLT' } },
      { code: 'flattened', params: { count: 1 } },
      { code: 'paperSpaceSkipped', params: { count: 1 } },
    ]);
  });

  it('Attribute gezählt, gespiegelter Text bleibt lesbar, Randstücke mit Ellipse und Spline', () => {
    const drawing = read(
      file(
        section('BLOCKS', block('T', groups(0, 'TEXT', 10, 2, 20, 0, 40, 1, 1, 'ab'))),
        section(
          'ENTITIES',
          insert('T', 41, -1, 66, 1),
          groups(0, 'ATTRIB', 1, 'x', 0, 'ATTRIB', 1, 'y', 0, 'SEQEND'),
          groups(0, 'HATCH', 70, 1, 91, 2),
          groups(92, 1, 93, 2, 72, 3, 10, 0, 20, 0, 11, 4, 21, 0, 40, 0.5, 50, 0, 51, 180, 73, 1),
          groups(72, 4, 94, 1, 73, 0, 74, 0, 95, 4, 96, 2, 40, 0, 40, 0, 40, 1, 40, 1),
          groups(10, -4, 20, 0, 10, 4, 20, 0, 97, 0, 97, 1, 330, 'A'),
          groups(92, 3, 72, 1, 73, 1, 93, 3, 10, 0, 20, 0, 42, 0, 10, 2, 20, 0, 42, 1),
          groups(10, 2, 20, 2, 42, 0, 97, 0, 75, 0, 76, 1, 98, 0),
        ),
      ),
    );
    const [text, ellipse, bulged] = drawing.entities;
    expect(text).toMatchObject({ kind: 'text', x: -2, y: 0, rotation: 0, hAlign: 'right' });
    for (const area of [ellipse, bulged]) {
      expect(area).toMatchObject({ kind: 'polyline', closed: true, filled: true });
    }
    if (ellipse?.kind === 'polyline') {
      expect(Math.max(...ellipse.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(2, 2);
    }
    if (bulged?.kind === 'polyline') {
      expect(Math.max(...bulged.points.filter((_, i) => i % 2 === 0))).toBeCloseTo(3, 2);
    }
    expect(drawing.warnings).toEqual([
      { code: 'entitySkipped', params: { type: 'ATTRIB', count: 2 } },
      { code: 'curveApproximated', params: { count: 2 } },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Feindliche Dateien
// ---------------------------------------------------------------------------

describe('readDxf: feindliche Dateien liefern nie eine Ausnahme', () => {
  const ascii = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'latin1'));

  it('Blockschleife: Verweis wird gemeldet, Rest gelesen', () => {
    const drawing = read(
      file(
        section(
          'BLOCKS',
          block('A', line(0, 0, 1, 0), insert('B')),
          block('B', insert('A'), ...Array.from({ length: 10 }, () => insert('B'))),
        ),
        section('ENTITIES', insert('A')),
      ),
    );
    expect(drawing.entities).toHaveLength(1);
    expect(drawing.warnings.map((w) => w.code)).toEqual(['blockSkipped', 'blockSkipped']);
  });

  it('Blockbombe wird vor dem Auflösen abgelehnt', () => {
    const blocks = [block('B0', line(0, 0, 1, 0))];
    for (let i = 1; i < 12; i++) {
      blocks.push(block(`B${i}`, ...Array.from({ length: 10 }, () => insert(`B${i - 1}`))));
    }
    const bomb = file(section('BLOCKS', ...blocks), section('ENTITIES', insert('B11')));
    const array = file(
      section('BLOCKS', block('B', line(0, 0, 1, 0))),
      section('ENTITIES', insert('B', 70, 1e9, 71, 1e9)),
    );
    const ms = bestOf(2000, () => {
      expect(reasonOf(bomb)).toBe('dxfTooManyEntities');
      expect(reasonOf(array)).toBe('dxfTooManyEntities');
    });
    expect(ms).toBeLessThan(2000);
  });

  it('riesiges Raster leerer Blöcke und zu tiefe Verschachtelung enden', () => {
    const empty = file(
      section('BLOCKS', block('L'), block('M', insert('L', 70, 1e6, 71, 1e6))),
      section('ENTITIES', insert('M', 70, 1e6, 71, 1e6)),
    );
    const r = readDxf(empty);
    expect(r.ok || r.error.params?.['reason'] === 'dxfTooManyEntities').toBe(true);
    const chain = [block('C0', line(0, 0, 1, 0))];
    for (let i = 1; i <= 40; i++) chain.push(block(`C${i}`, insert(`C${i - 1}`)));
    const deep = read(file(section('BLOCKS', ...chain), section('ENTITIES', insert('C40'))));
    expect(deep.entities).toEqual([]);
    expect(deep.warnings).toEqual([{ code: 'blockSkipped', params: { name: 'C24' } }]);
    const edge = read(file(section('BLOCKS', ...chain), section('ENTITIES', insert('C15'))));
    expect(edge.entities).toHaveLength(1);
  });

  it('NaN, 1e300, Unsinn und Nullradius verwerfen nur das Element', () => {
    const drawing = read(
      entities(
        line(0, 0, 1, 0),
        groups(0, 'LINE', 10, 'NaN', 20, 0, 11, 1, 21, 0),
        groups(0, 'LINE', 10, 1e300, 20, 0, 11, 1, 21, 0),
        groups(0, 'LINE', 10, 'Infinity', 20, 0, 11, 1, 21, 0),
        groups(0, 'CIRCLE', 10, 0, 20, 0, 40, 0),
        groups(0, 'ARC', 10, 0, 20, 0, 40, 1, 50, 'x', 51, 90),
        groups(0, 'TEXT', 10, 0, 20, 0, 40, -1, 1, 'a'),
        groups(0, 'LWPOLYLINE', 10, 0, 20, 0, 42, 'NaN', 10, 1, 20, 1),
        groups(0, 'ELLIPSE', 10, 0, 20, 0, 11, 1e300, 21, 0, 40, 1),
      ),
    );
    expect(drawing.entities).toHaveLength(1);
    expect(drawing.warnings).toEqual([{ code: 'invalidGeometry', params: { count: 8 } }]);
  });

  it('abgeschnitten, binär, DWG, Müll, zu groß', () => {
    const whole = write(allCommandsPage());
    for (let cut = 0; cut < whole.length - 8; cut += 97) {
      expect(reasonOf(whole.slice(0, cut)), `Schnitt ${cut}`).toBe('dxfUnreadable');
    }
    expect(reasonOf(ascii('AutoCAD Binary DXF\r\n\x1a\0'))).toBe('dxfBinary');
    expect(reasonOf(ascii('AC1032\0\0\0\0'))).toBe('dxfDwg');
    expect(reasonOf(new Uint8Array(1000))).toBe('dxfUnreadable');
    expect(reasonOf(ascii('<svg/>\n'))).toBe('dxfUnreadable');
    expect(reasonOf(ascii(groups(0, 'EOF')))).toBe('dxfUnreadable');
    expect(reasonOf(new Uint8Array(DxfImportLimits.maxFileBytes + 1))).toBe('dxfTooLarge');
    const noise = random(7);
    for (let n = 0; n < 200; n++) {
      const bytes = Uint8Array.from(whole);
      for (let k = 0; k < 20; k++) {
        bytes[Math.floor(noise() * bytes.length)] = Math.floor(noise() * 256);
      }
      expect(() => readDxf(bytes)).not.toThrow();
    }
  });

  it('50 MB Leerzeilen → sofort Fehlerwert', () => {
    const bytes = new Uint8Array(DxfImportLimits.maxFileBytes).fill(10);
    const ms = bestOf(1000, () => {
      expect(reasonOf(bytes)).toBe('dxfUnreadable');
    });
    expect(ms).toBeLessThan(1000);
  });

  it('zu viele Elemente und zu viele Layer', () => {
    const many = entities(line(0, 0, 1, 0).repeat(DxfImportLimits.maxEntities + 1));
    expect(reasonOf(many)).toBe('dxfTooManyEntities');
    const layers = Array.from({ length: 1001 }, (_, i) => line(0, 0, 1, 0, 8, `L${i}`));
    expect(reasonOf(entities(...layers))).toBe('dxfTooLarge');
  });

  it('viele Splines: Punktgrenze greift schon beim Lesen', () => {
    const spline =
      groups(0, 'SPLINE', 71, 1, 40, 0, 40, 0, 40, 1, 40, 2, 40, 2) +
      groups(10, 0, 20, 0, 10, 1, 20, 1, 10, 2, 20, 0);
    const big =
      groups(0, 'SPLINE', 71, 1) +
      [0, ...Array.from({ length: 200 }, (_, i) => i), 199].map((k) => groups(40, k)).join('') +
      Array.from({ length: 200 }, (_, i) => groups(10, i, 20, 0)).join('');
    expect(read(entities(spline)).entities).toHaveLength(1);
    expect(reasonOf(entities(big.repeat(2100)))).toBe('dxfTooManyEntities');
  });

  it('viele offene Formatcodes bleiben schnell', () => {
    const bytes = entities(groups(0, 'MTEXT', 40, 1, 1, '\\H'.repeat(400_000)));
    expect(bestOf(1000, () => read(bytes))).toBeLessThan(1000);
  });
});

describe('Messwerte', () => {
  it('500 Seiten schreiben', () => {
    const page = randomPage(3);
    const pages = Array.from({ length: 500 }, () => page);
    let bytes = 0;
    const ms = bestOf(30_000, () => {
      bytes = 0;
      for (const p of pages) bytes += write(p).length;
    });
    process.stdout.write(`DXF schreiben: 500 Seiten, ${bytes} Bytes, ${ms.toFixed(0)} ms\n`);
    expect(ms).toBeLessThan(30_000);
  }, 200_000);

  it('100 000 Elemente lesen', () => {
    const bytes = entities(line(1.25, 2.5, 3.75, 4, 8, 'K').repeat(DxfImportLimits.maxEntities));
    let drawing!: DxfDrawing;
    const ms = bestOf(10_000, () => {
      drawing = read(bytes);
    });
    expect(drawing.entities).toHaveLength(DxfImportLimits.maxEntities);
    process.stdout.write(
      `DXF lesen: 100000 Elemente, ${bytes.length} Bytes, ${ms.toFixed(0)} ms\n`,
    );
    expect(ms).toBeLessThan(10_000);
  }, 45_000);
});
