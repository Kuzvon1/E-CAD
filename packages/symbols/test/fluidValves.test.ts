import { describe, expect, it } from 'vitest';
import type { SymbolDefinition } from '@ecad/core';
import { fluidLibrary } from '../src/index';

/**
 * M11 T5: Wegeventile. Schaltstellungen, Durchgänge, Sperren und Betätigungsseiten werden aus der
 * Zeichnung gelesen und mit einer von den Zeichenskripten unabhängigen Tabelle verglichen.
 * `a>b` Pfeil von a nach b, `a-b` Verbindung ohne Richtung, `|a` gesperrt. Felder von links nach rechts.
 */
interface Valve {
  readonly positions: readonly (readonly string[])[];
  readonly left: readonly string[];
  readonly right: readonly string[];
}

const valve = (positions: Valve['positions'], left: string, right = 'spring'): Valve => ({
  positions,
  left: left.split('+'),
  right: right.split('+'),
});

const on22 = ['1>2'];
const off22 = ['|1', '|2'];
const nc32 = [
  ['1>2', '|3'],
  ['2>3', '|1'],
];
const no32 = [
  ['2>3', '|1'],
  ['1>2', '|3'],
];
const parallel = ['B>T', 'P>A'];
const crossed = ['A>T', 'P>B'];
const two42 = [parallel, crossed];
const to4 = ['1>4', '2>3', '|5'];
const to2 = ['1>2', '4>5', '|3'];
const two52 = [to4, to2];
const centred = 'spring+solenoid';
const v43 = (mid: string[]): Valve => valve([parallel, mid, crossed], centred, centred);
const v53 = (mid: string[]): Valve => valve([to4, mid, to2], centred, centred);

const EXPECTED: Readonly<Record<string, Valve>> = {
  'valve.22.nc.manual': valve([on22, off22], 'manual'),
  'valve.22.nc.solenoid': valve([on22, off22], 'solenoid'),
  'valve.22.no.solenoid': valve([off22, on22], 'solenoid'),
  'valve.32.nc.manual': valve(nc32, 'manual'),
  'valve.32.nc.roller': valve(nc32, 'roller'),
  'valve.32.nc.solenoid': valve(nc32, 'solenoid'),
  'valve.32.no.solenoid': valve(no32, 'solenoid'),
  'valve.32.nc.pilot': valve(nc32, 'pilot+solenoid'),
  'valve.42.solenoid': valve(two42, 'solenoid'),
  'valve.42.manual': valve(two42, 'manual'),
  'valve.43.closed': v43(['|A', '|B', '|P', '|T']),
  'valve.43.bypass': v43(['P-T', '|A', '|B']),
  'valve.43.float': v43(['A-T', 'B-T', '|P']),
  'valve.52.manual': valve(two52, 'manual'),
  'valve.52.solenoid': valve(two52, 'solenoid'),
  'valve.52.pilot': valve(two52, 'pilot+solenoid'),
  'valve.52.double': valve(two52, 'solenoid', 'solenoid'),
  'valve.52.air': valve(two52, 'air', 'air'),
  'valve.53.closed': v53(['|1', '|2', '|3', '|4', '|5']),
  'valve.53.exhaust': v53(['2>3', '4>5', '|1']),
  'valve.53.pressure': v53(['1>2', '1>4', '|3', '|5']),
};

interface P {
  readonly x: number;
  readonly y: number;
}
const same = (a: P, b: P): boolean => a.x === b.x && a.y === b.y;

function read(def: SymbolDefinition): Valve {
  const lines = def.graphics.filter((g) => g.kind === 'line');
  const polys = def.graphics.filter((g) => g.kind === 'polyline');
  const rects = def.graphics.filter((g) => g.kind === 'rectangle');
  const boxes = rects.filter((r) => r.height === 800).sort((a, b) => a.origin.x - b.origin.x);
  const ports = def.connections.filter((c) => c.direction === 'up' || c.direction === 'down');
  const rest = boxes.find((b) =>
    ports.every((c) => c.position.x >= b.origin.x && c.position.x <= b.origin.x + b.width),
  );
  if (rest === undefined) throw new Error(`${def.key}: kein Ruhefeld`);
  // Jeder Anschluss endet mit einem Stutzen am Ruhefeld.
  for (const c of ports) {
    const edge = { x: c.position.x, y: c.direction === 'up' ? 400 : 1200 };
    expect(
      lines.some((l) => same(l.start, edge) && same(l.end, c.position)) ||
        lines.some((l) => same(l.start, c.position) && same(l.end, edge)),
      `${def.key}/${c.defaultName}`,
    ).toBe(true);
  }

  const positions = boxes.map((box) => {
    const at = ports.map((c) => ({
      name: c.defaultName,
      x: c.position.x + box.origin.x - rest.origin.x,
      y: c.direction === 'up' ? 400 : 1200,
    }));
    const name = (p: P): string | undefined => at.find((q) => same(q, p))?.name;
    const found: string[] = [];
    for (const l of lines) {
      const from = name(l.start);
      const to = name(l.end);
      const head = polys.some((h) => h.points.length === 3 && same(h.points[1] ?? l.start, l.end));
      if (from !== undefined && to !== undefined && head) found.push(`${from}>${to}`);
      // Sperre: kurzer Stutzen ins Feld mit Querstrich.
      else if (from !== undefined && Math.abs(l.end.y - l.start.y) === 150) {
        const bar = lines.some(
          (b) => b.start.y === l.end.y && b.end.y === l.end.y && b.end.x - b.start.x === 200,
        );
        if (bar) found.push(`|${from}`);
      }
    }
    for (const p of polys) {
      const from = name(p.points[0] ?? { x: 0, y: 0 });
      const to = name(p.points.at(-1) ?? { x: 0, y: 0 });
      if (from !== undefined && to !== undefined && !p.closed) found.push(`${from}-${to}`);
    }
    // Vollständig: jeder Anschluss ist in jeder Stellung verbunden oder gesperrt.
    const covered = new Set(found.flatMap((f) => f.split(/[>|-]/)));
    for (const q of at) expect(covered.has(q.name), `${def.key}: ${q.name}`).toBe(true);
    return found.sort();
  });

  const from = boxes[0]?.origin.x ?? 0;
  const last = boxes.at(-1);
  const to = (last?.origin.x ?? 0) + (last?.width ?? 0);
  const actuators = (outside: (x: number) => boolean): string[] => {
    const found: string[] = [];
    if (polys.some((p) => p.closed && p.points.some((q) => outside(q.x)))) {
      const air = lines.some((l) => l.stroke.lineType === 'dashed' && outside(l.end.x));
      found.push(air ? 'air' : 'pilot');
    }
    if (polys.some((p) => p.points.length === 6 && p.points.some((q) => outside(q.x))))
      found.push('spring');
    if (rects.some((r) => r.height === 400 && r.width === 400 && diagonal(r.origin.x, outside)))
      found.push('solenoid');
    if (def.graphics.some((g) => g.kind === 'circle' && g.radius === 150 && outside(g.center.x)))
      found.push('roller');
    if (
      lines.some((l) => outside(l.start.x) && l.start.x === l.end.x && l.end.y - l.start.y === 400)
    )
      found.push('manual');
    return found.sort();
  };
  // Eine Spule ist ein Quadrat mit Schrägstrich (das Vorsteuerfeld hat ein Dreieck).
  function diagonal(x: number, outside: (x: number) => boolean): boolean {
    return lines.some(
      (l) => outside(l.start.x) && l.start.x > x && l.start.x < x + 400 && l.start.y === 1000,
    );
  }
  return { positions, left: actuators((x) => x < from), right: actuators((x) => x > to) };
}

const valves = fluidLibrary.symbols.filter((s) => s.categoryId === 'directional');

describe('Wegeventile', () => {
  it('Tabelle = genau die Wegeventile', () => {
    expect(valves.map((s) => s.key).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(valves.map((s) => [s.key, s] as const))('%s', (key, def) => {
    const exp = EXPECTED[key];
    if (exp === undefined) throw new Error(key);
    const actual = read(def);
    expect(actual.positions).toEqual(exp.positions.map((p) => [...p].sort()));
    expect(actual.left).toEqual([...exp.left].sort());
    expect(actual.right).toEqual([...exp.right].sort());
  });

  it('Anschlussnamen je Bauart, Steueranschlüsse 14 links und 12 rechts', () => {
    const PORTS: Readonly<Record<string, string>> = {
      '22': '1,2',
      '32': '1,2,3',
      '42': 'A,B,P,T',
      '43': 'A,B,P,T',
      '52': '1,2,3,4,5',
      '53': '1,2,3,4,5',
    };
    for (const def of valves) {
      const main = def.connections.filter((c) => c.direction === 'up' || c.direction === 'down');
      expect(
        main
          .map((c) => c.defaultName)
          .sort()
          .join(','),
        def.key,
      ).toBe(PORTS[def.key.split('.')[1] ?? '']);
    }
    const air = valves.find((s) => s.key === 'valve.52.air');
    const pilot = (direction: string) =>
      air?.connections.find((c) => c.direction === direction)?.defaultName;
    expect([pilot('left'), pilot('right')]).toEqual(['14', '12']);
  });
});
