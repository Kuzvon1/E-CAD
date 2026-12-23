// M11 T2: Symbole für den Übersichtsplan (einpolig), Kategorie `singleLine` der Bibliothek ecad.iec60617.
// Eigene Zeichnungen; die Bausteine (Linie, Pol …) kommen aus generate-library.mjs.
// Jedes Symbol trägt die Hauptfunktion seines Betriebsmittels (ADR 0067). Anschlüsse haben keine Namen:
// Eine einpolige Linie steht für mehrere Leiter.

/** @param {Record<string, Function>} b Zeichenbausteine aus dem Generator */
export function singleLineSpecs(b) {
  const { line, poly, rect, circle, arc, text } = b;
  const { noPole, trennPole, breakerPole, powerMark, fusePole, overloadPole, surgePole } = b;

  const specs = [];
  const add = (key, fn, de, en, kw, g, c, extra) => {
    specs.push({
      category: 'single-line',
      key: `sl.${key}`,
      fn,
      de: `${de}, Übersichtsplan`,
      en: `${en}, single-line`,
      title: { de, en },
      kw: [...kw, 'einpolig', 'single-line'],
      g: () => g,
      c: c.map(([x, y, dir]) => ['', x, y, dir]),
      extra,
    });
  };
  /** Ein Anschluss oben und einer unten bei x = 0. */
  const through = (h) => [
    [0, 0, 'up'],
    [0, h, 'down'],
  ];
  const top = [[0, 0, 'up']];
  const bottom = [[0, 0, 'down']];
  // Auslösemarke links neben dem Pol, wie bei den allpoligen Schutzgeräten.
  const trip = (label) => [
    line(-200, 600, -600, 600, true),
    text(-650, 600, label, 200, { h: 'right' }),
  ];
  const stubs = (h) => [line(0, 0, 0, 400), line(0, h - 400, 0, h)];
  // Kasten 12 x 12 mm mit Diagonale (Umformer), Anschlüsse bei y = 0 und 2000.
  const converter = (upper, lower) => [
    ...stubs(2000),
    rect(-600, 400, 1200, 1200),
    line(-600, 1600, 600, 400),
    text(-250, 750, upper, 350),
    text(250, 1250, lower, 350),
  ];

  add(
    'supply',
    'graphic',
    'Einspeisung',
    'Incoming supply',
    ['Netz', 'Netzeinspeisung', 'grid', 'mains'],
    [
      line(0, -400, 0, 0),
      rect(-400, -1200, 800, 800),
      line(-400, -800, 0, -1200),
      line(-400, -400, 400, -1200),
      line(0, -400, 400, -800),
    ],
    bottom,
  );
  const taps = [-1600, -800, 0, 800, 1600];
  add(
    'busbar',
    'graphic',
    'Sammelschiene',
    'Busbar',
    ['Schiene', 'Verteilschiene', 'bus bar'],
    [
      line(0, 0, 0, 400),
      { ...line(-1800, 400, 1800, 400), stroke: { width: 100, lineType: null } },
      ...taps.map((x) => line(x, 400, x, 800)),
    ],
    [[0, 0, 'up'], ...taps.map((x) => [x, 800, 'down'])],
    { bridgedConnections: [['c1', 'c2', 'c3', 'c4', 'c5', 'c6']] },
  );
  add(
    'breaker.power',
    'circuitBreaker',
    'Leistungsschalter',
    'Power circuit breaker',
    ['ACB', 'MCCB', 'Kompaktleistungsschalter', 'circuit breaker'],
    [...noPole(0), line(-150, 250, 150, 550), line(-150, 550, 150, 250)],
    through(1200),
  );
  add(
    'breaker',
    'circuitBreaker',
    'Leitungsschutzschalter',
    'Miniature circuit breaker',
    ['LS-Schalter', 'Sicherungsautomat', 'MCB'],
    [...breakerPole(0), ...trip('I>')],
    through(1200),
  );
  add(
    'motor.protector',
    'motorProtectiveSwitch',
    'Motorschutzschalter',
    'Motor protective switch',
    ['MSS', 'Motorschutz', 'MPCB'],
    [...breakerPole(0), ...trip('ϑ I>')],
    through(1200),
  );
  add(
    'rcd',
    'residualCurrentDevice',
    'Fehlerstromschutzschalter',
    'Residual current device',
    ['FI', 'RCD', 'Fehlerstrom'],
    [...breakerPole(0), ...trip('IΔ')],
    through(1200),
  );
  add(
    'rcbo',
    'residualCurrentBreakerOvercurrent',
    'FI/LS-Schalter',
    'RCBO',
    ['FI/LS', 'Fehlerstrom-Leitungsschutz'],
    [...breakerPole(0), ...trip('I> IΔ')],
    through(1200),
  );
  add(
    'fuse',
    'fuse',
    'Sicherung',
    'Fuse',
    ['Schmelzsicherung', 'fuse link'],
    fusePole(0),
    through(1200),
  );
  add(
    'switch.loadbreak',
    'loadBreakSwitch',
    'Lasttrennschalter',
    'Load break switch',
    ['Lasttrenner', 'switch disconnector'],
    [...trennPole(0), circle(0, 700, 100)],
    through(1200),
  );
  add(
    'switch.disconnector',
    'mainSwitch',
    'Trennschalter',
    'Disconnector',
    ['Hauptschalter', 'Trenner', 'isolator'],
    trennPole(0),
    through(1200),
  );
  add(
    'contactor',
    'contactorCoil',
    'Schütz',
    'Contactor',
    ['Leistungsschütz', 'contactor'],
    [...noPole(0), powerMark(0)],
    through(1200),
  );
  add(
    'overload',
    'overloadRelay',
    'Überlastrelais',
    'Overload relay',
    ['Motorschutzrelais', 'Bimetallrelais', 'thermal overload'],
    [...stubs(1200), overloadPole(0)[1], overloadPole(0)[2]],
    through(1200),
  );
  add(
    'motor',
    'motor',
    'Motor',
    'Motor',
    ['Antrieb', 'Drehstrommotor', 'drive'],
    [line(0, 0, 0, 200), circle(0, 800, 600), text(0, 650, 'M', 450), text(0, 1100, '3~', 300)],
    top,
  );
  add(
    'generator',
    'generator',
    'Generator',
    'Generator',
    ['Stromerzeuger', 'Aggregat', 'genset'],
    [line(0, -200, 0, 0), circle(0, -800, 600), text(0, -950, 'G', 450), text(0, -500, '3~', 300)],
    bottom,
  );
  add(
    'transformer',
    'transformer',
    'Transformator',
    'Transformer',
    ['Trafo', 'transformer'],
    [line(0, 0, 0, 200), circle(0, 600, 400), circle(0, 1100, 400), line(0, 1500, 0, 1600)],
    through(1600),
  );
  add(
    'converter.freq',
    'frequencyConverter',
    'Frequenzumrichter',
    'Frequency converter',
    ['Umrichter', 'VFD', 'drive'],
    converter('f1', 'f2'),
    through(2000),
  );
  add(
    'psu',
    'powerSupply',
    'Netzgerät',
    'Power supply',
    ['Netzteil', 'Stromversorgung', 'PSU', 'AC/DC'],
    converter('~', '='),
    through(2000),
  );
  add(
    'ups',
    'powerSupply',
    'Unterbrechungsfreie Stromversorgung',
    'Uninterruptible power supply',
    ['USV', 'UPS', 'Notstrom', 'backup'],
    [
      ...stubs(2000),
      rect(-600, 400, 1200, 1200),
      text(0, 650, '~', 350),
      line(-350, 950, 350, 950),
      line(-200, 1100, 200, 1100),
      text(0, 1350, '~', 350),
    ],
    through(2000),
  );
  add(
    'transformer.current',
    'currentTransformer',
    'Stromwandler',
    'Current transformer',
    ['Wandler', 'Messwandler'],
    [line(0, 0, 0, 1600), circle(0, 800, 300), line(300, 800, 800, 800)],
    [...through(1600), [800, 800, 'right']],
    { bridgedConnections: [['c1', 'c2']] },
  );
  add(
    'meter.energy',
    'counter',
    'Zähler',
    'Energy meter',
    ['Energiezähler', 'Stromzähler', 'kWh'],
    [...stubs(1600), rect(-600, 400, 1200, 800), text(0, 800, 'kWh', 350)],
    through(1600),
  );
  add(
    'meter',
    'meter',
    'Messgerät',
    'Measuring instrument',
    ['Anzeige', 'Multimeter', 'power meter'],
    [...stubs(1600), circle(0, 800, 400), text(0, 800, '*', 450)],
    through(1600),
  );
  add(
    'surge',
    'surgeProtector',
    'Überspannungsschutz',
    'Surge protector',
    ['Überspannungsableiter', 'SPD', 'surge arrester'],
    [
      ...surgePole(0),
      line(0, 1200, 0, 1400),
      line(-350, 1400, 350, 1400),
      line(-200, 1550, 200, 1550),
      line(-50, 1700, 50, 1700),
    ],
    top,
  );
  add(
    'socket',
    'socketPin',
    'Steckdose',
    'Socket outlet',
    ['Schutzkontaktsteckdose', 'receptacle'],
    [line(0, 0, 0, 400), line(-400, 400, 400, 400), arc(0, 800, 400, 180, 180)],
    top,
  );
  add(
    'distribution',
    'blackBox',
    'Verteiler',
    'Distribution board',
    ['Unterverteilung', 'Schaltschrank', 'panel board'],
    [
      line(0, 0, 0, 400),
      rect(-800, 400, 1600, 800),
      poly(
        [
          [-800, 1200],
          [800, 400],
          [800, 1200],
        ],
        { closed: true, filled: true },
      ),
      line(-400, 1200, -400, 1600),
      line(0, 1200, 0, 1600),
      line(400, 1200, 400, 1600),
    ],
    [[0, 0, 'up'], ...[-400, 0, 400].map((x) => [x, 1600, 'down'])],
  );
  add(
    'plc.station',
    'blackBox',
    'SPS-Station',
    'PLC station',
    ['Steuerung', 'Automatisierungsgerät', 'controller', 'remote I/O'],
    [
      ...stubs(1600),
      rect(-800, 400, 1600, 800),
      line(-400, 400, -400, 1200),
      line(400, 400, 400, 1200),
      text(0, 800, 'PLC', 300),
    ],
    through(1600),
  );
  add(
    'terminal.strip',
    'terminal',
    'Klemmenleiste',
    'Terminal strip',
    ['Klemmleiste', 'Reihenklemmen', 'terminal block'],
    [
      line(0, 0, 0, 200),
      rect(-600, 200, 1200, 400),
      line(-200, 200, -200, 600),
      line(200, 200, 200, 600),
      circle(-400, 400, 100),
      circle(0, 400, 100),
      circle(400, 400, 100),
      line(0, 600, 0, 800),
    ],
    through(800),
  );

  // Leiterzahl: Schrägstriche über der Linie, als Durchgang in die Linie gesetzt.
  const slashes = (n) =>
    Array.from({ length: n }, (_, i) => {
      const y = 400 - (n - 1) * 50 + i * 100;
      return line(-250, y + 100, 250, y - 100);
    });
  for (const n of [2, 3, 4, 5]) {
    add(
      `wires.${n}`,
      'graphic',
      `Leiterzahl ${n}`,
      `Conductor count ${n}`,
      ['Aderzahl', 'Leiter', 'conductors'],
      [line(0, 0, 0, 800), ...slashes(n)],
      through(800),
      { bridgedConnections: [['c1', 'c2']] },
    );
  }
  add(
    'wires.n',
    'graphic',
    'Leiterzahl n',
    'Conductor count n',
    ['Aderzahl', 'Leiter', 'conductors'],
    [line(0, 0, 0, 800), ...slashes(1), text(400, 300, 'n', 300, { h: 'left' })],
    through(800),
    { bridgedConnections: [['c1', 'c2']] },
  );
  return specs;
}
