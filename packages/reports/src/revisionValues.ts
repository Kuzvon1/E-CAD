/**
 * Lesbare Werte im Revisionsvergleich. core liefert Nutzertexte, Zahlen mit dem Dezimalzeichen der
 * Projektsprache und feste Werte als Kennung (`main`, `true`); hier entsteht daraus der Text in Berichtssprache.
 */
import { formatRevisionDate, RevisionChangedValue } from '@ecad/core';
import type { Language } from '@ecad/core';
import { reportText } from './catalog';
import { revisionFieldLeaf } from './revisionFieldLabels';

/** Feste Werte je Feld (bei zusammengesetzten Feldnamen das letzte Feld). */
const Codes: Readonly<
  Record<Language, Readonly<Record<string, Readonly<Record<string, string>>>>>
> = {
  de: {
    kind: {
      schematic: 'Schaltplan',
      cover: 'Deckblatt',
      overview: 'Übersicht',
      cabinetLayout: 'Schaltschrankaufbau',
      singleLine: 'Übersichtsplan (einpolig)',
      fluid: 'Fluidplan',
      process: 'Fließbild',
      terminalStrip: 'Klemmenleiste',
      connector: 'Steckverbinder',
      terminal: 'Klemme',
      pin: 'Pin',
      accessory: 'Zubehör',
      wire: 'Drahtbrücke',
      plugIn: 'Steckbrücke',
      screw: 'Schraubbrücke',
      mountingPlate: 'Montageplatte',
      door: 'Tür',
      sidePanel: 'Seitenwand',
      line: 'Linie',
      polyline: 'Linienzug',
      rectangle: 'Rechteck',
      circle: 'Kreis',
      arc: 'Bogen',
      text: 'Text',
      dimension: 'Maß',
      symbol: 'Symbol',
      junction: 'Verbindungspunkt',
      potentialConnector: 'Potenzialverbinder',
      continuation: 'Unterbrechungsstelle',
      cableDefinition: 'Kabeldefinition',
      cabinetView: 'Schrankansicht',
    },
    accessory: {
      endPlate: 'Endplatte',
      partitionPlate: 'Trennplatte',
      endBracket: 'Endwinkel',
      spacer: 'Leerplatz',
      groupMarker: 'Gruppenbeschriftung',
    },
    role: {
      main: 'Hauptdarstellung',
      secondary: 'Nebendarstellung',
      protectiveEarth: 'Schutzleiter',
      shield: 'Schirm',
      conductor: 'Ader',
    },
    type: {
      L: 'Außenleiter (L)',
      N: 'Neutralleiter (N)',
      PE: 'Schutzleiter (PE)',
      PEN: 'PEN-Leiter',
      DCPlus: 'DC+',
      DCMinus: 'DC−',
      signal: 'Signal',
      other: 'Sonstiges',
      rail: 'auf Hutschiene',
      surface: 'auf Fläche',
      notMounted: 'nicht montiert',
    },
    functionKind: {
      terminal: 'Durchgangsklemme',
      terminalDisconnect: 'Trennklemme',
      terminalPE: 'Schutzleiterklemme',
      terminalN: 'Neutralleiterklemme',
      terminalFuse: 'Sicherungsklemme',
    },
    aspect: { function: 'Anlage (=)', location: 'Ort (+)' },
    lineType: {
      solid: 'durchgezogen',
      dashed: 'gestrichelt',
      dotted: 'gepunktet',
      dashDot: 'strichpunktiert',
      dashDotDot: 'strich-zweipunktiert',
    },
    hAlign: { left: 'links', center: 'zentriert', right: 'rechts' },
    vAlign: { top: 'oben', middle: 'mittig', baseline: 'Grundlinie', bottom: 'unten' },
    font: { standard: 'Standard' },
    orientation: {
      landscape: 'Querformat',
      portrait: 'Hochformat',
      aligned: 'ausgerichtet',
      horizontal: 'waagerecht',
      vertical: 'senkrecht',
    },
    routing: { auto: 'automatisch', manual: 'manuell' },
    defaultRouting: { auto: 'automatisch', manual: 'manuell' },
    numberSource: { auto: 'automatisch', manual: 'manuell', none: 'keine' },
    style: { auto: 'automatisch', dot: 'Punkt', plain: 'ohne Punkt' },
    junctionStyle: { auto: 'automatisch', dot: 'Punkt', plain: 'ohne Punkt' },
    direction: { left: 'links', right: 'rechts', up: 'oben', down: 'unten' },
    unit: { meter: 'Meter', piece: 'Stück' },
    quantityMode: { fixed: 'feste Menge', perCableLength: 'je Meter Kabel' },
    purpose: { endPlate: 'Endplatte', part: 'Bauteil' },
    section: { front: 'vorn', back: 'hinten' },
    signalType: {
      digitalInput: 'Digitaleingang',
      digitalOutput: 'Digitalausgang',
      analogInput: 'Analogeingang',
      analogOutput: 'Analogausgang',
    },
    severity: { error: 'Fehler', warning: 'Warnung', info: 'Hinweis' },
    object: {
      wire: 'Leitung',
      terminal: 'Klemme',
      device: 'Betriebsmittel',
      page: 'Seite',
      cable: 'Kabel',
      potential: 'Potenzial',
      plcChannel: 'SPS-Kanal',
      article: 'Artikel',
      graphicText: 'Text',
    },
    combine: { all: 'alle Bedingungen', any: 'eine Bedingung' },
    status: { open: 'in Arbeit', checked: 'geprüft', released: 'freigegeben' },
    scope: {
      all: 'überall',
      cabinet: 'Schaltschrank',
      terminal: 'Klemme',
      groupMarker: 'Gruppenbeschriftung',
      device: 'Betriebsmittel',
      page: 'Seite',
      potential: 'Potenzial',
      plcChannel: 'SPS-Kanal',
      article: 'Artikel',
      graphicText: 'Text',
      structure: 'Struktur',
      cableType: 'Kabeltyp',
      terminalType: 'Klemmentyp',
      reportTitle: 'Berichtstitel',
      project: 'Projekt',
      projectProperty: 'Projekteigenschaft',
      revision: 'Revision',
      templateText: 'Schriftfeldtext',
      plcModule: 'SPS-Baugruppe',
    },
    dimensions: { overall: 'Gesamtmaße', rails: 'Hutschienen', surfaceItems: 'Einbauten' },
    designationStyle: { repeatPrefix: 'Vorzeichen wiederholt', dotSeparated: 'mit Punkt getrennt' },
    letterCodeScheme: { singleLetter: 'ein Buchstabe', twoLetter: 'zwei Buchstaben' },
    numbering: { fillGaps: 'Lücken füllen', increment: 'fortlaufend' },
    numberingScope: { structure: 'je Struktur', project: 'je Projekt' },
    displayMode: {
      differing: 'abweichende Teile',
      full: 'vollständig',
      productOnly: 'nur Produktteil',
    },
    mode: { perNet: 'je Netz', perWire: 'je Leitung' },
    potentialNets: { potentialName: 'Potenzialname', template: 'nach Muster' },
    contactMirror: { table: 'Tabelle', list: 'Liste', off: 'aus' },
    continuations: { off: 'aus', all: 'alle' },
    potentialConnectors: { off: 'aus', adjacent: 'benachbarte' },
    entryNumbering: { fillGaps: 'Lücken füllen', increment: 'fortlaufend' },
    labelMode: { full: 'vollständig', name: 'nur Name' },
    addressStyle: { iec: 'IEC', german: 'deutsch', international: 'international' },
    potentialWiring: { chain: 'als Kette', asDrawn: 'wie gezeichnet' },
    labelScheme: { letters: 'Buchstaben', numbers: 'Zahlen' },
    layer: {
      graphics: 'Grafik',
      text: 'Texte',
      dimensions: 'Bemaßung',
      frame: 'Rahmen',
      symbols: 'Symbole',
      deviceTexts: 'Betriebsmitteltexte',
      connectionNames: 'Anschlussbezeichnungen',
      wires: 'Leitungen',
      wireLabels: 'Leitungsnummern',
      connectors: 'Verbinder',
      crossReferences: 'Querverweise',
      cables: 'Kabel',
      cabinet: 'Schaltschrank',
      default: 'Standard',
    },
    builtinKey: {
      graphics: 'Grafik',
      text: 'Texte',
      dimensions: 'Bemaßung',
      frame: 'Rahmen',
      symbols: 'Symbole',
      deviceTexts: 'Betriebsmitteltexte',
      connectionNames: 'Anschlussbezeichnungen',
      wires: 'Leitungen',
      wireLabels: 'Leitungsnummern',
      connectors: 'Verbinder',
      crossReferences: 'Querverweise',
      cables: 'Kabel',
      cabinet: 'Schaltschrank',
      default: 'Standard',
    },
    format: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    pageFormat: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    defaultPageFormat: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    defaultPageOrientation: {
      landscape: 'Querformat',
      portrait: 'Hochformat',
      aligned: 'ausgerichtet',
      horizontal: 'waagerecht',
      vertical: 'senkrecht',
    },
    entry: {
      endPlate: 'Endplatte',
      partitionPlate: 'Trennplatte',
      endBracket: 'Endwinkel',
      spacer: 'Leerplatz',
      groupMarker: 'Gruppenbeschriftung',
    },
  },
  en: {
    kind: {
      schematic: 'Schematic',
      cover: 'Cover sheet',
      overview: 'Overview',
      cabinetLayout: 'Cabinet layout',
      singleLine: 'Single-line diagram',
      fluid: 'Fluid power diagram',
      process: 'Process flow diagram',
      terminalStrip: 'Terminal strip',
      connector: 'Connector',
      terminal: 'Terminal',
      pin: 'Pin',
      accessory: 'Accessory',
      wire: 'Wire bridge',
      plugIn: 'Plug-in bridge',
      screw: 'Screw bridge',
      mountingPlate: 'Mounting plate',
      door: 'Door',
      sidePanel: 'Side panel',
      line: 'Line',
      polyline: 'Polyline',
      rectangle: 'Rectangle',
      circle: 'Circle',
      arc: 'Arc',
      text: 'Text',
      dimension: 'Dimension',
      symbol: 'Symbol',
      junction: 'Junction',
      potentialConnector: 'Potential connector',
      continuation: 'Interruption point',
      cableDefinition: 'Cable definition',
      cabinetView: 'Cabinet view',
    },
    accessory: {
      endPlate: 'End plate',
      partitionPlate: 'Partition plate',
      endBracket: 'End bracket',
      spacer: 'Spacer',
      groupMarker: 'Group marker',
    },
    role: {
      main: 'Main representation',
      secondary: 'Secondary representation',
      protectiveEarth: 'Protective earth',
      shield: 'Shield',
      conductor: 'Conductor',
    },
    type: {
      L: 'Line (L)',
      N: 'Neutral (N)',
      PE: 'Protective earth (PE)',
      PEN: 'PEN conductor',
      DCPlus: 'DC+',
      DCMinus: 'DC−',
      signal: 'Signal',
      other: 'Other',
      rail: 'on rail',
      surface: 'on surface',
      notMounted: 'not mounted',
    },
    functionKind: {
      terminal: 'Feed-through terminal',
      terminalDisconnect: 'Disconnect terminal',
      terminalPE: 'PE terminal',
      terminalN: 'N terminal',
      terminalFuse: 'Fuse terminal',
    },
    aspect: { function: 'Function (=)', location: 'Location (+)' },
    lineType: {
      solid: 'solid',
      dashed: 'dashed',
      dotted: 'dotted',
      dashDot: 'dash-dot',
      dashDotDot: 'dash-dot-dot',
    },
    hAlign: { left: 'left', center: 'centred', right: 'right' },
    vAlign: { top: 'top', middle: 'middle', baseline: 'baseline', bottom: 'bottom' },
    font: { standard: 'standard' },
    orientation: {
      landscape: 'landscape',
      portrait: 'portrait',
      aligned: 'aligned',
      horizontal: 'horizontal',
      vertical: 'vertical',
    },
    routing: { auto: 'automatic', manual: 'manual' },
    defaultRouting: { auto: 'automatic', manual: 'manual' },
    numberSource: { auto: 'automatic', manual: 'manual', none: 'none' },
    style: { auto: 'automatic', dot: 'dot', plain: 'no dot' },
    junctionStyle: { auto: 'automatic', dot: 'dot', plain: 'no dot' },
    direction: { left: 'left', right: 'right', up: 'up', down: 'down' },
    unit: { meter: 'metre', piece: 'piece' },
    quantityMode: { fixed: 'fixed quantity', perCableLength: 'per metre of cable' },
    purpose: { endPlate: 'End plate', part: 'Part' },
    section: { front: 'front', back: 'back' },
    signalType: {
      digitalInput: 'Digital input',
      digitalOutput: 'Digital output',
      analogInput: 'Analogue input',
      analogOutput: 'Analogue output',
    },
    severity: { error: 'Error', warning: 'Warning', info: 'Note' },
    object: {
      wire: 'Wire',
      terminal: 'Terminal',
      device: 'Device',
      page: 'Page',
      cable: 'Cable',
      potential: 'Potential',
      plcChannel: 'PLC channel',
      article: 'Article',
      graphicText: 'Text',
    },
    combine: { all: 'all conditions', any: 'any condition' },
    status: { open: 'in progress', checked: 'checked', released: 'released' },
    scope: {
      all: 'everywhere',
      cabinet: 'Cabinet',
      terminal: 'Terminal',
      groupMarker: 'Group marker',
      device: 'Device',
      page: 'Page',
      potential: 'Potential',
      plcChannel: 'PLC channel',
      article: 'Article',
      graphicText: 'Text',
      structure: 'Structure',
      cableType: 'Cable type',
      terminalType: 'Terminal type',
      reportTitle: 'Report title',
      project: 'Project',
      projectProperty: 'Project property',
      revision: 'Revision',
      templateText: 'Title block text',
      plcModule: 'PLC module',
    },
    dimensions: { overall: 'overall', rails: 'rails', surfaceItems: 'mounted items' },
    designationStyle: { repeatPrefix: 'repeated prefix', dotSeparated: 'dot separated' },
    letterCodeScheme: { singleLetter: 'single letter', twoLetter: 'two letters' },
    numbering: { fillGaps: 'fill gaps', increment: 'consecutive' },
    numberingScope: { structure: 'per structure', project: 'per project' },
    displayMode: { differing: 'differing parts', full: 'full', productOnly: 'product part only' },
    mode: { perNet: 'per net', perWire: 'per wire' },
    potentialNets: { potentialName: 'potential name', template: 'by template' },
    contactMirror: { table: 'table', list: 'list', off: 'off' },
    continuations: { off: 'off', all: 'all' },
    potentialConnectors: { off: 'off', adjacent: 'adjacent' },
    entryNumbering: { fillGaps: 'fill gaps', increment: 'consecutive' },
    labelMode: { full: 'full', name: 'name only' },
    addressStyle: { iec: 'IEC', german: 'German', international: 'international' },
    potentialWiring: { chain: 'chained', asDrawn: 'as drawn' },
    labelScheme: { letters: 'letters', numbers: 'numbers' },
    layer: {
      graphics: 'Graphics',
      text: 'Texts',
      dimensions: 'Dimensions',
      frame: 'Frame',
      symbols: 'Symbols',
      deviceTexts: 'Device texts',
      connectionNames: 'Connection names',
      wires: 'Wires',
      wireLabels: 'Wire numbers',
      connectors: 'Connectors',
      crossReferences: 'Cross references',
      cables: 'Cables',
      cabinet: 'Cabinet',
      default: 'Default',
    },
    builtinKey: {
      graphics: 'Graphics',
      text: 'Texts',
      dimensions: 'Dimensions',
      frame: 'Frame',
      symbols: 'Symbols',
      deviceTexts: 'Device texts',
      connectionNames: 'Connection names',
      wires: 'Wires',
      wireLabels: 'Wire numbers',
      connectors: 'Connectors',
      crossReferences: 'Cross references',
      cables: 'Cables',
      cabinet: 'Cabinet',
      default: 'Default',
    },
    format: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    pageFormat: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    defaultPageFormat: { A4: 'A4', A3: 'A3', A2: 'A2', A1: 'A1', A0: 'A0' },
    defaultPageOrientation: {
      landscape: 'landscape',
      portrait: 'portrait',
      aligned: 'aligned',
      horizontal: 'horizontal',
      vertical: 'vertical',
    },
    entry: {
      endPlate: 'End plate',
      partitionPlate: 'Partition plate',
      endBracket: 'End bracket',
      spacer: 'Spacer',
      groupMarker: 'Group marker',
    },
  },
};

const BooleanFields: ReadonlySet<string> = new Set(
  (
    'visible locked printable closed mirrored requiresEndPlate newPagePerGroup enabled ' +
    'autoAssignOnPlace renumberOnPaste numberOnDraw showWireNumbers contactMirrorConnectionNames ' +
    'contactMirrorFreeContacts showMainOnSecondary insertEndBrackets warnDevicesWithoutArticle requireCheck'
  ).split(' '),
);

/** Felder, deren Werte Zahlen sind; nur dort wird das Dezimalzeichen umgesetzt. */
const NumberFields: ReadonlySet<string> = new Set(
  (
    'crossSection defaultCrossSection ratedCrossSection width height radius offset axisOffset gridSize ' +
    'length textHeight depth lineWidth outerWidth outerHeight outerDepth outerDiameter availableDepth ' +
    'profileWidth faceWidth connectionGrid top right bottom left defaultTextHeight minTextHeight ' +
    'fallbackWidth fallbackHeight fallbackTerminalWidth fallbackAccessoryWidth collisionTolerance ' +
    'lengthEndAllowance lengthTransitionAllowance rotation startAngle sweepAngle quantity position ' +
    'start end center origin wireTransition price accessories'
  ).split(' '),
);

/** Felder mit Nutzertexten, in denen ein Datum `JJJJ-MM-TT` als ganzer Wert umgesetzt wird. */
const DateFields: ReadonlySet<string> = new Set(['properties', 'fieldValues', 'value']);

/** Teile, deren Werte core mit ihrer Bezeichnung einleitet (`1: E0.1`). */
const LabelledPart = /^(?:entry|core|channel|busNode|surface|rail|duct)[A-Z]/;

function lookup(language: Language, leaf: string, code: string): string | null {
  const table = Codes[language];
  const codes = Object.hasOwn(table, leaf) ? table[leaf] : undefined;
  if (codes !== undefined && Object.hasOwn(codes, code)) return codes[code] ?? null;
  if (leaf === 'reportKind') {
    const title = reportText(language, `titles.${code}`);
    return title === `titles.${code}` ? null : title;
  }
  if (BooleanFields.has(leaf) && (code === 'true' || code === 'false')) {
    return reportText(language, `values.boolean.${code}`);
  }
  return null;
}

/** `true`, wenn `value` in diesem Feld eine Kennung mit Bezeichnung in beiden Sprachen ist. */
export function isKnownRevisionValue(field: string, value: string): boolean {
  const leaf = revisionFieldLeaf(field);
  return lookup('de', leaf, value) !== null && lookup('en', leaf, value) !== null;
}

/**
 * Text einer Zelle „Vorher“ bzw. „Nachher“. `null` und '' erscheinen als „(leer)“, nicht darstellbare
 * Angaben als „geändert“ (dann bleibt „Vorher“ leer).
 */
export function revisionValueText(
  language: Language,
  field: string,
  value: string | null,
  decimalSeparator: ',' | '.',
): string {
  if (value === null || value === '') return reportText(language, 'values.revisionValue.empty');
  if (value === RevisionChangedValue) return reportText(language, 'values.revisionValue.changed');
  let prefix = '';
  let text = value;
  const labelled = LabelledPart.test(field) ? /^(.*?): (.*)$/s.exec(value) : null;
  if (labelled !== null) {
    const name = labelled[1] ?? '';
    prefix = `${lookup(language, 'accessory', name) ?? name}: `;
    text = labelled[2] ?? '';
  }
  const leaf = revisionFieldLeaf(field);
  const known = lookup(language, leaf, text);
  if (known !== null) return prefix + known;
  if (leaf === 'dimensions' || leaf === 'levelFunctions') {
    const codes = leaf === 'levelFunctions' ? 'functionKind' : leaf;
    return (
      prefix +
      text
        .split(', ')
        .map((code) => lookup(language, codes, code) ?? code)
        .join(', ')
    );
  }
  if (NumberFields.has(leaf)) {
    return prefix + text.replace(/(\d)[.,](?=\d)/g, `$1${decimalSeparator}`);
  }
  if (DateFields.has(leaf)) {
    return (
      prefix +
      text.replace(
        /(^|: )(\d{4}-\d{2}-\d{2})(?=$|;)/g,
        (_, before: string, date: string) => `${before}${formatRevisionDate(date, language)}`,
      )
    );
  }
  return prefix + text;
}

/** Kennzeichen einer Änderung; Einstellungen und mitgelieferte Ebenen haben nur eine Kennung. */
export function revisionDesignationText(
  language: Language,
  subject: string,
  designation: string,
  subjectId?: string,
): string {
  if (subject !== 'project') return designation;
  // Name und Beschreibung des Projekts (core `compareStates`).
  if (subjectId === 'projectInfo') return reportText(language, 'values.revisionValue.projectInfo');
  if (designation === '') return reportText(language, 'values.revisionValue.settings');
  return lookup(language, 'layer', designation) ?? designation;
}
