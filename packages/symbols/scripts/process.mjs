// M11 T5: Symbole der Bibliothek ecad.process (Fließbild). Eigene Zeichnungen nach der verbreiteten
// Gestalt von Apparaten, Maschinen und Armaturen; Quellen und Belegstand stehen in der README.

/** @param {Record<string, Function>} b Zeichenbausteine aus dem Generator */
export function processSpecs(b) {
  const { line, poly, rect, circle, arc, text } = b;
  const specs = [];
  const add = (category, key, fn, de, en, kw, g, c, slots) => {
    specs.push({ category, key, fn, de, en, kw, g: () => g, c, slots, representation: 'process' });
  };
  const tri = (a, bb, cc, filled = false) => poly([a, bb, cc], { closed: true, filled });
  /** Stutzen ohne Anschlussbezeichnung. */
  const nozzles = (...list) => list.map(([x, y, dir]) => ['', x, y, dir]);

  // --- Behälter und Apparate -----------------------------------------------------------------------
  const B = (...a) => add('vessels', ...a);
  const dished = (w, top, bottom) =>
    poly(
      [
        [-w, top + 400],
        [-w + 200, top + 150],
        [-w / 2, top + 50],
        [0, top],
        [w / 2, top + 50],
        [w - 200, top + 150],
        [w, top + 400],
        [w, bottom - 400],
        [w - 200, bottom - 150],
        [w / 2, bottom - 50],
        [0, bottom],
        [-w / 2, bottom - 50],
        [-w + 200, bottom - 150],
        [-w, bottom - 400],
      ],
      { closed: true },
    );
  B(
    'vessel',
    'processVessel',
    'Behälter',
    'Vessel',
    ['Druckbehälter', 'Reaktor', 'vessel'],
    [
      dished(800, 400, 2800),
      line(0, 0, 0, 400),
      line(0, 2800, 0, 3200),
      line(-1200, 1600, -800, 1600),
      line(800, 1600, 1200, 1600),
    ],
    nozzles([0, 0, 'up'], [-1200, 1600, 'left'], [1200, 1600, 'right'], [0, 3200, 'down']),
  );
  B(
    'column',
    'processVessel',
    'Kolonne',
    'Column',
    ['Rektifikation', 'Destillation', 'tower'],
    [
      dished(600, 400, 4400),
      line(0, 0, 0, 400),
      line(0, 4400, 0, 4800),
      line(-1200, 2400, -600, 2400),
      line(600, 2400, 1200, 2400),
      ...[1200, 1800, 3000, 3600].map((y) => line(-600, y, 600, y, true)),
    ],
    nozzles([0, 0, 'up'], [-1200, 2400, 'left'], [1200, 2400, 'right'], [0, 4800, 'down']),
  );
  B(
    'tank',
    'processVessel',
    'Lagertank',
    'Storage tank',
    ['Tank', 'Lager'],
    [
      poly(
        [
          [-1200, 2000],
          [-1200, 400],
          [0, 0],
          [1200, 400],
          [1200, 2000],
        ],
        { closed: true },
      ),
      line(-1600, 1600, -1200, 1600),
      line(1200, 1600, 1600, 1600),
    ],
    nozzles([0, 0, 'up'], [-1600, 1600, 'left'], [1600, 1600, 'right']),
  );
  B(
    'hopper',
    'processVessel',
    'Trichter',
    'Hopper',
    ['Silo', 'Bunker', 'funnel'],
    [
      line(0, 0, 0, 400),
      poly(
        [
          [-800, 400],
          [800, 400],
          [800, 1200],
          [200, 2000],
          [-200, 2000],
          [-800, 1200],
        ],
        { closed: true },
      ),
      line(0, 2000, 0, 2400),
    ],
    nozzles([0, 0, 'up'], [0, 2400, 'down']),
  );
  B(
    'filter',
    'processVessel',
    'Filterapparat',
    'Filter',
    ['Abscheider', 'separator'],
    [
      line(0, 0, 0, 400),
      rect(-600, 400, 1200, 800),
      line(-600, 1200, 600, 400, true),
      line(0, 1200, 0, 1600),
    ],
    nozzles([0, 0, 'up'], [0, 1600, 'down']),
  );
  add(
    'exchangers',
    'heat.exchanger',
    'processHeatExchanger',
    'Wärmetauscher',
    'Heat exchanger',
    ['Wärmeübertrager', 'Kühler', 'Erhitzer', 'condenser'],
    [
      line(0, 0, 0, 200),
      circle(0, 1000, 800),
      line(0, 1800, 0, 2000),
      poly([
        [-1200, 1200],
        [-500, 1200],
        [-500, 700],
        [0, 1200],
        [500, 700],
        [500, 1200],
        [1200, 1200],
      ]),
    ],
    nozzles([0, 0, 'up'], [-1200, 1200, 'left'], [1200, 1200, 'right'], [0, 2000, 'down']),
  );

  // --- Maschinen -----------------------------------------------------------------------------------
  const M = (...a) => add('machines', ...a);
  // Gehäusekreis mit waagerechten Stutzen, Förderrichtung von links nach rechts.
  const casing = [line(0, 0, 200, 0), circle(800, 0, 600), line(1400, 0, 1600, 0)];
  const inline = nozzles([0, 0, 'left'], [1600, 0, 'right']);
  M(
    'pump.centrifugal',
    'processMachine',
    'Kreiselpumpe',
    'Centrifugal pump',
    ['Pumpe', 'pump'],
    [...casing, line(800, -600, 1400, 0), line(800, 600, 1400, 0)],
    inline,
  );
  M(
    'pump.displacement',
    'processMachine',
    'Verdrängerpumpe',
    'Positive displacement pump',
    ['Zahnradpumpe', 'Pumpe', 'pump'],
    [...casing, circle(800, -200, 200), circle(800, 200, 200)],
    inline,
  );
  M(
    'compressor',
    'processMachine',
    'Verdichter',
    'Compressor',
    ['Kompressor', 'Gebläse', 'blower'],
    [...casing, line(450, -500, 1300, -350), line(450, 500, 1300, 350)],
    inline,
  );
  M(
    'agitator',
    'processMachine',
    'Rührwerk',
    'Agitator',
    ['Rührer', 'Mischer', 'stirrer'],
    [
      line(0, 0, 0, 400),
      circle(0, 800, 400),
      text(0, 800, 'M', 400),
      line(0, 1200, 0, 2800),
      tri([0, 2800], [-600, 2600], [-600, 3000]),
      tri([0, 2800], [600, 2600], [600, 3000]),
    ],
    nozzles([0, 0, 'up']),
  );

  // --- Armaturen -----------------------------------------------------------------------------------
  const V = (...a) => add('valves', ...a);
  const stubs = [line(0, 0, 400, 0), line(1200, 0, 1600, 0)];
  const bowtie = [
    ...stubs,
    tri([400, -300], [800, 0], [400, 300]),
    tri([1200, -300], [800, 0], [1200, 300]),
  ];
  V(
    'valve.manual',
    'processValve',
    'Handventil',
    'Manual valve',
    ['Absperrventil', 'gate valve'],
    [...bowtie, line(800, 0, 800, -500), line(600, -500, 1000, -500)],
    inline,
  );
  V(
    'valve.control',
    'processValve',
    'Stellventil',
    'Control valve',
    ['Regelventil', 'Membranantrieb'],
    [
      ...bowtie,
      line(800, 0, 800, -500),
      arc(800, -500, 300, 180, 180),
      line(500, -500, 1100, -500),
      line(800, -800, 800, -1200),
    ],
    [...inline, ['', 800, -1200, 'up']],
  );
  V(
    'valve.check',
    'processValve',
    'Rückschlagklappe',
    'Swing check valve',
    ['Rückschlag', 'non-return'],
    [
      ...stubs,
      line(400, -300, 400, 300),
      line(1200, -300, 1200, 300),
      line(400, -300, 1200, 300),
      circle(400, -300, 100, { filled: true }),
    ],
    inline,
  );
  V(
    'valve.safety',
    'processValve',
    'Sicherheitsventil',
    'Safety valve',
    ['Überdruckventil', 'relief valve'],
    [
      line(0, 0, 0, -400),
      tri([-300, -400], [300, -400], [0, -800]),
      tri([400, -1100], [400, -500], [0, -800]),
      line(400, -800, 800, -800),
      poly([
        [0, -800],
        [0, -1100],
        [-200, -1200],
        [200, -1350],
        [-200, -1500],
        [200, -1650],
        [0, -1750],
      ]),
    ],
    nozzles([0, 0, 'down'], [800, -800, 'right']),
  );
  V(
    'valve.ball',
    'processValve',
    'Kugelhahn',
    'Ball valve',
    ['Hahn'],
    [...bowtie, circle(800, 0, 150, { filled: true })],
    inline,
  );
  V(
    'valve.butterfly',
    'processValve',
    'Absperrklappe',
    'Butterfly valve',
    ['Klappe'],
    [
      ...stubs,
      line(400, -300, 400, 300),
      line(1200, -300, 1200, 300),
      line(500, 300, 1100, -300),
      circle(800, 0, 100, { filled: true }),
    ],
    inline,
  );

  // --- Messstellen ---------------------------------------------------------------------------------
  // Buchstaben wie PI oder TIC kommen aus den technischen Daten des Betriebsmittels.
  const tag = (y) => ({
    key: 'technicalData',
    source: 'device.property.technicalData',
    position: { x: 0, y },
    height: 250,
    rotation: 0,
    hAlign: 'center',
    vAlign: 'middle',
    keepUpright: true,
  });
  const bubble = [line(0, -400, 0, 0), circle(0, -1000, 600)];
  const measure = nozzles([0, 0, 'down']);
  const I = (key, de, en, kw, lines, y) =>
    add(
      'instruments',
      key,
      'processInstrument',
      de,
      en,
      ['Messstelle', 'PCE', ...kw],
      [...bubble, ...lines],
      measure,
      [tag(y)],
    );
  I(
    'instrument.field',
    'Messstelle vor Ort',
    'Instrument, field mounted',
    ['Feld', 'local'],
    [],
    -1000,
  );
  I(
    'instrument.control.room',
    'Messstelle in der Warte',
    'Instrument, control room',
    ['Leitwarte'],
    [line(-600, -1000, 600, -1000)],
    -1250,
  );
  I(
    'instrument.panel',
    'Messstelle im Schaltschrank',
    'Instrument, local panel',
    ['Schalttafel', 'cabinet'],
    [line(-600, -950, 600, -950), line(-600, -1050, 600, -1050)],
    -1300,
  );
  add(
    'general',
    'arrow.flow',
    'graphic',
    'Fließrichtung',
    'Flow direction',
    ['Pfeil', 'arrow'],
    [line(0, 0, 1200, 0), tri([1000, 0], [500, -200], [500, 200], true)],
    nozzles([0, 0, 'left'], [1200, 0, 'right']),
  );
  return specs;
}
