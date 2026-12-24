// M11 T5: Symbole der Bibliothek ecad.fluid (Hydraulik und Pneumatik). Eigene Zeichnungen nach der
// verbreiteten Gestalt fluidtechnischer Schaltzeichen; Quellen und Belegstand stehen in der README.
import { valveSymbols } from './fluid-valves.mjs';

/** @param {Record<string, Function>} b Zeichenbausteine aus dem Generator */
export function fluidSpecs(b) {
  const { line, poly, rect, circle, arc, text } = b;
  const specs = [];
  const add = (category, key, fn, de, en, kw, g, c, extra) => {
    // Die Wartungseinheit liegt in einer waagerechten Leitung, die oft gleich am Anschluss nach oben abknickt.
    const namesBelow = key === 'service.unit';
    specs.push({
      category,
      key,
      fn,
      de,
      en,
      kw,
      g: () => g,
      c,
      extra,
      namesBelow,
      representation: 'fluid',
    });
  };
  const tri = (a, bb, cc, filled = false) => poly([a, bb, cc], { closed: true, filled });
  /** Pfeil mit gefüllter Spitze nach rechts oben (verstellbar). */
  const adjust = (x1, y1, x2, y2) => [
    line(x1, y1, x2, y2),
    tri([x2, y2], [x2 - 200, y2 + 50], [x2 - 50, y2 + 200], true),
  ];
  const zigzag = (pts) => poly(pts);
  const through = (top, bottom, h = 1600) => [
    [top, 0, 0, 'up'],
    [bottom, 0, h, 'down'],
  ];

  // --- Quellen und Anschlüsse ---------------------------------------------------------------------
  const S = (...a) => add('sources', ...a);
  for (const [key, de, en, filled] of [
    ['supply.pneumatic', 'Druckluftquelle', 'Compressed air supply', false],
    ['supply.hydraulic', 'Druckquelle Hydraulik', 'Hydraulic pressure supply', true],
  ]) {
    S(
      key,
      'fluidPort',
      de,
      en,
      ['Druckquelle', 'pressure source'],
      [line(0, 0, 0, 400), tri([0, 400], [-200, 700], [200, 700], filled)],
      [['', 0, 0, 'up']],
    );
  }
  S(
    'exhaust',
    'fluidPort',
    'Entlüftung',
    'Exhaust',
    ['Abluft', 'vent'],
    [line(0, 0, 0, 200), tri([-200, 200], [200, 200], [0, 500])],
    [['', 0, 0, 'up']],
  );
  S(
    'tank',
    'fluidPort',
    'Tankanschluss',
    'Reservoir connection',
    ['Tank', 'Behälter', 'reservoir'],
    [
      line(0, 0, 0, 600),
      poly([
        [-400, 300],
        [-400, 700],
        [400, 700],
        [400, 300],
      ]),
    ],
    [['', 0, 0, 'up']],
  );

  // --- Pumpen, Verdichter, Motoren -----------------------------------------------------------------
  const M = (...a) => add('machines', ...a);
  const machine = (parts) => [
    line(0, 0, 0, 400),
    circle(0, 1000, 600),
    line(0, 1600, 0, 2000),
    ...parts,
  ];
  // Dreieck zeigt nach außen (Energie ins Fluid) oder nach innen (Energie aus dem Fluid).
  const outward = (filled) => tri([0, 400], [-200, 700], [200, 700], filled);
  const inward = (filled) => tri([0, 700], [-200, 400], [200, 400], filled);
  M(
    'pump.fixed',
    'fluidPump',
    'Hydropumpe, konstant',
    'Hydraulic pump, fixed',
    ['Pumpe'],
    machine([outward(true)]),
    through('P', 'S', 2000),
  );
  M(
    'pump.variable',
    'fluidPump',
    'Hydropumpe, verstellbar',
    'Hydraulic pump, variable',
    ['Verstellpumpe'],
    machine([outward(true), ...adjust(-700, 1700, 700, 300)]),
    through('P', 'S', 2000),
  );
  M(
    'compressor',
    'fluidCompressor',
    'Verdichter',
    'Compressor',
    ['Kompressor'],
    machine([outward(false)]),
    through('2', '1', 2000),
  );
  M(
    'motor.hydraulic',
    'fluidMotor',
    'Hydromotor',
    'Hydraulic motor',
    ['Motor'],
    machine([inward(true)]),
    through('A', 'B', 2000),
  );
  M(
    'motor.pneumatic',
    'fluidMotor',
    'Druckluftmotor',
    'Air motor',
    ['Motor'],
    machine([inward(false)]),
    through('1', '3', 2000),
  );

  // --- Zylinder und Schwenkantrieb -----------------------------------------------------------------
  const C = (...a) => add('cylinders', ...a);
  // Rohr y -1200..-400, Anschlüsse unten bei x = 0 (Kolbenseite) und 1600 (Stangenseite).
  const barrel = [
    rect(-400, -1200, 2400, 800),
    line(600, -1200, 600, -400),
    line(600, -800, 2400, -800),
  ];
  const cap = [line(0, -400, 0, 0)];
  const rodPort = [line(1600, -400, 1600, 0)];
  const two = [
    ['1', 0, 0, 'down'],
    ['2', 1600, 0, 'down'],
  ];
  C(
    'cylinder.single',
    'fluidCylinder',
    'Zylinder, einfachwirkend mit Federrückstellung',
    'Single-acting cylinder, spring return',
    ['Zylinder', 'cylinder'],
    [
      ...barrel,
      ...cap,
      zigzag([
        [600, -600],
        [800, -1100],
        [1000, -500],
        [1200, -1100],
        [1400, -500],
        [1600, -1100],
        [1800, -500],
        [2000, -600],
      ]),
    ],
    [['1', 0, 0, 'down']],
  );
  C(
    'cylinder.double',
    'fluidCylinder',
    'Zylinder, doppeltwirkend',
    'Double-acting cylinder',
    ['Zylinder', 'cylinder'],
    [...barrel, ...cap, ...rodPort],
    two,
  );
  C(
    'cylinder.double.cushioned',
    'fluidCylinder',
    'Zylinder, doppeltwirkend mit einstellbarer Dämpfung',
    'Double-acting cylinder, adjustable cushioning',
    ['Zylinder', 'Endlagendämpfung', 'cushion'],
    [
      ...barrel,
      ...cap,
      ...rodPort,
      rect(400, -1000, 200, 400),
      rect(600, -1000, 200, 400),
      ...adjust(200, -450, 1000, -1150),
    ],
    two,
  );
  C(
    'actuator.rotary',
    'fluidCylinder',
    'Schwenkantrieb, doppeltwirkend',
    'Semi-rotary actuator, double-acting',
    ['Drehantrieb', 'rotary actuator'],
    [
      arc(800, -400, 1000, 180, 180),
      line(-200, -400, 1800, -400),
      line(0, -400, 0, 0),
      line(1600, -400, 1600, 0),
      arc(800, -600, 500, 210, 120),
      poly([
        [500, -900],
        [350, -850],
        [350, -1050],
      ]),
      poly([
        [1100, -900],
        [1250, -850],
        [1250, -1050],
      ]),
    ],
    two,
  );

  // --- Wegeventile ---------------------------------------------------------------------------------
  const valve = valveSymbols(b);
  const V = (key, de, en, kw, definition) => {
    const { g, c } = valve(definition);
    add(
      'directional',
      key,
      'fluidDirectionalValve',
      de,
      en,
      ['Wegeventil', 'directional valve', ...kw],
      g,
      c,
    );
  };
  // 2/2 und 3/2: links betätigt, rechts Ruhestellung.
  const off22 = ['|1', '|2'];
  const on22 = ['1>2'];
  const nc32 = [
    ['1>2', '|3'],
    ['2>3', '|1'],
  ];
  const no32 = [
    ['2>3', '|1'],
    ['1>2', '|3'],
  ];
  V(
    'valve.22.nc.manual',
    '2/2-Wegeventil, Sperr-Ruhestellung, handbetätigt',
    '2/2 valve, normally closed, manual',
    ['2/2'],
    { type: '22', fields: [on22, off22], left: 'manual', right: 'spring' },
  );
  V(
    'valve.22.nc.solenoid',
    '2/2-Wegeventil, Sperr-Ruhestellung, Magnet',
    '2/2 valve, normally closed, solenoid',
    ['2/2', 'Magnetventil'],
    { type: '22', fields: [on22, off22], left: 'solenoid', right: 'spring' },
  );
  V(
    'valve.22.no.solenoid',
    '2/2-Wegeventil, Durchfluss-Ruhestellung, Magnet',
    '2/2 valve, normally open, solenoid',
    ['2/2', 'Magnetventil'],
    { type: '22', fields: [off22, on22], left: 'solenoid', right: 'spring' },
  );
  V(
    'valve.32.nc.manual',
    '3/2-Wegeventil, Sperr-Ruhestellung, handbetätigt',
    '3/2 valve, normally closed, manual',
    ['3/2'],
    { type: '32', fields: nc32, left: 'manual', right: 'spring' },
  );
  V(
    'valve.32.nc.roller',
    '3/2-Wegeventil, Sperr-Ruhestellung, Rolle',
    '3/2 valve, normally closed, roller',
    ['3/2', 'Grenztaster', 'limit valve'],
    { type: '32', fields: nc32, left: 'roller', right: 'spring' },
  );
  V(
    'valve.32.nc.solenoid',
    '3/2-Wegeventil, Sperr-Ruhestellung, Magnet',
    '3/2 valve, normally closed, solenoid',
    ['3/2', 'Magnetventil'],
    { type: '32', fields: nc32, left: 'solenoid', right: 'spring' },
  );
  V(
    'valve.32.no.solenoid',
    '3/2-Wegeventil, Durchfluss-Ruhestellung, Magnet',
    '3/2 valve, normally open, solenoid',
    ['3/2', 'Magnetventil'],
    { type: '32', fields: no32, left: 'solenoid', right: 'spring' },
  );
  V(
    'valve.32.nc.pilot',
    '3/2-Wegeventil, Sperr-Ruhestellung, Magnet mit Vorsteuerung',
    '3/2 valve, normally closed, piloted solenoid',
    ['3/2', 'Magnetventil', 'vorgesteuert'],
    { type: '32', fields: nc32, left: 'pilotSolenoid', right: 'spring' },
  );

  const parallel = ['P>A', 'B>T'];
  const crossed = ['P>B', 'A>T'];
  V('valve.42.solenoid', '4/2-Wegeventil, Magnet', '4/2 valve, solenoid', ['4/2', 'Magnetventil'], {
    type: '42',
    fields: [parallel, crossed],
    left: 'solenoid',
    right: 'spring',
  });
  V('valve.42.manual', '4/2-Wegeventil, handbetätigt', '4/2 valve, manual', ['4/2'], {
    type: '42',
    fields: [parallel, crossed],
    left: 'manual',
    right: 'spring',
  });
  for (const [kind, de, en, mid] of [
    ['closed', 'Sperrmittelstellung', 'closed centre', ['|P', '|T', '|A', '|B']],
    ['bypass', 'Umlaufmittelstellung', 'tandem centre', ['P-T', '|A', '|B']],
    ['float', 'Schwimmmittelstellung', 'float centre', ['A-T', 'B-T', '.B', '|P']],
  ]) {
    V(
      `valve.43.${kind}`,
      `4/3-Wegeventil, ${de}, Magnet`,
      `4/3 valve, ${en}, solenoid`,
      ['4/3', 'Magnetventil', de],
      {
        type: '42',
        fields: [parallel, mid, crossed],
        left: 'spring+solenoid',
        right: 'spring+solenoid',
      },
    );
  }

  const five14 = ['1>4', '2>3', '|5'];
  const five12 = ['1>2', '4>5', '|3'];
  const two52 = [five14, five12];
  V('valve.52.manual', '5/2-Wegeventil, handbetätigt', '5/2 valve, manual', ['5/2'], {
    type: '52',
    fields: two52,
    left: 'manual',
    right: 'spring',
  });
  V('valve.52.solenoid', '5/2-Wegeventil, Magnet', '5/2 valve, solenoid', ['5/2', 'Magnetventil'], {
    type: '52',
    fields: two52,
    left: 'solenoid',
    right: 'spring',
  });
  V(
    'valve.52.pilot',
    '5/2-Wegeventil, Magnet mit Vorsteuerung',
    '5/2 valve, piloted solenoid',
    ['5/2', 'Magnetventil', 'vorgesteuert'],
    { type: '52', fields: two52, left: 'pilotSolenoid', right: 'spring' },
  );
  V(
    'valve.52.double',
    '5/2-Wegeventil, beidseitig Magnet',
    '5/2 valve, double solenoid',
    ['5/2', 'Impulsventil', 'Magnetventil'],
    { type: '52', fields: two52, left: 'solenoid', right: 'solenoid' },
  );
  V(
    'valve.52.air',
    '5/2-Wegeventil, beidseitig druckbetätigt',
    '5/2 valve, double air pilot',
    ['5/2', 'Impulsventil', 'pneumatisch betätigt'],
    { type: '52', fields: two52, left: 'air', right: 'air' },
  );
  for (const [kind, de, en, mid] of [
    ['closed', 'Sperrmittelstellung', 'closed centre', ['|1', '|2', '|3', '|4', '|5']],
    ['exhaust', 'entlüftete Mittelstellung', 'exhaust centre', ['4>5', '2>3', '|1']],
    ['pressure', 'belüftete Mittelstellung', 'pressure centre', ['1>4', '1>2', '|3', '|5']],
  ]) {
    V(
      `valve.53.${kind}`,
      `5/3-Wegeventil, ${de}, Magnet`,
      `5/3 valve, ${en}, solenoid`,
      ['5/3', 'Magnetventil'],
      {
        type: '52',
        fields: [five14, mid, five12],
        left: 'spring+solenoid',
        right: 'spring+solenoid',
      },
    );
  }

  // --- Druckventile --------------------------------------------------------------------------------
  const P = (...a) => add('pressure', ...a);
  const box = [line(0, 0, 0, 400), rect(-400, 400, 800, 800), line(0, 1200, 0, 1600)];
  // Feder rechts, einstellbar.
  const setSpring = [
    zigzag([
      [400, 800],
      [500, 600],
      [600, 1000],
      [700, 600],
      [800, 1000],
      [900, 800],
    ]),
    ...adjust(450, 1100, 900, 450),
  ];
  const flowArrow = (x) => [
    line(x, 500, x, 1100),
    tri([x, 1100], [x - 100, 900], [x + 100, 900], true),
  ];
  const pilotFrom = (y) =>
    poly(
      [
        [0, y],
        [-600, y],
        [-600, 800],
        [-400, 800],
      ],
      { dashed: true },
    );
  P(
    'pressure.relief',
    'fluidPressureValve',
    'Druckbegrenzungsventil',
    'Pressure relief valve',
    ['DBV', 'Sicherheitsventil'],
    [...box, ...flowArrow(200), pilotFrom(200), ...setSpring],
    through('P', 'T'),
  );
  P(
    'pressure.reducing',
    'fluidPressureValve',
    'Druckminderventil',
    'Pressure reducing valve',
    ['Druckregler', 'regulator'],
    [...box, ...flowArrow(0), pilotFrom(1400), ...setSpring],
    through('P', 'A'),
  );
  P(
    'pressure.sequence',
    'fluidPressureValve',
    'Folgeventil',
    'Sequence valve',
    ['Zuschaltventil'],
    [
      ...box,
      ...flowArrow(200),
      pilotFrom(200),
      ...setSpring,
      poly(
        [
          [900, 800],
          [1200, 800],
          [1200, 1600],
        ],
        { dashed: true },
      ),
    ],
    [...through('P', 'A'), ['L', 1200, 1600, 'down']],
  );

  // --- Strom-, Sperr- und Absperrventile -----------------------------------------------------------
  const F = (...a) => add('flow', ...a);
  const throttle = (x) => [arc(x - 400, 800, 300, 320, 80), arc(x + 400, 800, 300, 140, 80)];
  F(
    'flow.throttle',
    'fluidFlowValve',
    'Drosselventil, einstellbar',
    'Throttle valve, adjustable',
    ['Drossel', 'throttle'],
    [line(0, 0, 0, 1600), ...throttle(0), ...adjust(-500, 1200, 500, 400)],
    through('2', '1'),
  );
  // Rückschlagventil: freier Durchfluss von unten (1) nach oben (2), die Kugel hebt vom Sitz ab.
  const ball = (x, y) => [
    circle(x, y, 150),
    poly([
      [x - 250, y],
      [x, y + 250],
      [x + 250, y],
    ]),
  ];
  F(
    'flow.throttle.check',
    'fluidFlowValve',
    'Drosselrückschlagventil',
    'One-way flow control valve',
    ['Drossel', 'Rückschlag'],
    [
      line(0, 0, 0, 1600),
      ...throttle(0),
      ...adjust(-350, 1100, 350, 500),
      poly([
        [0, 200],
        [800, 200],
        [800, 600],
      ]),
      ...ball(800, 750),
      poly([
        [800, 1000],
        [800, 1400],
        [0, 1400],
      ]),
      rect(-500, 400, 1700, 800, { dashed: true }),
    ],
    through('2', '1'),
  );
  F(
    'check',
    'fluidCheckValve',
    'Rückschlagventil',
    'Check valve',
    ['Sperrventil', 'non-return valve'],
    [line(0, 0, 0, 600), ...ball(0, 750), line(0, 1000, 0, 1600)],
    through('2', '1'),
  );
  F(
    'check.spring',
    'fluidCheckValve',
    'Rückschlagventil, federbelastet',
    'Check valve, spring loaded',
    ['Sperrventil'],
    [
      line(0, 0, 0, 200),
      zigzag([
        [0, 200],
        [-150, 250],
        [150, 350],
        [-150, 450],
        [150, 550],
        [0, 600],
      ]),
      ...ball(0, 750),
      line(0, 1000, 0, 1600),
    ],
    through('2', '1'),
  );
  F(
    'check.pilot',
    'fluidCheckValve',
    'Rückschlagventil, entsperrbar',
    'Pilot-operated check valve',
    ['entsperrbar', 'Sperrventil'],
    [
      line(0, 0, 0, 600),
      ...ball(0, 750),
      line(0, 1000, 0, 1600),
      rect(-500, 400, 900, 800),
      line(-800, 800, -150, 800, true),
    ],
    [...through('2', '1'), ['X', -800, 800, 'left']],
  );
  const logicBox = rect(-600, 400, 1200, 800);
  const sides = [
    ['1', -800, 800, 'left'],
    ['3', 800, 800, 'right'],
    ['2', 0, 0, 'up'],
  ];
  F(
    'logic.shuttle',
    'fluidCheckValve',
    'Wechselventil (ODER)',
    'Shuttle valve (OR)',
    ['ODER', 'OR'],
    [
      logicBox,
      line(0, 0, 0, 650),
      circle(0, 800, 150),
      line(-800, 800, -250, 800),
      line(250, 800, 800, 800),
      poly([
        [-50, 600],
        [-250, 800],
        [-50, 1000],
      ]),
      poly([
        [50, 600],
        [250, 800],
        [50, 1000],
      ]),
    ],
    sides,
  );
  F(
    'logic.dual',
    'fluidCheckValve',
    'Zweidruckventil (UND)',
    'Dual pressure valve (AND)',
    ['UND', 'AND'],
    [
      logicBox,
      line(0, 0, 0, 800),
      line(-250, 800, 250, 800),
      line(-250, 600, -250, 1000),
      line(250, 600, 250, 1000),
      line(-800, 800, -450, 800),
      line(450, 800, 800, 800),
      poly([
        [-350, 550],
        [-450, 550],
        [-450, 1050],
        [-350, 1050],
      ]),
      poly([
        [350, 550],
        [450, 550],
        [450, 1050],
        [350, 1050],
      ]),
    ],
    sides,
  );
  F(
    'logic.quick.exhaust',
    'fluidDirectionalValve',
    'Schnellentlüftungsventil',
    'Quick exhaust valve',
    ['Entlüftung', 'quick exhaust'],
    [
      logicBox,
      line(0, 0, 0, 650),
      circle(0, 800, 150),
      line(-800, 800, -250, 800),
      poly([
        [-50, 600],
        [-250, 800],
        [-50, 1000],
      ]),
      poly([
        [-200, 900],
        [0, 1100],
        [200, 900],
      ]),
      line(0, 1100, 0, 1600),
    ],
    [
      ['1', -800, 800, 'left'],
      ['2', 0, 0, 'up'],
      ['3', 0, 1600, 'down'],
    ],
  );
  F(
    'shutoff',
    'fluidShutoffValve',
    'Absperrventil',
    'Shut-off valve',
    ['Absperrhahn', 'isolation valve'],
    [
      line(0, 0, 0, 500),
      tri([-250, 500], [250, 500], [0, 800]),
      tri([0, 800], [-250, 1100], [250, 1100]),
      line(0, 1100, 0, 1600),
      line(0, 800, 500, 800),
      line(500, 650, 500, 950),
    ],
    through('2', '1'),
  );

  // --- Speicher und Aufbereitung -------------------------------------------------------------------
  const A = (...a) => add('conditioning', ...a);
  const diamond = (x, y, r = 500) =>
    poly(
      [
        [x, y - r],
        [x + r, y],
        [x, y + r],
        [x - r, y],
      ],
      { closed: true },
    );
  const conditioner = (parts) => [
    line(0, 0, 0, 300),
    diamond(0, 800),
    line(0, 1300, 0, 1600),
    ...parts,
  ];
  A(
    'filter',
    'fluidConditioner',
    'Filter',
    'Filter',
    ['Sieb', 'strainer'],
    conditioner([line(-500, 800, 500, 800, true)]),
    through('2', '1'),
  );
  A(
    'separator',
    'fluidConditioner',
    'Wasserabscheider',
    'Water separator',
    ['Kondensat', 'condensate'],
    conditioner([
      line(-200, 1100, 200, 1100),
      poly([
        [500, 800],
        [700, 800],
        [700, 1200],
      ]),
    ]),
    through('2', '1'),
  );
  A(
    'lubricator',
    'fluidConditioner',
    'Öler',
    'Lubricator',
    ['Nebelöler'],
    conditioner([line(0, 300, 0, 800)]),
    through('2', '1'),
  );
  const outArrow = (s) => [
    line(0, 800, 800 * s, 800),
    tri([800 * s, 800], [600 * s, 700], [600 * s, 900], true),
  ];
  A(
    'cooler',
    'fluidConditioner',
    'Kühler',
    'Cooler',
    ['Wärmetauscher', 'heat exchanger'],
    conditioner([...outArrow(1), ...outArrow(-1)]),
    through('2', '1'),
  );
  A(
    'service.unit',
    'fluidConditioner',
    'Wartungseinheit',
    'Air preparation unit',
    ['Filterregler', 'FRL', 'service unit'],
    [
      line(0, 0, 200, 0),
      diamond(600, 0, 400),
      line(600, -400, 600, 400, true),
      line(1000, 0, 1200, 0),
      rect(1200, -300, 600, 600),
      line(1300, 0, 1700, 0),
      tri([1700, 0], [1550, -100], [1550, 100], true),
      zigzag([
        [1500, -300],
        [1400, -400],
        [1600, -500],
        [1400, -600],
        [1500, -700],
      ]),
      ...adjust(1350, -200, 1750, -550),
      poly(
        [
          [1900, 0],
          [1900, 500],
          [1100, 500],
          [1100, 0],
          [1200, 0],
        ],
        { dashed: true },
      ),
      line(1800, 0, 2600, 0),
      line(2200, 0, 2200, -300),
      circle(2200, -600, 300),
      line(2050, -450, 2350, -750),
      diamond(3000, 0, 400),
      line(3000, -400, 3000, 0),
      line(3400, 0, 3600, 0),
      rect(150, -900, 3300, 1500, { dashed: true }),
    ],
    [
      ['1', 0, 0, 'left'],
      ['2', 3600, 0, 'right'],
    ],
  );
  A(
    'silencer',
    'fluidConditioner',
    'Schalldämpfer',
    'Silencer',
    ['Dämpfer', 'muffler'],
    [
      line(0, 0, 0, 300),
      rect(-300, 300, 600, 600),
      line(-300, 500, 300, 500, true),
      line(-300, 700, 300, 700, true),
    ],
    [['1', 0, 0, 'up']],
  );
  add(
    'conditioning',
    'accumulator',
    'fluidAccumulator',
    'Druckspeicher',
    'Accumulator',
    ['Speicher', 'Blasenspeicher'],
    [
      line(0, -300, 0, 0),
      arc(0, -600, 300, 0, 180),
      line(-300, -1300, -300, -600),
      line(300, -1300, 300, -600),
      arc(0, -1300, 300, 180, 180),
      line(-300, -950, 300, -950),
      tri([-150, -1400], [150, -1400], [0, -1150]),
    ],
    [['1', 0, 0, 'down']],
  );

  // --- Messen --------------------------------------------------------------------------------------
  const G = (...a) => add('instruments', ...a);
  G(
    'gauge.pressure',
    'fluidGauge',
    'Manometer',
    'Pressure gauge',
    ['Druckanzeige'],
    [line(0, -400, 0, 0), circle(0, -800, 400), ...adjust(-200, -600, 200, -1000)],
    [['1', 0, 0, 'down']],
  );
  G(
    'gauge.flow',
    'fluidGauge',
    'Durchflussmesser',
    'Flow meter',
    ['Volumenstrom', 'flow'],
    [line(0, 0, 0, 400), circle(0, 800, 400), line(0, 1200, 0, 1600), text(0, 800, 'q', 450)],
    through('2', '1'),
  );
  G(
    'switch.pressure',
    'pressureSwitch',
    'Druckschalter, fluidisch',
    'Pressure switch, fluid side',
    ['Pressostat', 'Druckwächter'],
    [
      line(0, -400, 0, 0),
      rect(-400, -1200, 800, 800),
      text(0, -800, 'p', 450),
      ...setSpring.map((g) => shiftUp(g)),
    ],
    [['1', 0, 0, 'down']],
  );
  return specs;
}

/** Feder samt Verstellpfeil vom Ventilfeld (Mitte y 800) an ein Feld mit Mitte y -800 verschieben. */
function shiftUp(g) {
  const move = (p) => ({ x: p.x, y: p.y - 1600 });
  return g.kind === 'line'
    ? { ...g, start: move(g.start), end: move(g.end) }
    : { ...g, points: g.points.map(move) };
}
