// M11 T2: Symbole der Bibliothek ecad.building (Gebäudeautomation). Eigene Zeichnungen von
// Gerätefunktionen; Symbole von Bussystemen werden nicht nachgezeichnet, deren Namen nicht verwendet (ADR 0067).

/** @param {Record<string, Function>} b Zeichenbausteine aus dem Generator */
export function buildingSpecs(b) {
  const { line, poly, rect, circle, arc, text, noPole } = b;
  const specs = [];

  // --- Geräte, einpolig: Kasten 12 x 12 mm, Bus oben, Last bzw. zweite Seite unten ----------------
  const box = (bottom) => [
    line(0, 0, 0, 400),
    rect(-600, 400, 1200, 1200),
    ...(bottom ? [line(0, 1600, 0, 2000)] : []),
  ];
  const single = (key, fn, de, en, kw, picture, bottom) => {
    specs.push({
      category: 'single-line',
      key,
      fn,
      de: `${de}, Übersichtsplan`,
      en: `${en}, single-line`,
      title: { de, en },
      kw: ['Gebäudeautomation', 'building automation', ...kw],
      g: () => [...box(bottom), ...picture],
      c: [['', 0, 0, 'up'], ...(bottom ? [['', 0, 2000, 'down']] : [])],
    });
  };
  const arrow = (x1, y1, x2, y2) => {
    // Pfeil mit offener Spitze am Ende (x2, y2); nur waagerecht oder senkrecht.
    const dx = Math.sign(x2 - x1) * 150;
    const dy = Math.sign(y2 - y1) * 150;
    const head =
      dy === 0
        ? [
            [x2 - dx, y2 - 100],
            [x2, y2],
            [x2 - dx, y2 + 100],
          ]
        : [
            [x2 - 100, y2 - dy],
            [x2, y2],
            [x2 + 100, y2 - dy],
          ];
    return [line(x1, y1, x2, y2), poly(head)];
  };
  const coupler = (rails) => [
    ...rails.map((y) => line(-600, y, 600, y)),
    ...arrow(-200, 900, -200, 500),
    ...arrow(200, 1100, 200, 1500),
  ];

  single(
    'supply',
    'buildingBusSupply',
    'Spannungsversorgung Gebäudebus',
    'Building bus power supply',
    ['Netzteil', 'power supply'],
    [line(-600, 1600, 600, 400), text(-250, 750, '~', 400), text(200, 1300, 'BUS', 250)],
    true,
  );
  single(
    'coupler.line',
    'buildingBusCoupler',
    'Linienkoppler',
    'Line coupler',
    ['Koppler', 'coupler'],
    coupler([1000]),
    true,
  );
  single(
    'coupler.area',
    'buildingBusCoupler',
    'Bereichskoppler',
    'Area coupler',
    ['Koppler', 'coupler', 'backbone'],
    coupler([950, 1050]),
    true,
  );
  single(
    'gateway',
    'buildingBusGateway',
    'Netzwerk-Gateway',
    'Network gateway',
    ['IP-Schnittstelle', 'Router', 'interface'],
    [text(0, 800, 'IP', 350), ...arrow(0, 1200, 400, 1200), ...arrow(0, 1200, -400, 1200)],
    true,
  );
  const keys = [
    [1, 'push.1', [[-300, 700, 600, 600]]],
    [
      2,
      'push.2',
      [
        [-400, 700, 300, 600],
        [100, 700, 300, 600],
      ],
    ],
    [
      4,
      'push.4',
      [
        [-400, 600, 300, 300],
        [100, 600, 300, 300],
        [-400, 1100, 300, 300],
        [100, 1100, 300, 300],
      ],
    ],
  ];
  for (const [n, key, fields] of keys) {
    single(
      key,
      'buildingBusSensor',
      `Tastsensor ${n}-fach`,
      `Push-button sensor, ${n}-gang`,
      ['Taster', 'Wippe', 'push button'],
      fields.map(([x, y, w, h]) => rect(x, y, w, h)),
      false,
    );
  }
  single(
    'sensor.motion',
    'buildingBusSensor',
    'Bewegungsmelder',
    'Motion detector',
    ['Präsenzmelder', 'presence detector'],
    [
      circle(0, 1350, 100, { filled: true }),
      arc(0, 1350, 250, 225, 90),
      arc(0, 1350, 450, 225, 90),
      arc(0, 1350, 600, 225, 90),
    ],
    false,
  );
  single(
    'sensor.brightness',
    'buildingBusSensor',
    'Helligkeitssensor',
    'Brightness sensor',
    ['Dämmerungssensor', 'light sensor'],
    [
      circle(0, 1000, 200),
      line(0, 550, 0, 700),
      line(0, 1300, 0, 1450),
      line(-450, 1000, -300, 1000),
      line(300, 1000, 450, 1000),
      line(-350, 650, -200, 800),
      line(200, 1200, 350, 1350),
      line(350, 650, 200, 800),
      line(-200, 1200, -350, 1350),
    ],
    false,
  );
  single(
    'sensor.temperature',
    'buildingBusSensor',
    'Temperatursensor Gebäudebus',
    'Building bus temperature sensor',
    ['Raumfühler', 'Thermostat', 'room sensor'],
    [text(0, 1000, 'ϑ', 600)],
    false,
  );
  single(
    'actuator.switch',
    'buildingBusActuator',
    'Schaltaktor',
    'Switch actuator',
    ['Relais', 'relay'],
    [line(0, 500, 0, 800), line(0, 1200, -300, 850), line(0, 1200, 0, 1500)],
    true,
  );
  single(
    'actuator.dimmer',
    'buildingBusActuator',
    'Dimmaktor',
    'Dimming actuator',
    ['Dimmer', 'Licht', 'lighting'],
    [
      poly(
        [
          [-400, 1300],
          [400, 1300],
          [400, 700],
        ],
        { closed: true },
      ),
    ],
    true,
  );
  single(
    'actuator.blind',
    'buildingBusActuator',
    'Jalousieaktor',
    'Blind actuator',
    ['Rollladen', 'Sonnenschutz', 'shutter'],
    [
      ...[600, 850, 1100, 1350].map((y) => line(-450, y, 50, y)),
      ...arrow(300, 1000, 300, 550),
      ...arrow(300, 1000, 300, 1450),
    ],
    true,
  );
  single(
    'actuator.heating',
    'buildingBusActuator',
    'Heizungsaktor',
    'Heating actuator',
    ['Stellantrieb', 'Fußbodenheizung', 'valve drive'],
    [
      line(-400, 700, 400, 700),
      line(-400, 1300, 400, 1300),
      ...[-300, -100, 100, 300].map((x) => line(x, 600, x, 1400)),
    ],
    true,
  );
  single(
    'input.binary',
    'buildingBusSensor',
    'Binäreingang',
    'Binary input',
    ['Tasterschnittstelle', 'contact interface'],
    [
      poly([
        [-400, 1200],
        [-150, 1200],
        [-150, 800],
        [150, 800],
        [150, 1200],
        [400, 1200],
      ]),
    ],
    true,
  );

  // --- Stromlaufplan, allpolig --------------------------------------------------------------------
  const multi = (key, fn, de, en, kw, g, c, extra) => {
    specs.push({
      category: 'multi-line',
      key: `ml.${key}`,
      fn,
      de,
      en,
      kw: ['Gebäudeautomation', 'building automation', ...kw],
      g: () => g,
      c,
      extra,
    });
  };
  // Busanschluss (+/-) rechts neben dem Gerätekasten; links stehen die Gerätetexte.
  const bus = (right) => ({
    g: [line(right, 800, right + 400, 800), line(right, 1200, right + 400, 1200)],
    c: [
      ['+', right + 400, 800, 'right'],
      ['-', right + 400, 1200, 'right'],
    ],
  });
  const wide = bus(1200);
  const narrow = bus(800);
  const up = (x) => line(x, 0, x, 400);
  const down = (x) => line(x, 1600, x, 2000);

  multi(
    'supply',
    'buildingBusSupply',
    'Spannungsversorgung Gebäudebus',
    'Building bus power supply',
    ['Netzteil', 'power supply'],
    [
      up(0),
      up(800),
      down(0),
      down(800),
      rect(-400, 400, 1600, 1200),
      line(-400, 1600, 1200, 400),
      text(100, 750, '~', 450),
      text(700, 1300, 'BUS', 300),
    ],
    [
      ['L', 0, 0, 'up'],
      ['N', 800, 0, 'up'],
      ['+', 0, 2000, 'down'],
      ['-', 800, 2000, 'down'],
    ],
  );
  multi(
    'actuator.switch',
    'buildingBusActuator',
    'Schaltaktor, 1 Kanal',
    'Switch actuator, 1 channel',
    ['Relais', 'relay'],
    [
      line(400, 0, 400, 400),
      ...noPole(400).map((g) => shift(g, 400)),
      line(400, 1600, 400, 2000),
      rect(-400, 400, 1200, 1200),
      ...narrow.g,
    ],
    [['1', 400, 0, 'up'], ['2', 400, 2000, 'down'], ...narrow.c],
    { potentialPaths: [['c1', 'c2']] },
  );
  multi(
    'actuator.dimmer',
    'buildingBusActuator',
    'Dimmaktor, 1 Kanal',
    'Dimming actuator, 1 channel',
    ['Dimmer', 'Licht', 'lighting'],
    [
      up(0),
      up(800),
      down(0),
      rect(-400, 400, 1600, 1200),
      poly(
        [
          [0, 1300],
          [800, 1300],
          [800, 700],
        ],
        { closed: true },
      ),
      ...wide.g,
    ],
    [['L', 0, 0, 'up'], ['N', 800, 0, 'up'], ['1', 0, 2000, 'down'], ...wide.c],
    { potentialPaths: [['c1', 'c3']] },
  );
  multi(
    'actuator.blind',
    'buildingBusActuator',
    'Jalousieaktor, 1 Kanal',
    'Blind actuator, 1 channel',
    ['Rollladen', 'Sonnenschutz', 'shutter'],
    [
      up(0),
      down(0),
      down(800),
      rect(-400, 400, 1600, 1200),
      ...arrow(400, 1000, 400, 550),
      ...arrow(400, 1000, 400, 1450),
      ...wide.g,
    ],
    [['L', 0, 0, 'up'], ['1', 0, 2000, 'down'], ['2', 800, 2000, 'down'], ...wide.c],
    {
      potentialPaths: [
        ['c1', 'c2'],
        ['c1', 'c3'],
      ],
    },
  );
  multi(
    'input.binary',
    'buildingBusSensor',
    'Binäreingang, 2 Kanäle',
    'Binary input, 2 channels',
    ['Tasterschnittstelle', 'contact interface'],
    [
      up(0),
      up(400),
      up(800),
      rect(-400, 400, 1600, 1200),
      poly([
        [0, 1200],
        [250, 1200],
        [250, 800],
        [550, 800],
        [550, 1200],
        [800, 1200],
      ]),
      ...wide.g,
    ],
    [['1', 0, 0, 'up'], ['2', 400, 0, 'up'], ['C', 800, 0, 'up'], ...wide.c],
  );
  return specs;
}

/** Schließerpol (12 mm) senkrecht in die Mitte eines 20 mm hohen Gerätekastens setzen. */
function shift(g, dy) {
  const move = (p) => ({ x: p.x, y: p.y + dy });
  return { ...g, start: move(g.start), end: move(g.end) };
}
