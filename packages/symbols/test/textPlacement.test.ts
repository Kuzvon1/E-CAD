import { describe, expect, it } from 'vitest';
import type { SymbolDefinition } from '@ecad/core';
import { builtinLibraries } from '../src/index';

/**
 * M11: Gerätetexte und Anschlussnamen der neuen Symbole dürfen weder auf der geraden Verlängerung eines
 * Anschlusses (dort läuft die Leitung) noch auf der Zeichnung liegen. Geprüft in Grundlage, ohne Drehung.
 */
interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Beispieltexte in üblicher Länge; Breite = 0,6 mal Höhe je Zeichen. */
const SAMPLES: Readonly<Record<string, string>> = {
  designation: '-QM1',
  description: 'Spannzylinder',
  technicalData: 'TIC',
};

function textBox(
  x: number,
  y: number,
  text: string,
  height: number,
  hAlign: string,
  vAlign: string,
): Box {
  const width = text.length * height * 0.6;
  const x0 = hAlign === 'left' ? x : hAlign === 'right' ? x - width : x - width / 2;
  const y0 = vAlign === 'top' ? y : vAlign === 'bottom' ? y - height : y - height / 2;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

/** Lage der Anschlussnamen wie core `layoutSymbolInstance`. */
function nameBox(c: SymbolDefinition['connections'][number]): Box {
  const { x, y } = c.position;
  if (c.nameLabel !== null)
    return textBox(
      x + c.nameLabel.offset.x,
      y + c.nameLabel.offset.y,
      c.defaultName,
      200,
      c.nameLabel.hAlign,
      c.nameLabel.vAlign,
    );
  if (c.direction === 'up') return textBox(x - 100, y + 100, c.defaultName, 200, 'right', 'top');
  if (c.direction === 'down')
    return textBox(x - 100, y - 100, c.defaultName, 200, 'right', 'bottom');
  return textBox(x, y - 100, c.defaultName, 200, 'center', 'bottom');
}

/** Schneidet die Strecke das Innere des Kastens? (Berühren am Rand zählt nicht.) */
function crosses(b: Box, ax: number, ay: number, bx: number, by: number): boolean {
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [ax - bx, ax - b.x0 - 1],
    [bx - ax, b.x1 - 1 - ax],
    [ay - by, ay - b.y0 - 1],
    [by - ay, b.y1 - 1 - ay],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 <= t1;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const RAY = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;

function onExtension(def: SymbolDefinition, box: Box): boolean {
  return def.connections.some((c) => {
    const [dx, dy] = RAY[c.direction];
    const { x, y } = c.position;
    return crosses(box, x, y, x + dx * 20_000, y + dy * 20_000);
  });
}

function onDrawing(def: SymbolDefinition, box: Box): boolean {
  return def.graphics.some((g) => {
    switch (g.kind) {
      case 'line':
        return crosses(box, g.start.x, g.start.y, g.end.x, g.end.y);
      case 'polyline': {
        const points = g.closed ? [...g.points, g.points[0]] : g.points;
        return points.some((p, i) => {
          const q = points[i - 1];
          return p !== undefined && q !== undefined && crosses(box, q.x, q.y, p.x, p.y);
        });
      }
      case 'rectangle':
        return overlaps(box, {
          x0: g.origin.x,
          y0: g.origin.y,
          x1: g.origin.x + g.width,
          y1: g.origin.y + g.height,
        });
      case 'circle':
        return (
          Math.hypot(
            g.center.x - Math.min(Math.max(g.center.x, box.x0), box.x1),
            g.center.y - Math.min(Math.max(g.center.y, box.y0), box.y1),
          ) < g.radius
        );
      case 'arc':
        return Array.from({ length: 33 }, (_, i) => {
          const a = ((g.startAngle + (g.sweepAngle * i) / 32) / 1000) * (Math.PI / 180);
          return [g.center.x + g.radius * Math.cos(a), g.center.y + g.radius * Math.sin(a)];
        }).some(([x = 0, y = 0]) => x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1);
      case 'text':
        return overlaps(
          box,
          textBox(g.position.x, g.position.y, g.content, g.height, g.hAlign, g.vAlign),
        );
    }
  });
}

export function textHits(def: SymbolDefinition): string[] {
  const hits: string[] = [];
  const boxes: [string, Box][] = [];
  for (const s of def.textSlots) {
    const sample = SAMPLES[s.key];
    if (sample === undefined) continue;
    boxes.push([s.key, textBox(s.position.x, s.position.y, sample, s.height, s.hAlign, s.vAlign)]);
  }
  for (const c of def.connections)
    if (c.defaultName !== '') boxes.push([`Anschlussname ${c.defaultName}`, nameBox(c)]);
  for (const [i, [name, box]] of boxes.entries()) {
    if (onExtension(def, box)) hits.push(`${name}: Leitung`);
    // Die Messstellenbuchstaben stehen absichtlich im Kreis.
    if (name !== 'technicalData' && onDrawing(def, box)) hits.push(`${name}: Zeichnung`);
    for (const [other, b] of boxes.slice(i + 1))
      if (overlaps(box, b)) hits.push(`${name}: ${other}`);
  }
  return hits;
}

/** Symbole, die mit M11 neu sind: Übersichtsplan und die drei neuen Bibliotheken. */
const added = builtinLibraries.flatMap((l) =>
  l.symbols
    .filter((s) => l.libraryId !== 'ecad.iec60617' || s.categoryId === 'single-line')
    .map((s) => [`${l.libraryId}/${s.key}`, s] as const),
);

describe('Textlagen der neuen Symbole', () => {
  it.each(added)('%s', (_, def) => {
    expect(textHits(def)).toEqual([]);
  });
});
