// M11: Lage der Gerätetexte und Anschlussnamen der neuen Symbole. Bleibt die übliche Stelle links neben dem
// Symbol frei von Leitungsverlängerungen und Zeichnung, wird sie genommen, sonst die nächstgelegene freie.
// `test/textPlacement.test.ts` prüft das Ergebnis unabhängig davon.

const DESIGNATION = '-QM1';
const DESCRIPTION = 'Spannzylinder';
/** Abstand, den ein Text mindestens zu Linien und anderen Texten hält (1/100 mm). */
const CLEARANCE = 150;

function textBox(x, y, text, height, hAlign, vAlign) {
  const width = text.length * height * 0.6;
  const x0 = hAlign === 'left' ? x : hAlign === 'right' ? x - width : x - width / 2;
  const y0 = vAlign === 'top' ? y : vAlign === 'bottom' ? y - height : y - height / 2;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}
const grow = (b, d) => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d });
const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function crosses(b, ax, ay, bx, by) {
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [ax - bx, ax - b.x0],
    [bx - ax, b.x1 - ax],
    [ay - by, ay - b.y0],
    [by - ay, b.y1 - ay],
  ]) {
    if (p === 0) {
      if (q <= 0) return false;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1;
}

const RAY = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

/** @param {[string, number, number, string][]} connections Name, x, y, Richtung */
function obstructed(graphics, connections, box) {
  const onExtension = connections.some(([, x, y, dir]) =>
    crosses(box, x, y, x + RAY[dir][0] * 20000, y + RAY[dir][1] * 20000),
  );
  if (onExtension) return true;
  return graphics.some((g) => {
    if (g.kind === 'line') return crosses(box, g.start.x, g.start.y, g.end.x, g.end.y);
    if (g.kind === 'polyline') {
      const points = g.closed ? [...g.points, g.points[0]] : g.points;
      return points.some(
        (p, i) => i > 0 && crosses(box, points[i - 1].x, points[i - 1].y, p.x, p.y),
      );
    }
    if (g.kind === 'rectangle')
      return overlaps(box, {
        x0: g.origin.x,
        y0: g.origin.y,
        x1: g.origin.x + g.width,
        y1: g.origin.y + g.height,
      });
    if (g.kind === 'circle' || g.kind === 'arc')
      return (
        Math.hypot(
          g.center.x - Math.min(Math.max(g.center.x, box.x0), box.x1),
          g.center.y - Math.min(Math.max(g.center.y, box.y0), box.y1),
        ) < g.radius
      );
    return overlaps(
      box,
      textBox(g.position.x, g.position.y, g.content, g.height, g.hAlign, g.vAlign),
    );
  });
}

/** Anschlussnamen: Standardlage wie core, sonst die erste freie Ausweichlage als `nameLabel`. */
export function placeNames(graphics, connections, below = false) {
  const taken = [];
  return connections.map(([name, x, y, dir]) => {
    if (name === '') return null;
    const vertical = dir === 'up' || dir === 'down';
    const inward = dir === 'up' ? 100 : -100;
    const vAlign = dir === 'up' ? 'top' : 'bottom';
    const standard = vertical ? [-100, inward, 'right', vAlign] : [0, -100, 'center', 'bottom'];
    const others = vertical
      ? [
          [100, inward, 'left', vAlign],
          [-100, -inward, 'right', dir === 'up' ? 'bottom' : 'top'],
          [100, -inward, 'left', dir === 'up' ? 'bottom' : 'top'],
        ]
      : [
          [0, 100, 'center', 'top'],
          [dir === 'left' ? 250 : -250, -100, 'center', 'bottom'],
          [dir === 'left' ? 250 : -250, 100, 'center', 'top'],
        ];
    // `below`: Namen an waagerechten Anschlüssen stehen unter dem Stutzen.
    const order =
      below && !vertical ? [others[0], standard, ...others.slice(1)] : [standard, ...others];
    for (const candidate of order) {
      const [dx, dy, h, v] = candidate;
      const box = textBox(x + dx, y + dy, name, 200, h, v);
      // Der Name neben dem eigenen Stutzen liegt nicht auf dessen Verlängerung.
      if (obstructed(graphics, connections, box) || taken.some((t) => overlaps(box, t))) continue;
      taken.push(box);
      return candidate === standard ? null : { offset: { x: dx, y: dy }, hAlign: h, vAlign: v };
    }
    throw new Error(`Kein Platz für den Anschlussnamen ${name}`);
  });
}

/** Lage von Kennzeichen und Beschreibung; `b` ist die Ausdehnung der Grafik. */
export function placeDeviceTexts(graphics, connections, labels, b, leftX, midY) {
  const names = connections.flatMap(([name, x, y, dir], i) => {
    if (name === '') return [];
    const label = labels[i];
    const vertical = dir === 'up' || dir === 'down';
    const inward = dir === 'up' ? 100 : -100;
    const [dx, dy, h, v] = label
      ? [label.offset.x, label.offset.y, label.hAlign, label.vAlign]
      : vertical
        ? [-100, inward, 'right', dir === 'up' ? 'top' : 'bottom']
        : [0, -100, 'center', 'bottom'];
    return [textBox(x + dx, y + dy, name, 200, h, v)];
  });
  const free = (box) =>
    !obstructed(graphics, connections, grow(box, CLEARANCE)) &&
    !names.some((n) => overlaps(grow(box, CLEARANCE), n));
  const round = (v) => Math.round(v / 50) * 50;
  const centerX = round((b.minX + b.maxX) / 2);
  const rightX = Math.ceil((b.maxX + 200) / 50) * 50;
  const candidates = [];
  const inline = connections.some(([, , , dir]) => dir === 'left' || dir === 'right');
  // cost: erst links (senkrecht verschoben), dann mittig darüber bzw. darunter, dann rechts.
  const add = (cost, hAlign, first, second) => candidates.push({ cost, hAlign, first, second });
  // Die übliche Stelle links behält Vorrang, solange sie frei ist.
  add(-10000, 'right', [leftX, midY], [leftX, midY + 400]);
  for (let dy = 0; dy <= 4000; dy += 50)
    for (const sign of dy === 0 ? [1] : [-1, 1])
      for (const gap of [400, 500, 600, 700]) {
        const y = midY + sign * dy;
        const extra = gap - 400;
        for (let shift = 0; shift <= 1200; shift += 200) {
          const cost = dy + extra + shift;
          add(cost, 'right', [leftX - shift, y], [leftX - shift, y + gap]);
          add(cost + 900, 'left', [rightX + shift, y], [rightX + shift, y + gap]);
        }
      }
  for (let d = 0; d <= 1500; d += 50) {
    // Liegt das Symbol in einer waagerechten Leitung, stehen die Texte zuerst mittig darüber oder darunter:
    // links davon käme die Leitung zwischen Kennzeichen und Beschreibung.
    const base = inline ? -2000 : 700;
    add(base + d, 'center', [centerX, round(b.minY) - 600 - d], [centerX, round(b.minY) - 250 - d]);
    add(
      base + 50 + d,
      'center',
      [centerX, round(b.maxY) + 300 + d],
      [centerX, round(b.maxY) + 650 + d],
    );
  }
  candidates.sort((a, c) => a.cost - c.cost);
  for (const { hAlign, first, second } of candidates) {
    const one = textBox(first[0], first[1], DESIGNATION, 250, hAlign, 'middle');
    const two = textBox(second[0], second[1], DESCRIPTION, 250, hAlign, 'middle');
    if (free(one) && free(two) && !overlaps(one, two)) return { hAlign, first, second };
  }
  throw new Error('Kein Platz für die Gerätetexte');
}
