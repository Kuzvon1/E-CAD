// M11 T5: Wegeventile. Jede Schaltstellung ist ein Feld; die Leitungen enden am Feld der Ruhestellung
// (zwei Stellungen: rechts, drei Stellungen: Mitte). Die linke Betätigung schaltet auf das linke Feld.
// Durchgänge je Stellung prüft test/fluid.test.ts aus der Zeichnung.

/** @param {Record<string, Function>} b Zeichenbausteine aus dem Generator */
export function valveSymbols(b) {
  const { line, poly, rect, circle } = b;
  const snap = (v) => Math.round(v / 50) * 50;

  /** Offene Pfeilspitze am Ende der Strecke (x1,y1) → (x2,y2). */
  const head = (x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const wing = (side) => [
      snap(x2 - 180 * ux - side * 90 * uy),
      snap(y2 - 180 * uy + side * 90 * ux),
    ];
    return poly([wing(1), [x2, y2], wing(-1)]);
  };

  // Anschlusslagen je Ventilart: x im Ruhefeld, `top` = obere Seite (y 400), sonst unten (y 1200).
  const PORTS = {
    22: { width: 800, left: -400, ports: { 2: [0, true], 1: [0, false] } },
    32: { width: 800, left: -200, ports: { 2: [0, true], 1: [0, false], 3: [400, false] } },
    42: {
      width: 800,
      left: -200,
      ports: { A: [0, true], B: [400, true], P: [0, false], T: [400, false] },
    },
    52: {
      width: 1200,
      left: -200,
      ports: { 4: [0, true], 2: [800, true], 5: [0, false], 1: [400, false], 3: [800, false] },
    },
  };

  /** Inhalt eines Feldes: `a>b` Pfeil, `x:A-T` bzw. Sonderformen, `|a` gesperrt. */
  function field(layout, offset, content) {
    const at = (name) => {
      const [x, top] = layout.ports[name];
      return [x + offset, top ? 400 : 1200, top];
    };
    const g = [];
    for (const item of content) {
      if (item.startsWith('.')) {
        // Verzweigungspunkt auf halber Höhe.
        g.push(circle(at(item.slice(1))[0], 800, 50, { filled: true }));
      } else if (item.startsWith('|')) {
        const [x, y, top] = at(item.slice(1));
        const end = y + (top ? 150 : -150);
        g.push(line(x, y, x, end), line(x - 100, end, x + 100, end));
      } else if (item.includes('>')) {
        const [from, to] = item.split('>').map(at);
        g.push(line(from[0], from[1], to[0], to[1]), head(from[0], from[1], to[0], to[1]));
      } else {
        // Verbindung ohne Richtung: zwei Anschlüsse derselben Seite als Bügel, sonst gerade.
        const [from, to] = item.split('-').map(at);
        if (from[2] === to[2]) {
          const y = from[1] + (from[2] ? 250 : -250);
          g.push(
            poly([
              [from[0], from[1]],
              [from[0], y],
              [to[0], y],
              [to[0], to[1]],
            ]),
          );
        } else {
          // Ohne doppelte Punkte, wenn beide Anschlüsse in derselben Spalte liegen.
          const points = [
            [from[0], from[1]],
            [from[0], 800],
            [to[0], 800],
            [to[0], to[1]],
          ].filter(([x, y], k, all) => k === 0 || x !== all[k - 1][0] || y !== all[k - 1][1]);
          g.push(poly(points));
        }
      }
    }
    return g;
  }

  // Betätigungen: `e` = Außenkante des Feldes, `s` = -1 links, +1 rechts.
  const solenoid = (e, s) => [
    rect(Math.min(e, e + 400 * s), 600, 400, 400),
    line(e + 100 * s, 1000, e + 300 * s, 600),
  ];
  const spring = (e, s) => [
    poly(
      [
        [0, 800],
        [100, 600],
        [200, 1000],
        [300, 600],
        [400, 1000],
        [500, 800],
      ].map(([x, y]) => [e + x * s, y]),
    ),
  ];
  const manual = (e, s) => [
    line(e, 800, e + 400 * s, 800),
    line(e + 400 * s, 600, e + 400 * s, 1000),
  ];
  const roller = (e, s) => [line(e, 800, e + 300 * s, 800), circle(e + 450 * s, 800, 150)];
  /** Elektrisch betätigte Vorsteuerung: Vorsteuerfeld mit Dreieck am Ventil, außen die Spule. */
  const pilotSolenoid = (e, s) => [
    rect(Math.min(e, e + 400 * s), 600, 400, 400),
    poly(
      [
        [e + 300 * s, 700],
        [e + 300 * s, 900],
        [e + 100 * s, 800],
      ],
      { closed: true },
    ),
    ...solenoid(e + 400 * s, s),
  ];
  const ACTUATORS = { solenoid, spring, manual, roller, pilotSolenoid };

  /**
   * @param {{ type: string, fields: string[][], left: string, right: string, both?: boolean }} v
   * `fields` von links nach rechts; `left`/`right` = Betätigungsarten (`air` = Steueranschluss).
   */
  function valve(v) {
    const layout = PORTS[v.type];
    const rest = v.fields.length === 3 ? 1 : v.fields.length - 1;
    const g = [];
    const c = [];
    v.fields.forEach((content, i) => {
      const offset = (i - rest) * layout.width;
      g.push(rect(layout.left + offset, 400, layout.width, 800), ...field(layout, offset, content));
    });
    for (const [name, [x, top]] of Object.entries(layout.ports)) {
      g.push(line(x, top ? 0 : 1200, x, top ? 400 : 1600));
      c.push([name, x, top ? 0 : 1600, top ? 'up' : 'down']);
    }
    const leftEdge = layout.left - rest * layout.width;
    const rightEdge = layout.left + (v.fields.length - rest) * layout.width;
    for (const [kind, edge, s, pilot, dir] of [
      [v.left, leftEdge, -1, '14', 'left'],
      [v.right, rightEdge, 1, '12', 'right'],
    ]) {
      // Feder und Magnet an derselben Seite (federzentriert): Feder am Feld, Magnet außen.
      let e = edge;
      for (const part of kind.split('+')) {
        if (part === 'air') {
          // Steueranschluss auf dem 4-mm-Raster, Steuerleitung gestrichelt, Dreieck am Ventil.
          const x = (s < 0 ? Math.floor((e - 400) / 400) : Math.ceil((e + 400) / 400)) * 400;
          g.push(
            poly(
              [
                [e + 200 * s, 650],
                [e + 200 * s, 950],
                [e, 800],
              ],
              { closed: true },
            ),
            line(e + 200 * s, 800, x, 800, true),
          );
          c.push([pilot, x, 800, dir]);
        } else {
          g.push(...ACTUATORS[part](e, s));
          e += (part === 'spring' ? 500 : part === 'pilotSolenoid' ? 800 : 400) * s;
        }
      }
    }
    return { g, c };
  }
  return valve;
}
