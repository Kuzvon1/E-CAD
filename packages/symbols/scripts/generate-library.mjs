// Erzeugt die JSON-Dateien der mitgelieferten Symbolbibliothek (Kategorien general, contacts, switches,
// pushbuttons, coils, protection) und die `index.ts` je Kategorie.
// Aufruf: `node packages/symbols/scripts/generate-library.mjs` (die Ausgabe wird hier schon mit
// Prettier formatiert).
// Alle Symbole sind eigene Zeichnungen nach der allgemeinen Gestalt der IEC-60617-Schaltzeichen.
// Koordinaten in 1/100 mm, y nach unten, Ursprung = oberer Anschluss, Anschlussraster 4 mm (400).
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'library');

// ---------------------------------------------------------------------------
// Zeichenbausteine
// ---------------------------------------------------------------------------
const P = (x, y) => ({ x, y });
const st = (dashed) => ({ width: null, lineType: dashed ? 'dashed' : null });
const line = (x1, y1, x2, y2, dashed = false) => ({
  kind: 'line',
  start: P(x1, y1),
  end: P(x2, y2),
  stroke: st(dashed),
});
const poly = (pts, o = {}) => ({
  kind: 'polyline',
  points: pts.map(([x, y]) => P(x, y)),
  closed: !!o.closed,
  filled: !!o.closed && !!o.filled,
  stroke: st(o.dashed),
});
const rect = (x, y, w, h, o = {}) => ({
  kind: 'rectangle',
  origin: P(x, y),
  width: w,
  height: h,
  filled: !!o.filled,
  stroke: st(o.dashed),
});
const circle = (x, y, r, o = {}) => ({
  kind: 'circle',
  center: P(x, y),
  radius: r,
  filled: !!o.filled,
  stroke: st(o.dashed),
});
const arc = (x, y, r, startDeg, sweepDeg) => ({
  kind: 'arc',
  center: P(x, y),
  radius: r,
  startAngle: startDeg * 1000,
  sweepAngle: sweepDeg * 1000,
  stroke: st(false),
});
const text = (x, y, content, height, o = {}) => ({
  kind: 'text',
  position: P(x, y),
  content,
  height,
  rotation: 0,
  hAlign: o.h ?? 'center',
  vAlign: o.v ?? 'middle',
  keepUpright: true,
});

// Kontaktpole (Pol bei x = ox, Höhe 1200): oberer Anschluss y=0, unterer y=1200.
const noPole = (ox) => [
  line(ox, 0, ox, 400),
  line(ox, 800, ox, 1200),
  line(ox, 400, ox - 400, 800),
];
const ncPole = (ox) => [...noPole(ox), line(ox - 400, 800, ox, 800)];
// Wechsler: gemeinsamer Anschluss oben, Öffner unten links, Schließer unten rechts.
const coPole = (ox) => [
  line(ox, 0, ox, 400),
  line(ox, 400, ox - 400, 800),
  line(ox - 400, 800, ox - 400, 1200),
  line(ox + 400, 800, ox + 400, 1200),
];
// Mittelpunkt des Schaltmessers.
const mid = (ox) => [ox - 200, 600];
const onDelayMark = (ox) => arc(...mid(ox), 200, 90, 180);
const offDelayMark = (ox) => arc(...mid(ox), 200, 270, 180);
const powerMark = (ox) => arc(ox, 400, 150, 270, 180);

// Betätigung links vom Schaltmesser: gestrichelte Wirkverbindung ab x0, Ende bei e = x0 - 500.
function actuator(x0, type, latch = false) {
  const e = x0 - 500;
  const g = [line(x0, 600, e, 600, true)];
  switch (type) {
    case 'hand':
      g.push(line(e, 350, e, 600));
      break;
    case 'push':
      g.push(line(e, 350, e, 850));
      break;
    case 'mushroom':
      g.push(line(e, 350, e, 850), arc(e, 600, 250, 90, 180));
      break;
    case 'key':
      g.push(line(e, 350, e, 850), circle(e - 150, 600, 150));
      break;
    case 'rotary':
      g.push(line(e, 350, e, 850), circle(e - 100, 600, 100, { filled: true }));
      break;
    case 'foot':
      g.push(
        poly([
          [e, 350],
          [e, 850],
          [e - 300, 850],
        ]),
      );
      break;
    case 'position':
      g.push(
        poly([
          [e + 200, 400],
          [e, 600],
          [e + 200, 800],
        ]),
      );
      break;
    default:
      throw new Error(`Unbekannte Betätigung ${type}`);
  }
  if (latch) {
    g.push(
      poly(
        [
          [x0 - 350, 600],
          [x0 - 150, 600],
          [x0 - 250, 800],
        ],
        { closed: true },
      ),
    );
  }
  return g;
}

// Pole nebeneinander (Abstand 800), Namen 1,2 | 3,4 | ...
function multiPoles(n, poleFn, height = 1200) {
  const g = [];
  const c = [];
  for (let i = 0; i < n; i++) {
    g.push(...poleFn(i * 800));
    c.push([String(1 + 2 * i), i * 800, 0, 'up'], [String(2 + 2 * i), i * 800, height, 'down']);
  }
  return { g, c };
}
const coupling = (n, y = 600, x0 = -200) => line(x0, y, (n - 1) * 800 - 200, y, true);
const pair = (a, b) => [
  [a, 0, 0, 'up'],
  [b, 0, 1200, 'down'],
];
const co3 = (a, b, c) => [
  [a, 0, 0, 'up'],
  [b, -400, 1200, 'down'],
  [c, 400, 1200, 'down'],
];

// Spule (Rechteck 8 x 8 mm)
const coilBody = () => [rect(-400, 200, 800, 800), line(0, 0, 0, 200), line(0, 1000, 0, 1200)];
const coilConns = (a = 'A1', b = 'A2') => pair(a, b);

// Sicherungspol
const fusePole = (ox) => [rect(ox - 200, 200, 400, 800), line(ox, 0, ox, 1200)];
// Sicherungstrenner-Pol: Sicherung oben, darunter Trennmesser (Höhe 1600)
const fuseDiscPole = (ox) => [
  line(ox, 0, ox, 800),
  rect(ox - 200, 200, 400, 600),
  line(ox, 800, ox - 400, 1200),
  line(ox, 1200, ox, 1600),
];
// Leistungsschalter-Pol: Schließer mit Kreuz am Drehpunkt
const breakerPole = (ox) => [
  ...noPole(ox),
  line(ox - 100, 300, ox + 100, 500),
  line(ox - 100, 500, ox + 100, 300),
];
const overloadPole = (ox) => [
  line(ox, 0, ox, 1200),
  rect(ox - 200, 200, 400, 800),
  text(ox, 600, 'ϑ', 300),
];
const surgePole = (ox) => [
  line(ox, 0, ox, 200),
  rect(ox - 200, 200, 400, 800),
  line(ox, 1000, ox, 1200),
  poly([
    [ox + 100, 350],
    [ox - 100, 600],
    [ox + 100, 600],
    [ox - 100, 850],
  ]),
];

// Auslösemarke links neben den Polen (gestrichelt + Text)
function tripMarks(n, label) {
  return [
    line(-200, 600, -600, 600, true),
    text(-650, 600, label, 200, { h: 'right' }),
    coupling(n),
  ];
}

// ---------------------------------------------------------------------------
// Symbolliste
// ---------------------------------------------------------------------------
const specs = [];
function def(category, key, fn, de, en, kw, g, c) {
  specs.push({ category, key, fn, de, en, kw, g, c });
}
const cat = (category) => (key, fn, de, en, kw, g, c) => def(category, key, fn, de, en, kw, g, c);

// --- general ---------------------------------------------------------------
const G = cat('general');
const earthLines = () => [
  line(0, 0, 0, 400),
  line(-400, 400, 400, 400),
  line(-250, 550, 250, 550),
  line(-100, 700, 100, 700),
];
const one = [['', 0, 0, 'up']];
G('earth.ground', 'earth', 'Erde', 'Earth (ground)', ['Erdung', 'ground'], earthLines, one);
G(
  'earth.protective',
  'protectiveEarth',
  'Schutzleiter (Schutzerde)',
  'Protective earth',
  ['PE', 'Schutzerde', 'protective conductor'],
  () => [...earthLines(), circle(0, 550, 500)],
  [['PE', 0, 0, 'up']],
);
G(
  'earth.functional',
  'functionalEarth',
  'Funktionserde',
  'Functional earth',
  ['FE', 'rauscharme Erde', 'clean earth'],
  () => [...earthLines(), circle(0, 200, 100)],
  [['FE', 0, 0, 'up']],
);
G(
  'earth.chassis',
  'chassis',
  'Masse (Gehäuse)',
  'Frame (chassis)',
  ['Gehäuse', 'Rahmen', 'chassis', 'frame'],
  () => [
    line(0, 0, 0, 400),
    line(-400, 400, 400, 400),
    line(-300, 400, -500, 600),
    line(0, 400, -200, 600),
    line(300, 400, 100, 600),
  ],
  one,
);
G(
  'shield.cable',
  'shield',
  'Schirm',
  'Shield',
  ['Kabelschirm', 'screen'],
  () => [line(0, 0, 0, 400), circle(0, 800, 400, { dashed: true })],
  one,
);
G(
  'junction.dot',
  'graphic',
  'Verbindungspunkt',
  'Junction point',
  ['Knoten', 'Punkt', 'dot', 'node'],
  () => [circle(0, 0, 100, { filled: true })],
  one,
);
G(
  'junction.branch',
  'graphic',
  'Abzweigpunkt (Grafik)',
  'Branch dot (graphic)',
  ['Abzweig', 'branch', 'dot'],
  () => [circle(0, 0, 100, { filled: true }), circle(0, 0, 200)],
  [],
);
G(
  'blackbox.2pin',
  'blackBox',
  'Black Box, 2 Anschlüsse',
  'Black box, 2 terminals',
  ['Kasten', 'Rechteck', 'box', 'rectangle'],
  () => [line(0, 0, 0, 400), rect(-800, 400, 1600, 800), line(0, 1200, 0, 1600)],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 1600, 'down'],
  ],
);
G(
  'blackbox.4pin',
  'blackBox',
  'Black Box, 4 Anschlüsse',
  'Black box, 4 terminals',
  ['Kasten', 'Rechteck', 'box', 'rectangle'],
  () => [
    line(0, 0, 0, 400),
    line(800, 0, 800, 400),
    rect(-400, 400, 1600, 800),
    line(0, 1200, 0, 1600),
    line(800, 1200, 800, 1600),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 800, 0, 'up'],
    ['3', 0, 1600, 'down'],
    ['4', 800, 1600, 'down'],
  ],
);

// --- contacts --------------------------------------------------------------
const K = cat('contacts');
K(
  'contact.no',
  'contactNO',
  'Schließer',
  'NO contact',
  ['Arbeitskontakt', 'make contact', 'normally open'],
  () => noPole(0),
  pair('13', '14'),
);
K(
  'contact.nc',
  'contactNC',
  'Öffner',
  'NC contact',
  ['Ruhekontakt', 'break contact', 'normally closed'],
  () => ncPole(0),
  pair('21', '22'),
);
K(
  'contact.co',
  'contactCO',
  'Wechsler',
  'CO contact',
  ['Umschalter', 'changeover'],
  () => coPole(0),
  co3('11', '12', '14'),
);
K(
  'contact.no.early',
  'contactNOEarly',
  'Schließer voreilend',
  'NO contact, early closing',
  ['voreilend', 'early'],
  () => [...noPole(0), circle(-400, 800, 50, { filled: true })],
  pair('13', '14'),
);
K(
  'contact.nc.late',
  'contactNCLate',
  'Öffner nacheilend',
  'NC contact, late opening',
  ['nacheilend', 'late'],
  () => [...ncPole(0), circle(-400, 800, 50)],
  pair('21', '22'),
);
K(
  'contact.no.ondelay',
  'contactNOOnDelay',
  'Schließer anzugverzögert',
  'NO contact, on-delay',
  ['Zeitrelais', 'timer', 'anzugverzögert'],
  () => [...noPole(0), onDelayMark(0)],
  pair('57', '58'),
);
K(
  'contact.nc.ondelay',
  'contactNCOnDelay',
  'Öffner anzugverzögert',
  'NC contact, on-delay',
  ['Zeitrelais', 'timer', 'anzugverzögert'],
  () => [...ncPole(0), onDelayMark(0)],
  pair('55', '56'),
);
K(
  'contact.no.offdelay',
  'contactNOOffDelay',
  'Schließer abfallverzögert',
  'NO contact, off-delay',
  ['Zeitrelais', 'timer', 'abfallverzögert'],
  () => [...noPole(0), offDelayMark(0)],
  pair('67', '68'),
);
K(
  'contact.nc.offdelay',
  'contactNCOffDelay',
  'Öffner abfallverzögert',
  'NC contact, off-delay',
  ['Zeitrelais', 'timer', 'abfallverzögert'],
  () => [...ncPole(0), offDelayMark(0)],
  pair('65', '66'),
);
K(
  'contact.co.ondelay',
  'contactCO',
  'Wechsler anzugverzögert',
  'CO contact, on-delay',
  ['Zeitrelais', 'timer', 'anzugverzögert'],
  () => [...coPole(0), onDelayMark(0)],
  co3('15', '16', '18'),
);
K(
  'contact.co.offdelay',
  'contactCO',
  'Wechsler abfallverzögert',
  'CO contact, off-delay',
  ['Zeitrelais', 'timer', 'abfallverzögert'],
  () => [...coPole(0), offDelayMark(0)],
  co3('25', '26', '28'),
);
K(
  'contact.power.no',
  'powerContactNO',
  'Leistungsschließer, 1-polig',
  'Power NO contact, 1-pole',
  ['Hauptkontakt', 'Schütz', 'main contact'],
  () => [...noPole(0), powerMark(0)],
  pair('1', '2'),
);
K(
  'contact.power.nc',
  'contactNC',
  'Leistungsöffner, 1-polig',
  'Power NC contact, 1-pole',
  ['Hauptkontakt', 'Schütz', 'main contact'],
  () => [...ncPole(0), powerMark(0)],
  pair('1', '2'),
);
K(
  'contact.thermal.nc',
  'thermalContactNC',
  'Thermo-Öffner',
  'Thermal NC contact',
  ['Bimetall', 'Thermokontakt', 'Übertemperatur', 'thermostat'],
  () => [...ncPole(0), text(300, 600, 'ϑ', 250, { h: 'left' })],
  pair('95', '96'),
);

// --- switches --------------------------------------------------------------
const SW = cat('switches');
SW(
  'switch.general',
  'selectorSwitch',
  'Schalter allgemein, Schließer',
  'Switch, general, NO',
  ['Handschalter', 'manual switch'],
  () => [...noPole(0), ...actuator(-200, 'hand')],
  pair('13', '14'),
);
SW(
  'switch.general.nc',
  'selectorSwitch',
  'Schalter allgemein, Öffner',
  'Switch, general, NC',
  ['Handschalter', 'manual switch'],
  () => [...ncPole(0), ...actuator(-200, 'hand')],
  pair('21', '22'),
);
SW(
  'switch.rotary',
  'rotarySwitch',
  'Drehschalter',
  'Rotary switch',
  ['Drehbetätigung', 'rotary'],
  () => [...noPole(0), ...actuator(-200, 'rotary', true)],
  pair('13', '14'),
);
SW(
  'switch.selector.2pos',
  'selectorSwitch',
  'Wahlschalter, 2 Stellungen',
  'Selector switch, 2 positions',
  ['Umschalter', 'Wahlschalter', 'selector'],
  () => [...coPole(0), ...actuator(-200, 'hand', true)],
  co3('11', '12', '14'),
);
SW(
  'switch.selector.3pos',
  'selectorSwitch',
  'Wahlschalter, 3 Stellungen',
  'Selector switch, 3 positions',
  ['Wahlschalter', '0-1-2', 'selector'],
  () => [
    line(0, 0, 0, 400),
    line(0, 400, -400, 800),
    line(-400, 800, -400, 1200),
    line(0, 800, 0, 1200),
    line(400, 800, 400, 1200),
    ...actuator(-200, 'hand', true),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', -400, 1200, 'down'],
    ['3', 0, 1200, 'down'],
    ['4', 400, 1200, 'down'],
  ],
);
SW(
  'switch.key',
  'keySwitch',
  'Schlüsselschalter',
  'Key switch',
  ['Schlüsseltaster', 'key'],
  () => [...noPole(0), ...actuator(-200, 'key', true)],
  pair('13', '14'),
);
SW(
  'switch.position.no',
  'positionSwitchNO',
  'Positionsschalter, Schließer',
  'Position switch, NO',
  ['Endschalter', 'limit switch'],
  () => [...noPole(0), ...actuator(-200, 'position')],
  pair('13', '14'),
);
SW(
  'switch.position.nc',
  'positionSwitchNC',
  'Positionsschalter, Öffner',
  'Position switch, NC',
  ['Endschalter', 'limit switch'],
  () => [...ncPole(0), ...actuator(-200, 'position')],
  pair('21', '22'),
);
SW(
  'switch.foot',
  'footSwitch',
  'Fußschalter',
  'Foot switch',
  ['Pedal', 'pedal'],
  () => [...noPole(0), ...actuator(-200, 'foot')],
  pair('13', '14'),
);
SW(
  'switch.main.1p',
  'mainSwitch',
  'Hauptschalter, 1-polig',
  'Main switch, 1-pole',
  ['Netzschalter', 'isolator'],
  () => [...noPole(0), ...actuator(-200, 'hand', true)],
  pair('1', '2'),
);
{
  const m = multiPoles(3, noPole);
  SW(
    'switch.main.3p',
    'mainSwitch',
    'Hauptschalter, 3-polig',
    'Main switch, 3-pole',
    ['Netzschalter', 'Hauptschalter', 'isolator'],
    () => [...m.g, coupling(3), ...actuator(-200, 'hand', true)],
    m.c,
  );
  const ld = multiPoles(3, (ox) => [...noPole(ox), line(ox - 550, 800, ox - 250, 800)]);
  SW(
    'switch.loadbreak.3p',
    'loadBreakSwitch',
    'Lasttrennschalter, 3-polig',
    'Load break switch, 3-pole',
    ['Lasttrenner', 'Trennschalter', 'disconnector'],
    () => [...ld.g, coupling(3), ...actuator(-200, 'hand', true)],
    ld.c,
  );
}

// --- pushbuttons -----------------------------------------------------------
const PB = cat('pushbuttons');
PB(
  'push.no',
  'pushbuttonNO',
  'Drucktaster, Schließer',
  'Pushbutton, NO',
  ['Taster', 'Ein', 'start', 'pushbutton'],
  () => [...noPole(0), ...actuator(-200, 'push')],
  pair('13', '14'),
);
PB(
  'push.nc',
  'pushbuttonNC',
  'Drucktaster, Öffner',
  'Pushbutton, NC',
  ['Taster', 'Aus', 'stop', 'pushbutton'],
  () => [...ncPole(0), ...actuator(-200, 'push')],
  pair('21', '22'),
);
PB(
  'push.co',
  'pushbuttonCO',
  'Drucktaster, Wechsler',
  'Pushbutton, CO',
  ['Taster', 'Umschalter', 'pushbutton'],
  () => [...coPole(0), ...actuator(-200, 'push')],
  co3('11', '12', '14'),
);
PB(
  'push.mushroom.no',
  'pushbuttonNO',
  'Pilztaster, Schließer',
  'Mushroom pushbutton, NO',
  ['Pilzkopftaster', 'mushroom'],
  () => [...noPole(0), ...actuator(-200, 'mushroom')],
  pair('13', '14'),
);
PB(
  'push.mushroom.nc',
  'pushbuttonNC',
  'Pilztaster, Öffner',
  'Mushroom pushbutton, NC',
  ['Pilzkopftaster', 'mushroom'],
  () => [...ncPole(0), ...actuator(-200, 'mushroom')],
  pair('21', '22'),
);
PB(
  'push.estop',
  'emergencyStop',
  'Not-Halt, rastend',
  'Emergency stop, latching',
  ['Notaus', 'Not-Aus', 'emergency off', 'e-stop'],
  () => [...ncPole(0), ...actuator(-200, 'mushroom', true)],
  pair('11', '12'),
);
{
  const lamp = () => [
    line(1600, 0, 1600, 300),
    circle(1600, 600, 300),
    line(1400, 400, 1800, 800),
    line(1400, 800, 1800, 400),
    line(1600, 900, 1600, 1200),
  ];
  const lampC = [
    ['X1', 1600, 0, 'up'],
    ['X2', 1600, 1200, 'down'],
  ];
  PB(
    'push.lit.no',
    'pushbuttonNO',
    'Leuchtdrucktaster, Schließer',
    'Illuminated pushbutton, NO',
    ['Leuchttaster', 'Meldeleuchte', 'illuminated'],
    () => [...noPole(0), ...actuator(-200, 'push'), ...lamp()],
    [...pair('13', '14'), ...lampC],
  );
  PB(
    'push.lit.nc',
    'pushbuttonNC',
    'Leuchtdrucktaster, Öffner',
    'Illuminated pushbutton, NC',
    ['Leuchttaster', 'Meldeleuchte', 'illuminated'],
    () => [...ncPole(0), ...actuator(-200, 'push'), ...lamp()],
    [...pair('21', '22'), ...lampC],
  );
}
PB(
  'push.double',
  'pushbuttonCO',
  'Doppeldrucktaster (Aus/Ein)',
  'Double pushbutton (off/on)',
  ['Doppeltaster', 'Ein-Aus', 'double'],
  () => [...ncPole(0), ...noPole(800), line(600, 600, -700, 600, true), line(-700, 350, -700, 850)],
  [
    ['21', 0, 0, 'up'],
    ['22', 0, 1200, 'down'],
    ['13', 800, 0, 'up'],
    ['14', 800, 1200, 'down'],
  ],
);

// --- coils -----------------------------------------------------------------
const CO = cat('coils');
CO(
  'coil.general',
  'coil',
  'Spule allgemein',
  'Coil, general',
  ['Antrieb', 'actuator'],
  coilBody,
  coilConns(),
);
CO(
  'coil.contactor',
  'contactorCoil',
  'Schützspule',
  'Contactor coil',
  ['Schütz', 'contactor', 'Antrieb'],
  coilBody,
  coilConns(),
);
CO(
  'coil.relay',
  'relayCoil',
  'Relaisspule',
  'Relay coil',
  ['Relais', 'relay', 'Koppelrelais'],
  coilBody,
  coilConns(),
);
CO(
  'coil.timer.ondelay',
  'timeRelayOnDelayCoil',
  'Zeitrelais anzugverzögert',
  'Timer relay, on-delay',
  ['Zeitrelais', 'timer', 'Anzugverzögerung'],
  () => [...coilBody(), arc(0, 600, 200, 180, 180), line(-200, 600, 200, 600)],
  coilConns(),
);
CO(
  'coil.timer.offdelay',
  'timeRelayOffDelayCoil',
  'Zeitrelais abfallverzögert',
  'Timer relay, off-delay',
  ['Zeitrelais', 'timer', 'Abfallverzögerung'],
  () => [...coilBody(), arc(0, 600, 200, 0, 180), line(-200, 600, 200, 600)],
  coilConns(),
);
CO(
  'coil.latching',
  'latchingRelayCoil',
  'Stromstoßrelais',
  'Latching relay',
  ['Impulsrelais', 'Stromstoßschalter', 'impulse relay'],
  () => [
    ...coilBody(),
    poly([
      [-250, 800],
      [-250, 400],
      [0, 400],
      [0, 800],
      [250, 800],
    ]),
  ],
  coilConns(),
);
CO(
  'coil.solenoid',
  'solenoidValveCoil',
  'Magnetventil',
  'Solenoid valve',
  ['Ventil', 'Magnetspule', 'valve'],
  () => [...coilBody(), text(0, 600, 'Y', 350)],
  coilConns(),
);
CO(
  'coil.solenoid.brake',
  'solenoidValveCoil',
  'Bremsmagnet',
  'Brake solenoid',
  ['Bremse', 'Lüftmagnet', 'brake'],
  () => [...coilBody(), text(0, 600, 'B', 350)],
  coilConns(),
);
CO(
  'coil.thermal',
  'thermalTrip',
  'Thermischer Auslöser',
  'Thermal release',
  ['Bimetall', 'Auslöser', 'bimetal'],
  () => [...coilBody(), text(0, 600, 'ϑ', 350)],
  coilConns('1', '2'),
);
for (const n of [2, 3, 4]) {
  const m = multiPoles(n, (ox) => [...noPole(ox), powerMark(ox)]);
  CO(
    `contactor.main.${n}p`,
    'powerContactNO',
    `Schütz Hauptkontakte, ${n}-polig`,
    `Contactor main contacts, ${n}-pole`,
    ['Hauptkontakt', 'Leistungskontakt', 'main contacts', 'contactor'],
    () => [...m.g, coupling(n)],
    m.c,
  );
}

// --- protection ------------------------------------------------------------
const PR = cat('protection');
for (const n of [1, 3]) {
  const m = multiPoles(n, fusePole);
  PR(
    `fuse.${n}p`,
    'fuse',
    `Sicherung, ${n}-polig`,
    `Fuse, ${n}-pole`,
    ['Schmelzsicherung', 'Sicherung', 'fuse link'],
    () => m.g,
    m.c,
  );
}
for (const n of [1, 3]) {
  const m = multiPoles(n, fuseDiscPole, 1600);
  PR(
    `fuse.disconnector.${n}p`,
    'fuseDisconnector',
    `Sicherungstrenner, ${n}-polig`,
    `Fuse disconnector, ${n}-pole`,
    ['Sicherungslasttrenner', 'Sicherungstrennschalter', 'fuse switch'],
    () => (n > 1 ? [...m.g, coupling(n, 1000)] : m.g),
    m.c,
  );
}
for (const n of [1, 2, 3, 4]) {
  const m = multiPoles(n, breakerPole);
  PR(
    `breaker.${n}p`,
    'circuitBreaker',
    `Leitungsschutzschalter, ${n}-polig`,
    `Miniature circuit breaker, ${n}-pole`,
    ['LS-Schalter', 'Sicherungsautomat', 'MCB', 'circuit breaker'],
    () => [...m.g, ...tripMarks(n, 'I>')],
    m.c,
  );
}
for (const n of [2, 4]) {
  const m = multiPoles(n, breakerPole);
  PR(
    `rcd.${n}p`,
    'residualCurrentDevice',
    `Fehlerstromschutzschalter, ${n}-polig`,
    `Residual current device, ${n}-pole`,
    ['FI', 'RCD', 'Fehlerstrom'],
    () => [...m.g, ...tripMarks(n, 'IΔ')],
    m.c,
  );
  PR(
    `rcbo.${n}p`,
    'residualCurrentBreakerOvercurrent',
    `FI/LS-Schalter, ${n}-polig`,
    `RCBO, ${n}-pole`,
    ['FI/LS', 'RCBO', 'Fehlerstrom-Leitungsschutz'],
    () => [...m.g, ...tripMarks(n, 'I>IΔ')],
    m.c,
  );
}
{
  const m = multiPoles(3, breakerPole);
  PR(
    'motor.protector.3p',
    'motorProtectiveSwitch',
    'Motorschutzschalter, 3-polig',
    'Motor protective switch, 3-pole',
    ['MSS', 'Motorschutz', 'MPCB'],
    () => [...m.g, ...tripMarks(3, 'ϑ I>')],
    m.c,
  );
  const o = multiPoles(3, overloadPole);
  PR(
    'overload.3p',
    'overloadRelay',
    'Überlastrelais, 3-polig',
    'Overload relay, 3-pole',
    ['Motorschutzrelais', 'Bimetallrelais', 'thermal overload'],
    () => o.g,
    o.c,
  );
}
for (const n of [1, 3]) {
  const m = multiPoles(n, surgePole);
  PR(
    `surge.${n}p`,
    'surgeProtector',
    `Überspannungsschutz, ${n}-polig`,
    `Surge protector, ${n}-pole`,
    ['Überspannungsableiter', 'Blitzschutz', 'SPD', 'surge arrester'],
    () => m.g,
    m.c,
  );
}

// ---------------------------------------------------------------------------
// Zusammenbau
// ---------------------------------------------------------------------------
function bounds(g, c) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x, y) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  for (const e of g) {
    if (e.kind === 'line') {
      add(e.start.x, e.start.y);
      add(e.end.x, e.end.y);
    } else if (e.kind === 'polyline') {
      e.points.forEach((p) => add(p.x, p.y));
    } else if (e.kind === 'rectangle') {
      add(e.origin.x, e.origin.y);
      add(e.origin.x + e.width, e.origin.y + e.height);
    } else if (e.kind === 'circle' || e.kind === 'arc') {
      add(e.center.x - e.radius, e.center.y - e.radius);
      add(e.center.x + e.radius, e.center.y + e.radius);
    } else {
      const w = e.content.length * e.height * 0.6;
      const x0 =
        e.hAlign === 'left'
          ? e.position.x
          : e.hAlign === 'right'
            ? e.position.x - w
            : e.position.x - w / 2;
      add(x0, e.position.y - e.height / 2);
      add(x0 + w, e.position.y + e.height / 2);
    }
  }
  for (const [, x, y] of c) add(x, y);
  return { minX, minY, maxX, maxY };
}

const noDeviceKinds = new Set([
  'earth',
  'protectiveEarth',
  'functionalEarth',
  'chassis',
  'shield',
  'graphic',
]);

function build(spec) {
  const g = spec.g();
  const c = spec.c;
  const b = bounds(g, c);
  const leftX = Math.floor((b.minX - 200) / 50) * 50;
  const midY = Math.round((b.minY + b.maxY) / 2 / 50) * 50;
  const slot = (key, source, y) => ({
    key,
    source,
    position: P(leftX, y),
    height: 250,
    rotation: 0,
    hAlign: 'right',
    vAlign: 'middle',
    keepUpright: true,
  });
  const textSlots = noDeviceKinds.has(spec.fn)
    ? []
    : [
        slot('designation', 'device.designation', midY),
        slot('description', 'device.description', midY + 400),
      ];
  return {
    key: spec.key,
    revision: 1,
    name: { de: spec.de, en: spec.en },
    description: {
      de: `${spec.de}, allpolige Darstellung.`,
      en: `${spec.en}, multi-line representation.`,
    },
    categoryId: spec.category,
    functionKind: spec.fn,
    representation: 'multiLine',
    graphics: g,
    connections: c.map(([name, x, y, dir], i) => ({
      id: `c${i + 1}`,
      defaultName: name,
      position: P(x, y),
      direction: dir,
      nameLabel: null,
    })),
    textSlots,
    keywords: spec.kw,
  };
}

const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortKeys(v[k])]),
        )
      : v;

async function fmt(src, parser) {
  return prettier.format(src, {
    parser,
    printWidth: 100,
    singleQuote: true,
    trailingComma: 'all',
    semi: true,
    arrowParens: 'always',
    endOfLine: 'lf',
  });
}

const categories = [...new Set(specs.map((s) => s.category))];
for (const category of categories) {
  const dir = join(root, category);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.symbol.json')) rmSync(join(dir, f));
  const items = specs
    .filter((s) => s.category === category)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const seen = new Set();
  for (const s of items) {
    if (seen.has(s.key)) throw new Error(`Doppelter Schlüssel ${s.key}`);
    seen.add(s.key);
    const json = JSON.stringify(sortKeys(build(s)), null, 2);
    writeFileSync(join(dir, `${s.key}.symbol.json`), await fmt(json, 'json'));
  }
  const imports = items.map((s, i) => `import s${i} from './${s.key}.symbol.json';`).join('\n');
  const idx = `import type { SymbolDefinition } from '@ecad/core';
${imports}

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [${items.map((_, i) => `s${i}`).join(', ')}] as unknown as readonly SymbolDefinition[];
`;
  writeFileSync(join(dir, 'index.ts'), await fmt(idx, 'typescript'));
}
process.stdout.write(`Symbole: ${specs.length}\n`);
for (const category of categories) {
  process.stdout.write(`${category} ${specs.filter((s) => s.category === category).length}\n`);
}
