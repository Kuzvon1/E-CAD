// Erzeugt die JSON-Dateien der mitgelieferten Symbolbibliothek (Kategorien general, contacts, switches,
// pushbuttons, coils, protection, motors, transformers, terminals, signaling, sensors, plc,
// passive, single-line) und die `index.ts` je Kategorie.
// Aufruf: `node packages/symbols/scripts/generate-library.mjs` (die Ausgabe wird hier schon mit
// Prettier formatiert).
// Alle Symbole sind eigene Zeichnungen nach der allgemeinen Gestalt der IEC-60617-Schaltzeichen.
// Koordinaten in 1/100 mm, y nach unten, Ursprung = oberer Anschluss, Anschlussraster 4 mm (400).
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import { buildingSpecs } from './building.mjs';
import { fluidSpecs } from './fluid.mjs';
import { processSpecs } from './process.mjs';
import { singleLineSpecs } from './single-line.mjs';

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
// Das feststehende Schaltstück ist das obere Leitungsende (ox, 400), der Drehpunkt des beweglichen
// Schaltstücks das untere (ox, 800). Zusatzzeichen sitzen am feststehenden Schaltstück.
// Wechsler (`coPole`): Der gemeinsame Anschluss liegt oben, dort sitzt deshalb auch der Drehpunkt.
const noPole = (ox) => [
  line(ox, 0, ox, 400),
  line(ox, 800, ox, 1200),
  line(ox, 800, ox - 400, 400),
];
// Öffner: Das Messer liegt rechts vom Drehpunkt nach oben („/“). Das feststehende Schaltstück endet in einem
// Querstrich nach rechts, den das Messer berührt und überragt. Die Betätigung wirkt von links nach rechts.
const ncPole = (ox) => [
  line(ox, 0, ox, 400),
  line(ox, 800, ox, 1200),
  line(ox, 800, ox + 250, 300),
  line(ox, 400, ox + 300, 400),
];
// Verlängert die Wirkverbindung eines Öffners über die Polachse hinaus bis an das Messer (x = 100 bei y = 600).
const ncLink = () => line(100, 600, -50, 600, true);
// Zeitmarken am Öffner: auf der Wirkverbindung links vom Messer, Wölbung wie beim Schließer (verzögert wird die
// Bewegung zum Mittelpunkt des Bogens hin).
const ncDelayMark = (startDeg) => [
  line(100, 600, -150, 600, true),
  arc(-150, 600, 200, startDeg, 180),
];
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
// Schütz: Halbkreis (nach links) am feststehenden Schaltstück, auf der Zuleitung. 2 mm groß, damit er den
// Anschlussnamen links daneben nicht berührt.
const powerMark = (ox) => arc(ox, 300, 100, 90, 180);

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
      g.push(line(e, 350, e, 850), circle(e - 200, 600, 200), line(e - 200, 600, e - 200, 400));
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

// Pol mit Trennmarke (Querstrich am Schaltmesser), für Hauptschalter und Lasttrenner (A7).
const trennPole = (ox) => [...noPole(ox), line(ox - 150, 400, ox + 150, 400)];
// Lasttrenner: Trennstrich und Kreis am feststehenden Schaltstück.
const loadPole = (ox) => [...trennPole(ox), circle(ox, 500, 100)];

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
  rect(ox - 200, 100, 400, 600),
  line(ox, 1200, ox - 400, 800),
  line(ox, 1200, ox, 1600),
];
// Leistungsschalter-Pol: Schließer mit Auslösekreuz (2 mm) am feststehenden Schaltstück.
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
    ...(n > 1 ? [coupling(n)] : []),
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
  () => [circle(0, 0, 50, { filled: true })],
  one,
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
  () => [...noPole(0), circle(-400, 400, 100, { filled: true })],
  pair('13', '14'),
);
K(
  'contact.nc.late',
  'contactNCLate',
  'Öffner nacheilend',
  'NC contact, late opening',
  ['nacheilend', 'late'],
  () => [...ncPole(0), circle(250, 300, 100)],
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
  () => [...ncPole(0), ...ncDelayMark(90)],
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
  () => [...ncPole(0), ...ncDelayMark(270)],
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
  // Schütz-Öffner: Halbkreis am feststehenden Schaltstück nach rechts (Gegenstück zum Schließer).
  () => [...ncPole(0), arc(0, 300, 100, 270, 180)],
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
  () => [...trennPole(0), ...actuator(-200, 'hand', true)],
  pair('1', '2'),
);
{
  const m = multiPoles(3, trennPole);
  SW(
    'switch.main.3p',
    'mainSwitch',
    'Hauptschalter, 3-polig',
    'Main switch, 3-pole',
    ['Netzschalter', 'Hauptschalter', 'isolator'],
    () => [...m.g, coupling(3), ...actuator(-200, 'hand', true)],
    m.c,
  );
  const ld = multiPoles(3, loadPole);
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
for (const nc of [false, true]) {
  PB(
    `push.key.${nc ? 'nc' : 'no'}`,
    nc ? 'pushbuttonNC' : 'pushbuttonNO',
    `Schlüsseltaster, ${nc ? 'Öffner' : 'Schließer'}`,
    `Key pushbutton, ${nc ? 'NC' : 'NO'}`,
    ['Schlüsselschalter', 'Schlüsseltaster', 'key', 'key pushbutton'],
    () => [...(nc ? ncPole(0) : noPole(0)), ...actuator(-200, 'key')],
    pair(nc ? '21' : '13', nc ? '22' : '14'),
  );
}
// Leuchtdrucktaster (A4): kein zusammengesetztes Symbol, sondern ein Betriebsmittel mit zwei Symbolen,
// z. B. push.no/push.nc plus lamp.* als zweite (sekundäre) Darstellung desselben Betriebsmittels.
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
    () => [...m.g, ...tripMarks(n, 'I> IΔ')],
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

// --- motors ----------------------------------------------------------------
// Maschinenkreis: Mittelpunkt (800, 1400), Radius 1000; Anschlüsse oben bei x = 0, 800, 1600.
// Bei dx = +-800 liegt der Kreisrand exakt bei dy = 600 (3-4-5-Dreieck), deshalb enden die Stummel dort.
const MO = cat('motors');
const pair16 = (a, b) => [
  [a, 0, 0, 'up'],
  [b, 0, 1600, 'down'],
];
const machineCircle = () => circle(800, 1400, 1000);
const topStub = (x) => line(x, 0, x, x === 800 ? 400 : 800);
const bottomStub = (x) => line(x, 2000, x, 2400);
const motorLabel = (letter, sub) => [
  text(800, 1200, letter, 500),
  ...(sub === null ? [] : [text(800, 1700, sub, 350)]),
];
const dcMark = () => [line(500, 1700, 1100, 1700), line(500, 1850, 1100, 1850, true)];
const machine3 =
  (letter, sub, extra = []) =>
  () => [
    machineCircle(),
    topStub(0),
    topStub(800),
    topStub(1600),
    ...motorLabel(letter, sub),
    ...extra,
  ];
const machine1 =
  (letter, sub, extra = []) =>
  () => [machineCircle(), topStub(0), topStub(1600), ...motorLabel(letter, sub), ...extra];
const uvw = (a = 'U1', b = 'V1', c = 'W1') => [
  [a, 0, 0, 'up'],
  [b, 800, 0, 'up'],
  [c, 1600, 0, 'up'],
];
const peConn = [['PE', 800, 2400, 'down']];
const sideConns = (a, b) => [
  [a, 0, 0, 'up'],
  [b, 1600, 0, 'up'],
];
MO(
  'motor.3ph',
  'motor',
  'Motor, 3-phasig',
  'Motor, 3-phase',
  ['Drehstrommotor', 'Asynchronmotor', 'Drehstrom', 'motor', 'induction motor'],
  machine3('M', '3~'),
  uvw(),
);
MO(
  'motor.3ph.pe',
  'motor',
  'Motor, 3-phasig mit Schutzleiter',
  'Motor, 3-phase with protective earth',
  ['Drehstrommotor', 'PE', 'motor'],
  machine3('M', '3~'),
  [...uvw(), ...peConn],
);
MO(
  'motor.1ph',
  'motor',
  'Motor, 1-phasig',
  'Motor, single-phase',
  ['Wechselstrommotor', 'Einphasenmotor', 'motor', 'single-phase'],
  machine1('M', '1~'),
  sideConns('U1', 'U2'),
);
MO(
  'motor.1ph.pe',
  'motor',
  'Motor, 1-phasig mit Schutzleiter',
  'Motor, single-phase with protective earth',
  ['Wechselstrommotor', 'PE', 'motor'],
  machine1('M', '1~'),
  [...sideConns('U1', 'U2'), ...peConn],
);
MO(
  'motor.dc',
  'motor',
  'Gleichstrommotor',
  'DC motor',
  ['DC-Motor', 'Motor', 'direct current'],
  machine1('M', null, dcMark()),
  sideConns('A1', 'A2'),
);
MO(
  'motor.3ph.6',
  'motor',
  'Motor, 3-phasig, 6 Anschlüsse (Stern-Dreieck)',
  'Motor, 3-phase, 6 terminals (star-delta)',
  ['Stern-Dreieck', 'Drehstrommotor', '6 Klemmen', 'star delta'],
  () => [
    machineCircle(),
    topStub(0),
    topStub(800),
    topStub(1600),
    bottomStub(0),
    bottomStub(1600),
    ...motorLabel('M', '3~'),
  ],
  [...uvw(), ['W2', 0, 2400, 'down'], ['U2', 800, 2400, 'down'], ['V2', 1600, 2400, 'down']],
);
MO(
  'generator.3ph',
  'generator',
  'Generator, 3-phasig',
  'Generator, 3-phase',
  ['Drehstromgenerator', 'Generator', 'generator'],
  machine3('G', '3~'),
  uvw('U1', 'V1', 'W1'),
);
MO(
  'generator.dc',
  'generator',
  'Gleichstromgenerator',
  'DC generator',
  ['Dynamo', 'Generator', 'generator'],
  machine1('G', null, dcMark()),
  sideConns('A1', 'A2'),
);
MO(
  'fan.3ph',
  'fan',
  'Lüfter, 3-phasig',
  'Fan, 3-phase',
  ['Ventilator', 'Gebläse', 'fan', 'blower'],
  machine3('M', null, [
    line(800, 1950, 800, 1750),
    line(800, 1950, 600, 2100),
    line(800, 1950, 1000, 2100),
    text(800, 1600, '3~', 250),
  ]),
  uvw(),
);
MO(
  'pump.3ph',
  'pump',
  'Pumpe, 3-phasig',
  'Pump, 3-phase',
  ['Pumpenmotor', 'Kreiselpumpe', 'pump'],
  machine3('M', null, [
    poly(
      [
        [650, 1750],
        [650, 2150],
        [1000, 1950],
      ],
      { closed: true },
    ),
    text(800, 1600, '3~', 250),
  ]),
  uvw(),
);
const heaterPole = (ox) => [
  line(ox, 0, ox, 400),
  rect(ox - 300, 400, 600, 1600),
  line(ox, 2000, ox, 2400),
  poly([
    [ox, 600],
    [ox - 200, 850],
    [ox + 200, 1250],
    [ox - 200, 1650],
    [ox, 1850],
  ]),
];
MO(
  'heater.1p',
  'heater',
  'Heizung, 1-polig',
  'Heater, single element',
  ['Heizelement', 'Heizpatrone', 'heater', 'heating element'],
  () => heaterPole(0),
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 2400, 'down'],
  ],
);
{
  const h = multiPoles(3, heaterPole, 2400);
  MO(
    'heater.3p',
    'heater',
    'Heizung, 3-polig',
    'Heater, three elements',
    ['Heizelemente', 'Heizregister', 'heater', 'heating elements'],
    () => h.g,
    h.c,
  );
}

// --- transformers ----------------------------------------------------------
const TR = cat('transformers');
// Wicklung aus n Halbkreisen (r = 2 mm), beginnt bei y0; side 'L' wölbt nach links, 'R' nach rechts.
const humps = (x, y0, n, side) =>
  Array.from({ length: n }, (_, i) =>
    arc(x, y0 + 200 + 400 * i, 200, side === 'L' ? 90 : 270, 180),
  );
const windingWire = (x, n) => [line(x, 0, x, 400), line(x, 400 + 400 * n, x, 800 + 400 * n)];
const trafo1 = () => [
  ...windingWire(0, 4),
  ...humps(0, 400, 4, 'L'),
  ...windingWire(800, 4),
  ...humps(800, 400, 4, 'R'),
  line(350, 400, 350, 2000),
  line(450, 400, 450, 2000),
];
const trafo1Conns = [
  ['1U1', 0, 0, 'up'],
  ['1U2', 0, 2400, 'down'],
  ['2U1', 800, 0, 'up'],
  ['2U2', 800, 2400, 'down'],
];
TR(
  'transformer.1ph',
  'transformer',
  'Transformator, 1-phasig',
  'Transformer, single-phase',
  ['Trafo', 'Trenntransformator', 'Wechselstromtransformator', 'transformer'],
  trafo1,
  trafo1Conns,
);
TR(
  'transformer.control',
  'transformer',
  'Steuertransformator mit Mittelanzapfung',
  'Control transformer with centre tap',
  ['Steuertrafo', 'Anzapfung', 'control transformer', 'centre tap'],
  () => [
    ...trafo1(),
    poly([
      [1000, 1000],
      [1200, 1000],
      [1200, 1200],
      [1600, 1200],
    ]),
  ],
  [
    ['1U1', 0, 0, 'up'],
    ['1U2', 0, 2400, 'down'],
    ['2U1', 800, 0, 'up'],
    ['2U3', 800, 2400, 'down'],
    ['2U2', 1600, 1200, 'right'],
  ],
);
{
  const phase = (ox) => [
    line(ox, 0, ox, 450),
    circle(ox, 800, 350),
    circle(ox, 1300, 350),
    line(ox, 1650, ox, 2000),
  ];
  TR(
    'transformer.3ph',
    'transformer',
    'Transformator, 3-phasig',
    'Transformer, three-phase',
    ['Drehstromtransformator', 'Drehstromtrafo', '3~', 'transformer'],
    () => [...phase(0), ...phase(800), ...phase(1600)],
    [
      ['1U1', 0, 0, 'up'],
      ['1V1', 800, 0, 'up'],
      ['1W1', 1600, 0, 'up'],
      ['2U1', 0, 2000, 'down'],
      ['2V1', 800, 2000, 'down'],
      ['2W1', 1600, 2000, 'down'],
    ],
  );
}
TR(
  'autotransformer',
  'autotransformer',
  'Spartransformator',
  'Autotransformer',
  ['Spartrafo', 'Stelltransformator', 'autotransformer'],
  () => [...windingWire(0, 4), ...humps(0, 400, 4, 'L'), line(0, 1200, 400, 1200)],
  [
    ['U1', 0, 0, 'up'],
    ['U2', 0, 2400, 'down'],
    ['U3', 400, 1200, 'right'],
  ],
);
TR(
  'transformer.current',
  'currentTransformer',
  'Stromwandler',
  'Current transformer',
  ['Wandler', 'Messwandler', 'Stromwandler', 'current transformer'],
  () => [
    line(0, 0, 0, 2400),
    circle(0, 1200, 500),
    line(300, 800, 1200, 800),
    line(300, 1600, 1200, 1600),
  ],
  [
    ['P1', 0, 0, 'up'],
    ['P2', 0, 2400, 'down'],
    ['S1', 1200, 800, 'right'],
    ['S2', 1200, 1600, 'right'],
  ],
);
// Gerätekasten mit Diagonale (Umformer); Anschlussstummel oben/unten.
const converterBox = (w) => [rect(-400, 400, w, 1600), line(-400, 2000, -400 + w, 400)];
const rowConns = (names, y, dir) => names.map((n, i) => [n, i * 800, y, dir]);
const legs = (n, top) =>
  Array.from({ length: n }, (_, i) =>
    top ? line(i * 800, 0, i * 800, 400) : line(i * 800, 2000, i * 800, 2400),
  );
TR(
  'psu.1ph',
  'powerSupply',
  'Netzteil AC/DC, 1-phasig',
  'Power supply AC/DC, single-phase',
  ['Netzgerät', 'Stromversorgung', '24 V', 'power supply', 'PSU'],
  () => [
    ...converterBox(1600),
    ...legs(2, true),
    ...legs(2, false),
    text(50, 850, '~', 450),
    text(750, 1600, '=', 450),
  ],
  [...rowConns(['L', 'N'], 0, 'up'), ...rowConns(['+', '-'], 2400, 'down')],
);
TR(
  'psu.3ph',
  'powerSupply',
  'Netzteil AC/DC, 3-phasig',
  'Power supply AC/DC, three-phase',
  ['Netzgerät', 'Stromversorgung', 'Drehstrom', 'power supply', 'PSU'],
  () => [
    ...converterBox(2400),
    ...legs(3, true),
    ...legs(2, false),
    text(100, 850, '3~', 400),
    text(1500, 1600, '=', 450),
  ],
  [...rowConns(['L1', 'L2', 'L3'], 0, 'up'), ...rowConns(['+', '-'], 2400, 'down')],
);
TR(
  'rectifier',
  'rectifier',
  'Gleichrichter',
  'Rectifier',
  ['Brückengleichrichter', 'Graetz', 'rectifier', 'bridge'],
  () => [
    rect(-400, 400, 1600, 1600),
    ...legs(2, true),
    ...legs(2, false),
    line(400, 700, 400, 900),
    poly(
      [
        [200, 900],
        [600, 900],
        [400, 1300],
      ],
      { closed: true },
    ),
    line(200, 1300, 600, 1300),
    line(400, 1300, 400, 1700),
    text(-100, 900, '~', 400),
  ],
  [...rowConns(['AC1', 'AC2'], 0, 'up'), ...rowConns(['+', '-'], 2400, 'down')],
);
TR(
  'converter.freq.3ph',
  'frequencyConverter',
  'Frequenzumrichter, 3-phasig',
  'Frequency converter, three-phase',
  ['Umrichter', 'Frequenzumformer', 'VFD', 'drive', 'frequency converter'],
  () => [
    ...converterBox(2400),
    ...legs(3, true),
    ...legs(3, false),
    text(100, 850, 'f1', 350),
    text(1500, 1600, 'f2', 350),
  ],
  [...rowConns(['L1', 'L2', 'L3'], 0, 'up'), ...rowConns(['U', 'V', 'W'], 2400, 'down')],
);
TR(
  'converter.freq.1ph',
  'frequencyConverter',
  'Frequenzumrichter, 1-phasig Eingang',
  'Frequency converter, single-phase input',
  ['Umrichter', 'Frequenzumformer', 'VFD', 'drive', 'frequency converter'],
  () => [
    ...converterBox(2400),
    ...legs(2, true),
    ...legs(3, false),
    text(100, 850, 'f1', 350),
    text(1500, 1600, 'f2', 350),
  ],
  [...rowConns(['L', 'N'], 0, 'up'), ...rowConns(['U', 'V', 'W'], 2400, 'down')],
);

// --- terminals -------------------------------------------------------------
const TE = cat('terminals');
const terminalCircle = () => [line(0, 0, 0, 200), circle(0, 400, 200), line(0, 600, 0, 800)];
const termPair = [
  ['1', 0, 0, 'up'],
  ['2', 0, 800, 'down'],
];
TE(
  'terminal',
  'terminal',
  'Klemme',
  'Terminal',
  ['Reihenklemme', 'Anschlussklemme', 'terminal block'],
  terminalCircle,
  termPair,
);
TE(
  'terminal.disconnect',
  'terminalDisconnect',
  'Trennklemme',
  'Disconnect terminal',
  ['Messerklemme', 'Trennklemme', 'disconnect terminal', 'knife terminal'],
  () => [...terminalCircle(), line(-300, 550, 300, 250)],
  termPair,
);
TE(
  'terminal.pe',
  'terminalPE',
  'PE-Klemme',
  'PE terminal',
  ['Schutzleiterklemme', 'Erdklemme', 'protective earth terminal'],
  () => [
    ...terminalCircle(),
    line(200, 400, 400, 400),
    line(400, 200, 400, 600),
    line(500, 300, 500, 500),
    line(600, 350, 600, 450),
  ],
  termPair,
);
TE(
  'terminal.n',
  'terminalN',
  'N-Klemme',
  'N terminal',
  ['Neutralleiterklemme', 'Nullleiterklemme', 'neutral terminal'],
  () => [...terminalCircle(), text(400, 400, 'N', 300, { h: 'left' })],
  termPair,
);
TE(
  'terminal.fuse',
  'terminalFuse',
  'Sicherungsklemme',
  'Fuse terminal',
  ['Sicherungstrennklemme', 'fuse terminal'],
  () => [line(0, 0, 0, 200), circle(0, 400, 200), line(0, 600, 0, 2000), rect(-200, 900, 400, 800)],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 2000, 'down'],
  ],
);
TE(
  'terminal.double',
  'terminal',
  'Doppelstockklemme',
  'Double-level terminal',
  ['Etagenklemme', 'zweistöckig', 'double level terminal'],
  () => [
    ...terminalCircle(),
    line(800, 0, 800, 200),
    circle(800, 400, 200),
    line(800, 600, 800, 800),
    line(200, 400, 600, 400, true),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 800, 'down'],
    ['3', 800, 0, 'up'],
    ['4', 800, 800, 'down'],
  ],
);
// M5 T7: Dreistockklemme (z. B. Initiatorklemme), drei Ebenen nebeneinander wie die Doppelstockklemme.
TE(
  'terminal.triple',
  'terminal',
  'Dreistockklemme',
  'Triple-level terminal',
  ['Etagenklemme', 'dreistöckig', 'Initiatorklemme', 'triple level terminal', 'sensor terminal'],
  () => [
    ...terminalCircle(),
    line(800, 0, 800, 200),
    circle(800, 400, 200),
    line(800, 600, 800, 800),
    line(1600, 0, 1600, 200),
    circle(1600, 400, 200),
    line(1600, 600, 1600, 800),
    line(200, 400, 600, 400, true),
    line(1000, 400, 1400, 400, true),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 800, 'down'],
    ['3', 800, 0, 'up'],
    ['4', 800, 800, 'down'],
    ['5', 1600, 0, 'up'],
    ['6', 1600, 800, 'down'],
  ],
);
const pinGraphic = (ox) => [
  line(ox, 0, ox, 300),
  poly(
    [
      [ox - 150, 300],
      [ox + 150, 300],
      [ox, 650],
    ],
    { closed: true, filled: true },
  ),
];
const socketGraphic = (ox) => [arc(ox, 400, 200, 0, 180), line(ox, 600, ox, 1200)];
TE(
  'plug.pin',
  'plugPin',
  'Steckerstift',
  'Plug pin',
  ['Stecker', 'Steckverbinder', 'plug', 'connector'],
  () => pinGraphic(0),
  [['1', 0, 0, 'up']],
);
TE(
  'socket.pin',
  'socketPin',
  'Steckbuchse',
  'Socket contact',
  ['Buchse', 'Kupplung', 'Steckverbinder', 'socket', 'connector'],
  () => socketGraphic(0),
  [['1', 0, 1200, 'down']],
);
TE(
  'plug.3p',
  'plugPin',
  'Stecker, 3-polig',
  'Plug, 3-pole',
  ['Steckverbinder', 'Stecker', 'plug', 'connector'],
  () => [...pinGraphic(0), ...pinGraphic(800), ...pinGraphic(1600), line(0, 450, 1600, 450, true)],
  [
    ['1', 0, 0, 'up'],
    ['2', 800, 0, 'up'],
    ['3', 1600, 0, 'up'],
  ],
);
TE(
  'socket.3p',
  'socketPin',
  'Steckdose, 3-polig',
  'Socket, 3-pole',
  ['Steckverbinder', 'Kupplung', 'Buchse', 'socket', 'connector'],
  () => [
    ...socketGraphic(0),
    ...socketGraphic(800),
    ...socketGraphic(1600),
    line(0, 800, 1600, 800, true),
  ],
  [
    ['1', 0, 1200, 'down'],
    ['2', 800, 1200, 'down'],
    ['3', 1600, 1200, 'down'],
  ],
);

// M5 T7: 4-polige Steckverbinderhälften (Pins 1–4, 8 mm Polabstand), gleiche Gestalt wie 3-polig.
TE(
  'plug.4p',
  'plugPin',
  'Stecker, 4-polig',
  'Plug, 4-pole',
  ['Steckverbinder', 'Stecker', 'plug', 'connector'],
  () => [
    ...pinGraphic(0),
    ...pinGraphic(800),
    ...pinGraphic(1600),
    ...pinGraphic(2400),
    line(0, 450, 2400, 450, true),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 800, 0, 'up'],
    ['3', 1600, 0, 'up'],
    ['4', 2400, 0, 'up'],
  ],
);
TE(
  'socket.4p',
  'socketPin',
  'Steckdose, 4-polig',
  'Socket, 4-pole',
  ['Steckverbinder', 'Kupplung', 'Buchse', 'socket', 'connector'],
  () => [
    ...socketGraphic(0),
    ...socketGraphic(800),
    ...socketGraphic(1600),
    ...socketGraphic(2400),
    line(0, 800, 2400, 800, true),
  ],
  [
    ['1', 0, 1200, 'down'],
    ['2', 800, 1200, 'down'],
    ['3', 1600, 1200, 'down'],
    ['4', 2400, 1200, 'down'],
  ],
);

// --- signaling -------------------------------------------------------------
const SI = cat('signaling');
const lampGraphic = () => [
  line(0, 0, 0, 500),
  circle(0, 800, 300),
  line(-200, 600, 200, 1000),
  line(-200, 1000, 200, 600),
  line(0, 1100, 0, 1600),
];
SI(
  'lamp',
  'lamp',
  'Leuchtmelder',
  'Indicator lamp',
  ['Meldeleuchte', 'Signalleuchte', 'Leuchte', 'lamp', 'indicator'],
  lampGraphic,
  pair16('X1', 'X2'),
);
for (const [k, de, en, code] of [
  ['red', 'rot', 'red', 'RD'],
  ['green', 'grün', 'green', 'GN'],
  ['yellow', 'gelb', 'yellow', 'YE'],
  ['blue', 'blau', 'blue', 'BU'],
  ['white', 'weiß', 'white', 'WH'],
]) {
  SI(
    `lamp.${k}`,
    'lamp',
    `Leuchtmelder, ${de}`,
    `Indicator lamp, ${en}`,
    ['Meldeleuchte', 'Signalleuchte', de, en, code],
    () => [...lampGraphic(), text(550, 800, code, 250, { h: 'left' })],
    pair16('X1', 'X2'),
  );
}
SI(
  'horn',
  'horn',
  'Hupe',
  'Horn',
  ['Signalhorn', 'Sirene', 'horn', 'siren'],
  () => [
    line(0, 0, 0, 500),
    rect(-250, 500, 500, 600),
    poly(
      [
        [250, 650],
        [650, 350],
        [650, 1250],
        [250, 950],
      ],
      { closed: true },
    ),
    line(0, 1100, 0, 1600),
  ],
  pair16('X1', 'X2'),
);
SI(
  'buzzer',
  'buzzer',
  'Summer',
  'Buzzer',
  ['Wecker', 'Signalgeber', 'buzzer', 'beeper'],
  () => [
    line(0, 0, 0, 400),
    arc(0, 800, 400, 180, 180),
    line(-400, 800, 400, 800),
    line(0, 800, 0, 1200),
  ],
  pair('X1', 'X2'),
);
const meterGraphic = (label, h) => () => [
  line(0, 0, 0, 400),
  circle(0, 800, 400),
  line(0, 1200, 0, 1600),
  text(0, 800, label, h),
];
for (const [k, de, en, label, kw, h] of [
  ['v', 'Spannungsmesser', 'Voltmeter', 'V', ['Voltmeter', 'Spannung', 'voltage'], 450],
  ['a', 'Strommesser', 'Ammeter', 'A', ['Amperemeter', 'Strom', 'current'], 450],
  ['w', 'Leistungsmesser', 'Wattmeter', 'W', ['Wattmeter', 'Leistung', 'power'], 450],
  ['hz', 'Frequenzmesser', 'Frequency meter', 'Hz', ['Hertz', 'Frequenz', 'frequency'], 350],
  ['temp', 'Temperaturanzeige', 'Temperature indicator', 'ϑ', ['Thermometer', 'temperature'], 450],
  [
    'general',
    'Messgerät allgemein',
    'Measuring instrument, general',
    '*',
    ['Anzeige', 'instrument'],
    450,
  ],
]) {
  SI(
    `meter.${k}`,
    'meter',
    de,
    en,
    ['Messgerät', 'Anzeige', ...kw],
    meterGraphic(label, h),
    pair16('1', '2'),
  );
}
const counterGraphic = (label, hw, h) => () => [
  line(0, 0, 0, 400),
  rect(-hw, 400, 2 * hw, 800),
  line(0, 1200, 0, 1600),
  text(0, 800, label, h),
];
SI(
  'counter.pulse',
  'counter',
  'Zähler',
  'Counter',
  ['Impulszähler', 'Zählwerk', 'counter', 'pulse counter'],
  counterGraphic('CNT', 400, 250),
  pair16('1', '2'),
);
SI(
  'counter.hours',
  'counter',
  'Betriebsstundenzähler',
  'Operating hours counter',
  ['Stundenzähler', 'Laufzeit', 'hour meter', 'hours counter'],
  counterGraphic('h', 400, 450),
  pair16('1', '2'),
);
SI(
  'counter.energy',
  'counter',
  'Energiezähler (kWh)',
  'Energy meter (kWh)',
  ['Stromzähler', 'Wirkenergie', 'kWh', 'energy meter'],
  counterGraphic('kWh', 600, 350),
  pair16('1', '2'),
);

// --- sensors ---------------------------------------------------------------
const SE = cat('sensors');
const diamondAt = (cx, cy, r) =>
  poly(
    [
      [cx - r, cy],
      [cx, cy - r],
      [cx + r, cy],
      [cx, cy + r],
    ],
    { closed: true },
  );
// Fühlerkopf (Raute mit Kennbuchstabe) links vom Kontakt, über Wirkverbindung gekoppelt.
const sensorHead = (letter) => [
  line(-200, 600, -800, 600, true),
  diamondAt(-1200, 600, 400),
  text(-1200, 600, letter, 350),
];
const proxGraphic = (nc, letter, threeWire) => () => [
  ...(nc ? ncPole(0) : noPole(0)),
  ...sensorHead(letter),
  ...(threeWire ? [line(-1200, 1000, -1200, 1200)] : []),
];
const threeWireConns = [
  ['1', 0, 0, 'up'],
  ['4', 0, 1200, 'down'],
  ['3', -1200, 1200, 'down'],
];
for (const [type, de, en, letter, kw] of [
  ['ind', 'induktiv', 'inductive', 'L', ['induktiver Sensor', 'inductive sensor']],
  ['cap', 'kapazitiv', 'capacitive', 'C', ['kapazitiver Sensor', 'capacitive sensor']],
]) {
  for (const wires of [2, 3]) {
    for (const nc of [false, true]) {
      SE(
        `prox.${type}.${wires}w.${nc ? 'nc' : 'no'}`,
        'proximitySensor',
        `Näherungsschalter, ${de}, ${wires}-Leiter, ${nc ? 'Öffner' : 'Schließer'}`,
        `Proximity switch, ${en}, ${wires}-wire, ${nc ? 'NC' : 'NO'}`,
        ['Näherungsinitiator', 'Initiator', 'Sensor', 'proximity sensor', ...kw],
        proxGraphic(nc, letter, wires === 3),
        wires === 2 ? pair(nc ? '21' : '13', nc ? '22' : '14') : threeWireConns,
      );
    }
  }
}
const arrowHeadR = (x, y) =>
  poly([
    [x - 200, y - 100],
    [x, y],
    [x - 200, y + 100],
  ]);
const arrowHeadL = (x, y) =>
  poly([
    [x + 200, y - 100],
    [x, y],
    [x + 200, y + 100],
  ]);
const photoBox = (label) => [
  line(0, 0, 0, 400),
  rect(-400, 400, 800, 800),
  line(0, 1200, 0, 1600),
  text(0, 800, label, 300),
];
SE(
  'photo.tx',
  'photoelectricSensor',
  'Lichtschranke, Sender',
  'Photoelectric barrier, transmitter',
  ['Lichtsender', 'Lichtschranke', 'Sender', 'light barrier', 'emitter'],
  () => [...photoBox('TX'), line(400, 800, 1000, 800), arrowHeadR(1000, 800)],
  pair16('1', '3'),
);
SE(
  'photo.rx',
  'photoelectricSensor',
  'Lichtschranke, Empfänger',
  'Photoelectric barrier, receiver',
  ['Lichtempfänger', 'Lichtschranke', 'Empfänger', 'light barrier', 'receiver'],
  () => [
    ...photoBox('RX'),
    line(1000, 800, 400, 800),
    arrowHeadL(400, 800),
    line(-800, 800, -400, 800),
  ],
  [...pair16('1', '3'), ['4', -800, 800, 'left']],
);
for (const nc of [false, true]) {
  SE(
    `photo.3w.${nc ? 'nc' : 'no'}`,
    'photoelectricSensor',
    `Lichttaster, 3-Leiter, ${nc ? 'Öffner' : 'Schließer'}`,
    `Photoelectric sensor, 3-wire, ${nc ? 'NC' : 'NO'}`,
    ['Reflexlichttaster', 'optischer Sensor', 'Lichttaster', 'photoelectric sensor'],
    proxGraphic(nc, 'O', true),
    threeWireConns,
  );
}
const thresholdGraphic = (letter, nc) => () => [
  ...(nc ? ncPole(0) : noPole(0)),
  line(-200, 600, -700, 600, true),
  rect(-1500, 200, 800, 800),
  text(-1100, 600, letter, 450),
];
for (const [k, kind, de, en, letter, kw] of [
  [
    'pressure',
    'pressureSwitch',
    'Druckschalter',
    'Pressure switch',
    'p',
    ['Druckwächter', 'Pressostat', 'pressure'],
  ],
  [
    'temperature',
    'temperatureSwitch',
    'Temperaturschalter',
    'Temperature switch',
    'ϑ',
    ['Thermostat', 'Temperaturwächter', 'thermostat'],
  ],
  [
    'level',
    'levelSwitch',
    'Schwimmerschalter',
    'Float switch',
    'L',
    ['Niveauschalter', 'Füllstand', 'level switch'],
  ],
  [
    'flow',
    'flowSwitch',
    'Strömungsschalter',
    'Flow switch',
    'q',
    ['Strömungswächter', 'Durchfluss', 'flow'],
  ],
]) {
  for (const nc of [false, true]) {
    SE(
      `${k}.switch.${nc ? 'nc' : 'no'}`,
      kind,
      `${de}, ${nc ? 'Öffner' : 'Schließer'}`,
      `${en}, ${nc ? 'NC' : 'NO'}`,
      kw,
      thresholdGraphic(letter, nc),
      pair(nc ? '21' : '13', nc ? '22' : '14'),
    );
  }
}
SE(
  'temperature.sensor',
  'temperatureSensor',
  'Temperatursensor',
  'Temperature sensor',
  ['Pt100', 'NTC', 'Widerstandsthermometer', 'Fühler', 'RTD', 'thermometer'],
  () => [
    line(0, 0, 0, 400),
    rect(-150, 400, 300, 1200),
    line(0, 1600, 0, 2000),
    line(-350, 1700, 350, 300),
    text(500, 1100, 'ϑ', 350, { h: 'left' }),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 2000, 'down'],
  ],
);
SE(
  'analog.2w',
  'analogSensor',
  'Analogsensor, 2-Leiter',
  'Analog sensor, 2-wire',
  ['Messumformer', '4-20 mA', 'Stromschleife', 'transmitter', 'current loop'],
  () => [
    line(0, 0, 0, 400),
    rect(-400, 400, 800, 1200),
    line(0, 1600, 0, 2000),
    text(0, 1000, 'I', 500),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 0, 2000, 'down'],
  ],
);
SE(
  'analog.3w',
  'analogSensor',
  'Analogsensor, 3-Leiter',
  'Analog sensor, 3-wire',
  ['Messumformer', '0-10 V', 'Spannungsausgang', 'transmitter', 'voltage output'],
  () => [
    line(0, 0, 0, 400),
    rect(-400, 400, 1600, 1200),
    line(0, 1600, 0, 2000),
    line(1200, 800, 1600, 800),
    text(400, 1000, 'U', 500),
  ],
  [
    ['1', 0, 0, 'up'],
    ['3', 0, 2000, 'down'],
    ['4', 1600, 800, 'right'],
  ],
);
SE(
  'encoder',
  'encoder',
  'Drehgeber',
  'Rotary encoder',
  ['Inkrementalgeber', 'Encoder', 'Impulsgeber', 'incremental encoder'],
  () => [
    line(0, 0, 0, 400),
    line(800, 0, 800, 400),
    rect(-400, 400, 2800, 1200),
    line(0, 1600, 0, 2000),
    line(800, 1600, 800, 2000),
    line(1600, 1600, 1600, 2000),
    poly([
      [-200, 1300],
      [100, 1300],
      [100, 900],
      [500, 900],
      [500, 1300],
      [900, 1300],
      [900, 900],
      [1300, 900],
      [1300, 1300],
      [1700, 1300],
      [1700, 900],
      [2100, 900],
    ]),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 800, 0, 'up'],
    ['A', 0, 2000, 'down'],
    ['B', 800, 2000, 'down'],
    ['Z', 1600, 2000, 'down'],
  ],
);

// --- plc -------------------------------------------------------------------
const PL = cat('plc');
// Kanalblock: n Anschlüsse im 4-mm-Abstand oben (Eingänge) oder unten (Ausgänge).
function plcChannels(n, side, label) {
  const w = Math.max((n - 1) * 400 + 800, 800);
  const xs = Array.from({ length: n }, (_, i) => i * 400);
  const y = side === 'top' ? 0 : 1600;
  return {
    g: () => [
      rect(-400, 400, w, 800),
      ...xs.map((x) => (side === 'top' ? line(x, 0, x, 400) : line(x, 1200, x, 1600))),
      text(((n - 1) * 400) / 2, 800, label, 300),
    ],
    c: xs.map((x, i) => [n === 1 ? '1' : String(i + 1), x, y, side === 'top' ? 'up' : 'down']),
  };
}
for (const [key, fn, de, en, n, side, label, kw] of [
  [
    'plc.di',
    'plcDigitalInput',
    'Digitaleingang, 1 Kanal',
    'Digital input, 1 channel',
    1,
    'top',
    'DI',
    ['DI', 'Eingang', 'digital input'],
  ],
  [
    'plc.di.4',
    'plcDigitalInput',
    'Digitaleingang, 4 Kanäle',
    'Digital input, 4 channels',
    4,
    'top',
    'DI 4',
    ['DI', 'Eingangsblock', 'digital input'],
  ],
  [
    'plc.di.8',
    'plcDigitalInput',
    'Digitaleingang, 8 Kanäle',
    'Digital input, 8 channels',
    8,
    'top',
    'DI 8',
    ['DI', 'Eingangsblock', 'digital input'],
  ],
  [
    'plc.do',
    'plcDigitalOutput',
    'Digitalausgang, 1 Kanal',
    'Digital output, 1 channel',
    1,
    'bottom',
    'DO',
    ['DO', 'Ausgang', 'digital output'],
  ],
  [
    'plc.do.4',
    'plcDigitalOutput',
    'Digitalausgang, 4 Kanäle',
    'Digital output, 4 channels',
    4,
    'bottom',
    'DO 4',
    ['DO', 'Ausgangsblock', 'digital output'],
  ],
  [
    'plc.do.8',
    'plcDigitalOutput',
    'Digitalausgang, 8 Kanäle',
    'Digital output, 8 channels',
    8,
    'bottom',
    'DO 8',
    ['DO', 'Ausgangsblock', 'digital output'],
  ],
  [
    'plc.counter',
    'plcCounterInput',
    'Zähleingang',
    'Counter input',
    1,
    'top',
    'CNT',
    ['Impulseingang', 'schneller Zähler', 'counter input', 'pulse input'],
  ],
]) {
  const b = plcChannels(n, side, label);
  PL(key, fn, de, en, kw, b.g, b.c);
}
// Zweipoliger Kanalblock (Analog, Versorgung)
const plcTwo = (label, side, names) => ({
  g: () => [
    rect(-400, 400, 1200, 800),
    ...[0, 400].map((x) => (side === 'top' ? line(x, 0, x, 400) : line(x, 1200, x, 1600))),
    text(200, 800, label, 300),
  ],
  c: [0, 400].map((x, i) => [
    names[i],
    x,
    side === 'top' ? 0 : 1600,
    side === 'top' ? 'up' : 'down',
  ]),
});
for (const [key, fn, de, en, side, label, kw] of [
  [
    'plc.ai.u',
    'plcAnalogInput',
    'Analogeingang, Spannung',
    'Analog input, voltage',
    'top',
    'AI U',
    ['AI', '0-10 V', 'analog input'],
  ],
  [
    'plc.ai.i',
    'plcAnalogInput',
    'Analogeingang, Strom',
    'Analog input, current',
    'top',
    'AI I',
    ['AI', '4-20 mA', 'analog input'],
  ],
  [
    'plc.ao.u',
    'plcAnalogOutput',
    'Analogausgang, Spannung',
    'Analog output, voltage',
    'bottom',
    'AO U',
    ['AO', '0-10 V', 'analog output'],
  ],
  [
    'plc.ao.i',
    'plcAnalogOutput',
    'Analogausgang, Strom',
    'Analog output, current',
    'bottom',
    'AO I',
    ['AO', '4-20 mA', 'analog output'],
  ],
]) {
  const b = plcTwo(label, side, ['+', '-']);
  PL(key, fn, de, en, kw, b.g, b.c);
}
{
  const b = plcTwo('PWR', 'top', ['L+', 'M']);
  PL(
    'plc.supply',
    'plcPowerSupply',
    'Versorgung SPS-Baugruppe',
    'PLC module power supply',
    ['Spannungsversorgung', '24 V', 'L+', 'power supply'],
    b.g,
    b.c,
  );
}
PL(
  'plc.ai.rtd',
  'plcAnalogInput',
  'Analogeingang, Widerstandsthermometer',
  'Analog input, RTD',
  ['AI', 'Pt100', 'Temperatureingang', 'RTD input'],
  () => [
    rect(-400, 400, 1600, 800),
    line(0, 0, 0, 400),
    line(400, 0, 400, 400),
    line(800, 0, 800, 400),
    text(400, 800, 'AI RTD', 300),
  ],
  [
    ['1', 0, 0, 'up'],
    ['2', 400, 0, 'up'],
    ['3', 800, 0, 'up'],
  ],
);
PL(
  'plc.relay',
  'plcRelayOutput',
  'Relaisausgang, Schließer',
  'Relay output, NO',
  ['Relaisausgang', 'Relaiskontakt', 'relay output'],
  () => [...noPole(0), rect(-800, 200, 1600, 800)],
  pair('1', '2'),
);
PL(
  'plc.relay.co',
  'plcRelayOutput',
  'Relaisausgang, Wechsler',
  'Relay output, CO',
  ['Relaisausgang', 'Relaiskontakt', 'relay output', 'changeover'],
  () => [...coPole(0), rect(-800, 200, 1600, 800)],
  co3('1', '2', '4'),
);

// --- passive ---------------------------------------------------------------
const PA = cat('passive');
const resistorBody = () => [line(0, 0, 0, 400), rect(-150, 400, 300, 1200), line(0, 1600, 0, 2000)];
const twoPin2000 = [
  ['1', 0, 0, 'up'],
  ['2', 0, 2000, 'down'],
];
PA(
  'resistor',
  'resistor',
  'Widerstand',
  'Resistor',
  ['Ohmscher Widerstand', 'resistor'],
  resistorBody,
  twoPin2000,
);
PA(
  'resistor.variable',
  'resistor',
  'Widerstand, einstellbar',
  'Resistor, adjustable',
  ['Stellwiderstand', 'Trimmer', 'variable resistor', 'rheostat'],
  () => [
    ...resistorBody(),
    line(-400, 1700, 400, 300),
    poly([
      [150, 300],
      [400, 300],
      [400, 550],
    ]),
  ],
  twoPin2000,
);
const thermistorMark = () => [
  poly([
    [-500, 1700],
    [-300, 1700],
    [300, 300],
  ]),
];
PA(
  'resistor.ntc',
  'resistor',
  'Heißleiter (NTC)',
  'NTC thermistor',
  ['NTC', 'Thermistor', 'Temperaturwiderstand', 'thermistor'],
  () => [...resistorBody(), ...thermistorMark(), text(500, 1000, 'NTC', 250, { h: 'left' })],
  twoPin2000,
);
PA(
  'resistor.ptc',
  'resistor',
  'Kaltleiter (PTC)',
  'PTC thermistor',
  ['PTC', 'Thermistor', 'Temperaturwiderstand', 'thermistor'],
  () => [...resistorBody(), ...thermistorMark(), text(500, 1000, 'PTC', 250, { h: 'left' })],
  twoPin2000,
);
PA(
  'varistor',
  'resistor',
  'Varistor (VDR)',
  'Varistor (VDR)',
  ['VDR', 'spannungsabhängiger Widerstand', 'varistor'],
  () => [...resistorBody(), ...thermistorMark(), text(500, 1000, 'U', 300, { h: 'left' })],
  twoPin2000,
);
PA(
  'potentiometer',
  'potentiometer',
  'Potentiometer',
  'Potentiometer',
  ['Poti', 'Spannungsteiler', 'Schleifer', 'potentiometer', 'wiper'],
  () => [
    ...resistorBody(),
    line(800, 1200, 150, 1200),
    poly([
      [350, 1100],
      [150, 1200],
      [350, 1300],
    ]),
  ],
  [
    ['1', 0, 0, 'up'],
    ['3', 0, 2000, 'down'],
    ['2', 800, 1200, 'right'],
  ],
);
PA(
  'capacitor',
  'capacitor',
  'Kondensator',
  'Capacitor',
  ['Kapazität', 'capacitor'],
  () => [
    line(0, 0, 0, 900),
    line(-350, 900, 350, 900),
    line(-350, 1100, 350, 1100),
    line(0, 1100, 0, 2000),
  ],
  twoPin2000,
);
PA(
  'capacitor.polarized',
  'capacitor',
  'Elektrolytkondensator',
  'Electrolytic capacitor',
  ['Elko', 'gepolter Kondensator', 'electrolytic', 'polarized capacitor'],
  () => [
    line(0, 0, 0, 900),
    line(-350, 900, 350, 900),
    rect(-350, 1100, 700, 150),
    line(0, 1250, 0, 2000),
    text(-600, 700, '+', 300),
  ],
  [
    ['+', 0, 0, 'up'],
    ['-', 0, 2000, 'down'],
  ],
);
const diodeBody = () => [
  line(0, 0, 0, 600),
  poly(
    [
      [-300, 600],
      [300, 600],
      [0, 1000],
    ],
    { closed: true },
  ),
  line(0, 1000, 0, 1600),
];
const diodePair = [
  ['A', 0, 0, 'up'],
  ['K', 0, 1600, 'down'],
];
PA(
  'diode',
  'diode',
  'Diode',
  'Diode',
  ['Gleichrichterdiode', 'Halbleiterdiode', 'diode', 'rectifier diode'],
  () => [...diodeBody(), line(-300, 1000, 300, 1000)],
  diodePair,
);
PA(
  'diode.zener',
  'zenerDiode',
  'Z-Diode',
  'Zener diode',
  ['Zenerdiode', 'Referenzdiode', 'zener'],
  () => [
    ...diodeBody(),
    poly([
      [-450, 850],
      [-300, 1000],
      [300, 1000],
      [450, 1150],
    ]),
  ],
  diodePair,
);
PA(
  'diode.schottky',
  'diode',
  'Schottky-Diode',
  'Schottky diode',
  ['Schottky', 'Schottkydiode', 'schottky'],
  () => [
    ...diodeBody(),
    poly([
      [-450, 1150],
      [-300, 1150],
      [-300, 1000],
      [300, 1000],
      [300, 850],
      [450, 850],
    ]),
  ],
  diodePair,
);
PA(
  'led',
  'lightEmittingDiode',
  'Leuchtdiode (LED)',
  'Light emitting diode (LED)',
  ['LED', 'Leuchtdiode', 'light emitting diode'],
  () => [
    ...diodeBody(),
    line(-300, 1000, 300, 1000),
    line(450, 600, 750, 300),
    poly([
      [600, 300],
      [750, 300],
      [750, 450],
    ]),
    line(450, 900, 750, 600),
    poly([
      [600, 600],
      [750, 600],
      [750, 750],
    ]),
  ],
  diodePair,
);
const inductorBody = () => [line(0, 0, 0, 400), ...humps(0, 400, 4, 'R'), line(0, 2000, 0, 2400)];
const twoPin2400 = [
  ['1', 0, 0, 'up'],
  ['2', 0, 2400, 'down'],
];
PA(
  'inductor',
  'inductor',
  'Drossel',
  'Inductor',
  ['Spule', 'Induktivität', 'inductor', 'choke'],
  inductorBody,
  twoPin2400,
);
PA(
  'inductor.core',
  'inductor',
  'Drossel mit Eisenkern',
  'Inductor with iron core',
  ['Eisenkerndrossel', 'Netzdrossel', 'iron core', 'choke'],
  () => [...inductorBody(), line(350, 400, 350, 2000)],
  twoPin2400,
);
PA(
  'battery.1cell',
  'battery',
  'Batterie, 1 Zelle',
  'Battery, 1 cell',
  ['Akku', 'Zelle', 'battery', 'cell'],
  () => [
    line(0, 0, 0, 900),
    line(-400, 900, 400, 900),
    line(-200, 1100, 200, 1100),
    line(0, 1100, 0, 2000),
    text(-600, 700, '+', 300),
  ],
  [
    ['+', 0, 0, 'up'],
    ['-', 0, 2000, 'down'],
  ],
);
PA(
  'battery.2cell',
  'battery',
  'Batterie, 2 Zellen',
  'Battery, 2 cells',
  ['Akku', 'Batterie', 'Zellen', 'battery', 'cells'],
  () => [
    line(0, 0, 0, 900),
    line(-400, 900, 400, 900),
    line(-200, 1050, 200, 1050),
    line(-400, 1250, 400, 1250),
    line(-200, 1400, 200, 1400),
    line(0, 1400, 0, 2000),
    text(-600, 700, '+', 300),
  ],
  [
    ['+', 0, 0, 'up'],
    ['-', 0, 2000, 'down'],
  ],
);

// --- singleLine (M11 T2) ---------------------------------------------------
specs.push(
  ...singleLineSpecs({
    line,
    poly,
    rect,
    circle,
    arc,
    text,
    noPole,
    trennPole,
    loadPole,
    breakerPole,
    powerMark,
    fusePole,
    overloadPole,
    surgePole,
  }),
);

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
  'fluidPort',
]);

// Kontaktart je Symbol (überschreibt die Funktionstabelle, siehe ADR 0014 Nachtrag): Öffner-Varianten
// von Sensoren/Schaltern teilen sich die Funktionsart mit dem Schließer; allgemeine Schalter erhalten
// die Kontaktart, die ihre Anschlussnummern zeigen (E1, H2).
const contactKinds = {
  'prox.cap.2w.nc': 'NC',
  'prox.cap.3w.nc': 'NC',
  'prox.ind.2w.nc': 'NC',
  'prox.ind.3w.nc': 'NC',
  'photo.3w.nc': 'NC',
  'pressure.switch.nc': 'NC',
  'temperature.switch.nc': 'NC',
  'level.switch.nc': 'NC',
  'flow.switch.nc': 'NC',
  'switch.general': 'NO',
  'switch.general.nc': 'NC',
  'switch.key': 'NO',
  'switch.rotary': 'NO',
  'switch.selector.2pos': 'CO',
  // M4 T4 (Querverweise, ADR 0026): Kontaktart für Schaltgeräte, deren Funktionsart keine Kontaktart
  // hat, damit sie als Nebendarstellung Kontaktpole bekommen (`resolveContactPoles`). Die Stromkreis-
  // Einstufung (Haupt/Hilfs) kommt aus der Tabelle `ContactCircuitRules` in core.
  // Hauptbahnen von Leistungs-/Motorschutz-/Fehlerstromschaltern, Haupt- und Lasttrennschaltern und
  // Sicherungstrennschaltern schließen im eingeschalteten Zustand: Schließer.
  'breaker.1p': 'NO',
  'breaker.2p': 'NO',
  'breaker.3p': 'NO',
  'breaker.4p': 'NO',
  'rcd.2p': 'NO',
  'rcd.4p': 'NO',
  'rcbo.2p': 'NO',
  'rcbo.4p': 'NO',
  'motor.protector.3p': 'NO',
  'fuse.disconnector.1p': 'NO',
  'fuse.disconnector.3p': 'NO',
  'switch.main.1p': 'NO',
  'switch.main.3p': 'NO',
  'switch.loadbreak.3p': 'NO',
  // Überlastrelais: Die Hauptbahnen (Heizer/Bimetall) sind stets geschlossene Strombahnen ohne
  // Schaltstellung. Sie werden wie bei Motorschutzschaltern als Hauptstrompole in der Schließer-Spalte
  // geführt (ADR 0026: "Hauptbahnen von Motorschutzschalter/Überlastrelais"), damit das Überlastrelais
  // als Nebendarstellung (z. B. am Schütz angebaut) im Kontaktspiegel erscheint. Der Hilfskontakt
  // 95/96 ist das eigene Symbol `contact.thermal.nc`.
  'overload.3p': 'NO',
  // SPS-Relaisausgang: potenzialfreier Kontakt der Baugruppe (Schließer 1/2 bzw. Wechsler 1/2/4).
  'plc.relay': 'NO',
  'plc.relay.co': 'CO',
};
// Elektrische Bedeutung der Anschlüsse (ADR 0019, M3 T6): nur dort ausdrücklich gesetzt, wo der
// Standard aus core `rules/connectivityRules.ts` fachlich nicht passt. Alle übrigen Symbole nutzen den
// Standard (Prüfung je Symbol: test/connectivity.test.ts). Jeder Eintrag erhöht die Revision um 1;
// die Zeichnung bleibt unverändert.
const connectivity = {
  // Stromwandler: Die Primärseite P1–P2 ist der durchgeführte Leiter selbst (galvanisch gleich, ein
  // Netz). Die Sekundärseite S1/S2 ist ein eigener Stromkreis ohne Verbindung zur Primärseite.
  'transformer.current': { bridgedConnections: [['c1', 'c2']] },
  // 2-Leiter-Näherungsschalter liegen wie ein Kontakt in Reihe zur Last (kein eigener Versorgungs-
  // anschluss): Potenzial geht von oben nach unten weiter. Der Standard für `proximitySensor` gilt
  // den 3-Leiter-Sensoren (Versorgung L+/M, Schaltausgang) und gibt nichts weiter.
  'prox.cap.2w.nc': { potentialPaths: [['c1', 'c2']] },
  'prox.cap.2w.no': { potentialPaths: [['c1', 'c2']] },
  'prox.ind.2w.nc': { potentialPaths: [['c1', 'c2']] },
  'prox.ind.2w.no': { potentialPaths: [['c1', 'c2']] },
  // Strommesser liegt in Reihe im Strompfad (niederohmig): Potenzial geht von oben (1) nach unten (2)
  // weiter, die Netze bleiben getrennt (keine Brücke, der Messpfad ist ein Betriebsmittel). Der Standard
  // für `meter` gibt nichts weiter, weil Spannungsmesser parallel liegen; Leistungsmesser (meter.w) und
  // Energiezähler (counter.energy) haben Strom- und Spannungspfad und bleiben ohne Durchgang.
  'meter.a': { potentialPaths: [['c1', 'c2']] },
};
// Revision 2 für sichtbar geänderte Symbole (Fachprüfung T4b, Umsetzung T5d).
const revised = new Set([
  'capacitor.polarized',
  'junction.dot',
  'contact.co',
  'contact.co.ondelay',
  'contact.co.offdelay',
  'contact.no.early',
  'contact.nc.late',
  'photo.rx',
  'plc.di.4',
  'plc.di.8',
  'plc.do.4',
  'plc.do.8',
  'switch.main.1p',
  'switch.main.3p',
  'switch.loadbreak.3p',
  'switch.rotary',
  'breaker.1p',
  'breaker.2p',
  'breaker.3p',
  'breaker.4p',
  'rcd.2p',
  'rcd.4p',
  'rcbo.2p',
  'rcbo.4p',
  'motor.protector.3p',
  'generator.3ph',
  'transformer.control',
]);
// M4 T4: Querverweis-Platzhalter (Schlüssel/Quelle `crossReference`, ADR 0026) an Symbolen mit
// Kontaktart, an Spulen und an Symbolen, die typischerweise Haupt- oder Nebendarstellungen eines
// mehrteiligen Betriebsmittels sind (Leuchte des Leuchtdrucktasters). Funktionsarten mit Kontaktart aus
// der Funktionstabelle stehen hier ausdrücklich; `test/contactPoles.test.ts` prüft, dass jedes Symbol
// mit Kontaktart den Platzhalter hat. Jeder Platzhalter erhöht die Revision um 1 (die Zeichnung bleibt
// gleich: core und die SVG-Ausgabe zeichnen den Platzhalter nicht).
const crossReferenceKinds = new Set([
  // Spulen und Antriebe (Hauptdarstellung, Kontaktspiegel darunter)
  'coil',
  'contactorCoil',
  'relayCoil',
  'timeRelayOnDelayCoil',
  'timeRelayOffDelayCoil',
  'latchingRelayCoil',
  'thermalTrip',
  'solenoidValveCoil',
  // Leuchte als zweite Darstellung eines Leuchtdrucktasters
  'lamp',
]);
// Einzelne Symbole ohne Kontaktart, die trotzdem Schalter sind (Wahlschalter 0-1-2: Pole offen, siehe
// test/contactPoles.test.ts).
const crossReferenceKeys = new Set(['switch.selector.3pos']);
const hasCrossReferenceSlot = (spec) =>
  crossReferenceKinds.has(spec.fn) ||
  crossReferenceKeys.has(spec.key) ||
  contactKinds[spec.key] !== undefined ||
  defaultContactKinds.has(spec.fn);
// Funktionsarten mit Kontaktart in der Funktionstabelle (core `rules/functionDefinitions.ts`).
const defaultContactKinds = new Set([
  'contactNO',
  'contactNC',
  'contactNOEarly',
  'contactNCLate',
  'contactCO',
  'contactNOOnDelay',
  'contactNCOnDelay',
  'contactNOOffDelay',
  'contactNCOffDelay',
  'powerContactNO',
  'thermalContactNC',
  'pushbuttonNO',
  'pushbuttonNC',
  'pushbuttonCO',
  'emergencyStop',
  'footSwitch',
  'positionSwitchNO',
  'positionSwitchNC',
  'proximitySensor',
  'photoelectricSensor',
  'pressureSwitch',
  'temperatureSwitch',
  'levelSwitch',
  'flowSwitch',
]);
// M5 T7: Platzhalter `entryName` (Quelle `strip.entryName`, ADR 0028) an allen Klemmen-, Stift- und
// Buchsensymbolen. Er zeigt die Bezeichnung der zugeordneten Klemme bzw. der Pins (core
// `resolveStripEntryText`). Lage: rechts neben der Grafik (2 mm Abstand, 0,5-mm-Raster), auf Höhe der
// Klemmstelle (Kreis bzw. Stift/Buchse), linksbündig, 2,5 mm hoch. Funktionsarten wie core
// `TerminalFunctionKinds` und `ConnectorPinFunctionKinds` (test/stripSlots.test.ts prüft die Übereinstimmung).
const stripEntryKinds = new Set([
  'terminal',
  'terminalDisconnect',
  'terminalPE',
  'terminalN',
  'terminalFuse',
  'plugPin',
  'socketPin',
]);
// Höhe (y) des Platzhalters je Symbol, wo die Mitte der Grafik nicht die Klemmstelle ist.
const entryNameY = {
  'terminal.fuse': 400,
  'socket.pin': 400,
  'socket.3p': 400,
  'socket.4p': 400,
};
// Neu in M5 (Revision 1 trotz Platzhalter).
const newInM5 = new Set(['plug.4p', 'socket.4p', 'terminal.triple']);
// Textplatzhalter, die wegen Anschlussnummern links des Symbols nach links verschoben werden (A5).
const slotShift = new Set(['photo.rx', 'contact.co', 'contact.co.ondelay', 'contact.co.offdelay']);

// M11: Kontaktsymbole neu gezeichnet (Drehpunkt unten, Zusatzzeichen am feststehenden Schaltstück) und
// Befunde der Fachprüfung. Jede Zeichnungsänderung erhöht die Revision, damit „Symbole aus Bibliothek
// aktualisieren“ sie anbietet. Die Kategorie `plc` (hier `plc.relay`) wird in der JSON-Datei gepflegt.
const redrawn = new Set([
  'actuator.switch',
  'breaker.1p',
  'breaker.2p',
  'breaker.3p',
  'breaker.4p',
  'contact.nc',
  'contact.nc.late',
  'contact.nc.offdelay',
  'contact.nc.ondelay',
  'contact.no',
  'contact.no.early',
  'contact.no.offdelay',
  'contact.no.ondelay',
  'contact.power.nc',
  'contact.power.no',
  'contact.thermal.nc',
  'contactor.main.2p',
  'contactor.main.3p',
  'contactor.main.4p',
  'flow.switch.nc',
  'flow.switch.no',
  'fuse.disconnector.1p',
  'fuse.disconnector.3p',
  'level.switch.nc',
  'level.switch.no',
  'logic.quick.exhaust',
  'ml.actuator.switch',
  'motor.protector.3p',
  'photo.3w.nc',
  'photo.3w.no',
  'pressure.switch.nc',
  'pressure.switch.no',
  'prox.cap.2w.nc',
  'prox.cap.2w.no',
  'prox.cap.3w.nc',
  'prox.cap.3w.no',
  'prox.ind.2w.nc',
  'prox.ind.2w.no',
  'prox.ind.3w.nc',
  'prox.ind.3w.no',
  'pump.fixed',
  'pump.variable',
  'push.double',
  'push.estop',
  'push.key.nc',
  'push.key.no',
  'push.mushroom.nc',
  'push.mushroom.no',
  'push.nc',
  'push.no',
  'rcbo.2p',
  'rcbo.4p',
  'rcd.2p',
  'rcd.4p',
  'service.unit',
  'sl.breaker',
  'sl.breaker.power',
  'sl.contactor',
  'sl.motor.protector',
  'sl.rcbo',
  'sl.rcd',
  'sl.switch.disconnector',
  'sl.switch.loadbreak',
  'supply',
  'switch.foot',
  'switch.general',
  'switch.general.nc',
  'switch.key',
  'switch.loadbreak.3p',
  'switch.main.1p',
  'switch.main.3p',
  'switch.position.nc',
  'switch.position.no',
  'switch.pressure',
  'switch.rotary',
  'temperature.switch.nc',
  'temperature.switch.no',
  'valve.ball',
]);
// Die Textplatzhalter bleiben an ihrer bisherigen Stelle, obwohl sich die Ausdehnung der Grafik geändert hat.
const pinnedSlotX = {
  'contact.power.nc': { left: -600, right: 350 },
  'contact.power.no': { right: 350 },
  'contactor.main.2p': { right: 1150 },
  'contactor.main.3p': { right: 1950 },
  'contactor.main.4p': { right: 2750 },
  'contact.nc.late': { left: -700, right: 200 },
  'contact.nc.offdelay': { left: -600, right: 200 },
  'contact.nc.ondelay': { left: -600, right: 200 },
  'contact.nc': { left: -600, right: 200 },
  'contact.thermal.nc': { left: -600 },
  'push.estop': { right: 200 },
  'push.key.nc': { right: 200 },
  'push.mushroom.nc': { right: 200 },
  'push.nc': { right: 200 },
  'flow.switch.nc': { right: 200 },
  'level.switch.nc': { right: 200 },
  'photo.3w.nc': { right: 200 },
  'pressure.switch.nc': { right: 200 },
  'prox.cap.2w.nc': { right: 200 },
  'prox.cap.3w.nc': { right: 200 },
  'prox.ind.2w.nc': { right: 200 },
  'prox.ind.3w.nc': { right: 200 },
  'temperature.switch.nc': { right: 200 },
  'switch.general.nc': { right: 200 },
  'switch.position.nc': { right: 200 },
  'sl.switch.disconnector': { left: -750 },
  'sl.switch.loadbreak': { left: -750 },
  'breaker.1p': { right: 200 },
  'breaker.2p': { right: 1000 },
  'breaker.3p': { right: 1800 },
  'breaker.4p': { right: 2600 },
  'motor.protector.3p': { right: 1800 },
  'rcbo.2p': { right: 1000 },
  'rcbo.4p': { right: 2600 },
  'rcd.2p': { right: 1000 },
  'rcd.4p': { right: 2600 },
  'switch.loadbreak.3p': { right: 1800 },
  'switch.main.1p': { right: 200 },
  'switch.main.3p': { right: 1800 },
};

function build(spec) {
  const g = spec.g();
  // Öffner mit Betätigung oder Sensorkopf: Die Wirkverbindung beginnt links vom Schließermesser (x = -200) und
  // muss beim Öffner bis an sein Messer reichen.
  const isNcPole = g.some((e) => e.kind === 'line' && e.end.x === 250 && e.end.y === 300);
  const linked = g.some(
    (e) =>
      e.kind === 'line' &&
      e.start.x === -200 &&
      e.start.y === 600 &&
      e.stroke.lineType === 'dashed',
  );
  if (isNcPole && linked) g.push(ncLink());
  const c = spec.c;
  const b = bounds(g, c);
  const leftX =
    pinnedSlotX[spec.key]?.left ??
    Math.floor((b.minX - 200) / 50) * 50 - (slotShift.has(spec.key) ? 400 : 0);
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
  // Querverweis rechts neben der Grafik (2 mm Abstand, 0,5-mm-Raster), mittig zur Symbolhöhe,
  // linksbündig; mehrere Ziele stehen untereinander (core `layoutCrossReferences`).
  // Einpolige Symbole zeigen keine Pole; die Lage des Querverweises wählt core selbst.
  const single = spec.category === 'single-line';
  const fluid = spec.representation;
  const plan = {
    fluid: ['Fluidplan', 'fluid power diagram'],
    process: ['Fließbild', 'process diagram'],
  };
  const xref = !single && !spec.representation && hasCrossReferenceSlot(spec);
  const crossReferenceSlot = {
    key: 'crossReference',
    source: 'crossReference',
    position: P(pinnedSlotX[spec.key]?.right ?? Math.ceil((b.maxX + 200) / 50) * 50, midY),
    height: 200,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'middle',
    keepUpright: true,
  };
  const entry = stripEntryKinds.has(spec.fn);
  const entryNameSlot = {
    key: 'entryName',
    source: 'strip.entryName',
    position: P(Math.ceil((b.maxX + 200) / 50) * 50, entryNameY[spec.key] ?? midY),
    height: 250,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'middle',
    keepUpright: true,
  };
  const textSlots = noDeviceKinds.has(spec.fn)
    ? []
    : [
        slot('designation', 'device.designation', midY),
        slot('description', 'device.description', midY + 400),
        ...(xref ? [crossReferenceSlot] : []),
        ...(entry ? [entryNameSlot] : []),
        ...(spec.slots ?? []),
      ];
  return {
    key: spec.key,
    revision:
      (revised.has(spec.key) ? 2 : 1) +
      (redrawn.has(spec.key) ? 1 : 0) +
      (connectivity[spec.key] !== undefined ? 1 : 0) +
      (xref ? 1 : 0) +
      (entry && !single && !newInM5.has(spec.key) ? 1 : 0),
    name: { de: spec.de, en: spec.en },
    description: fluid
      ? {
          de: `${spec.de}, ${plan[fluid][0]}.`,
          en: `${spec.en}, ${plan[fluid][1]}.`,
        }
      : {
          de: single
            ? `${spec.title.de}, einpolige Darstellung.`
            : `${spec.de}, allpolige Darstellung.`,
          en: single
            ? `${spec.title.en}, single-line representation.`
            : `${spec.en}, multi-line representation.`,
        },
    categoryId: spec.category,
    functionKind: spec.fn,
    ...(contactKinds[spec.key] !== undefined ? { contactKind: contactKinds[spec.key] } : {}),
    representation: spec.representation ?? (single ? 'singleLine' : 'multiLine'),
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
    ...connectivity[spec.key],
    ...spec.extra,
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

/** Schreibt die Kategorie-Ordner einer Bibliothek (JSON je Symbol und `index.ts`). */
async function writeLibrary(root, specs) {
  for (const category of new Set(specs.map((s) => s.category))) {
    // Die SPS-Dateien wurden seit M7 (Kanaltexte) außerhalb dieses Skripts ergänzt: nicht überschreiben.
    if (category === 'plc') continue;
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
  for (const category of new Set(specs.map((s) => s.category))) {
    process.stdout.write(`${category} ${specs.filter((s) => s.category === category).length}\n`);
  }
  process.stdout.write(`Symbole: ${specs.length}\n`);
}

await writeLibrary(root, specs);
for (const [name, build] of [
  ['fluid', fluidSpecs],
  ['process', processSpecs],
]) {
  await writeLibrary(
    join(root, '..', 'libraries', name),
    build({ line, poly, rect, circle, arc, text }),
  );
}
await writeLibrary(
  join(root, '..', 'libraries', 'building'),
  buildingSpecs({ line, poly, rect, circle, arc, text, noPole }),
);
