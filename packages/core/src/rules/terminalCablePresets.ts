import type { CableTypeCore, CableTypePreset } from '../contracts/cables';
import type { TerminalTypePreset } from '../contracts/terminals';
import type { CrossSection, WireColor } from '../contracts/wiring';
import { formatCrossSectionNumber } from './cableRules';

/**
 * Vorlagen für Klemmen- und Kabeltypen (ADR 0028, 0029). Eigene, herstellerneutrale Bezeichnungen und
 * typische, gerundete Maße – KEINE Artikeldaten. Breiten in 1/100 mm sind übliche Rastermaße von
 * Reihenklemmen (HINWEIS: je Baureihe verschieden, nur als Startwert gedacht). Farben als IEC-60757-Kürzel.
 * Die UI bietet die Vorlagen an; „Neu“ legt keine Typen an.
 */

const terminal = (
  name: string,
  description: string,
  functionKind: TerminalTypePreset['functionKind'],
  levelCount: number,
  ratedCrossSection: CrossSection,
  width: number,
  color: WireColor,
): TerminalTypePreset =>
  Object.freeze({
    name,
    description,
    functionKind,
    levelCount,
    ratedCrossSection,
    width,
    color,
    // Reihenklemmen sind üblicherweise an einer Seite offen und brauchen am Gruppenende eine Endplatte.
    requiresEndPlate: true,
  });

/**
 * Klemmentyp-Vorlagen. Die ersten sechs sind die Typen des Beispielprojekts „Förderband“ (docs/plans/M5.md).
 * HINWEIS 3-Stock-Initiatorklemme: Bei vielen Bauformen ist eine Ebene als Schutzleiterebene ausgeführt;
 * die Vorlage nennt trotzdem nur `terminal`. Wer die Ebene unterscheiden will, setzt `levelFunctions` am Typ.
 */
export const TerminalTypePresets: readonly TerminalTypePreset[] = Object.freeze([
  terminal(
    'Durchgangsklemme 4 mm²',
    'Reihenklemme, ein Anschluss je Seite',
    'terminal',
    1,
    4000,
    620,
    'GY',
  ),
  terminal(
    'N-Trennklemme 4 mm²',
    'Neutralleiterklemme mit Trennstelle',
    'terminalN',
    1,
    4000,
    620,
    'BU',
  ),
  terminal(
    'Schutzleiterklemme 4 mm²',
    'Kontakt zur Tragschiene',
    'terminalPE',
    1,
    4000,
    620,
    'GNYE',
  ),
  terminal(
    'Durchgangsklemme 2,5 mm²',
    'Reihenklemme, ein Anschluss je Seite',
    'terminal',
    1,
    2500,
    520,
    'GY',
  ),
  terminal(
    'Schutzleiterklemme 2,5 mm²',
    'Kontakt zur Tragschiene',
    'terminalPE',
    1,
    2500,
    520,
    'GNYE',
  ),
  terminal(
    'Doppelstockklemme 2,5 mm²',
    'Zwei gegeneinander isolierte Ebenen',
    'terminal',
    2,
    2500,
    520,
    'GY',
  ),
  terminal(
    'Durchgangsklemme 6 mm²',
    'Reihenklemme, ein Anschluss je Seite',
    'terminal',
    1,
    6000,
    820,
    'GY',
  ),
  terminal(
    'Schutzleiterklemme 6 mm²',
    'Kontakt zur Tragschiene',
    'terminalPE',
    1,
    6000,
    820,
    'GNYE',
  ),
  terminal(
    'Trennklemme 2,5 mm²',
    'Klemme mit Längstrennstelle',
    'terminalDisconnect',
    1,
    2500,
    520,
    'OG',
  ),
  terminal(
    'Sicherungsklemme 4 mm²',
    'Für Feinsicherung 5 × 20 mm',
    'terminalFuse',
    1,
    4000,
    820,
    'BK',
  ),
  terminal(
    '3-Stock-Initiatorklemme 2,5 mm²',
    'Drei Ebenen für Sensoranschluss (+, −, Signal)',
    'terminal',
    3,
    2500,
    520,
    'GY',
  ),
]);

// ---------------------------------------------------------------------------
// Kabeltypen
// ---------------------------------------------------------------------------

const core = (
  designation: string,
  color: WireColor | null,
  crossSection: CrossSection | null,
  role: CableTypeCore['role'] = 'conductor',
): CableTypeCore => Object.freeze({ designation, color, crossSection, role });

const pe = (cs: CrossSection): CableTypeCore => core('GNYE', 'GNYE', cs, 'protectiveEarth');
const shield = (): CableTypeCore => core('SH', null, null, 'shield');

/** Farbige Adern (Farbe = Bezeichnung). */
const colored = (colors: readonly WireColor[], cs: CrossSection): CableTypeCore[] =>
  colors.map((c) => core(c, c, cs));

/** Nummerierte schwarze Adern `1..n`. */
const numbered = (n: number, cs: CrossSection): CableTypeCore[] =>
  Array.from({ length: n }, (_, i) => core(String(i + 1), 'BK', cs));

const cableType = (
  name: string,
  description: string,
  cores: readonly CableTypeCore[],
): CableTypePreset =>
  Object.freeze({
    name,
    description,
    cores: Object.freeze([...cores]),
    outerDiameter: null,
    voltageRating: '',
  });

const cs = (v: CrossSection): string => formatCrossSectionNumber(v, ',');

/**
 * Verbreitete Farbfolge mehradriger flexibler Leitungen (eigene Zusammenstellung, HINWEIS: Reihenfolge
 * der Außenleiter kann je Ausführung abweichen): 2 Adern BN/BU, 3 mit PE BN/BU/GNYE, 4 mit PE
 * BN/BK/GY/GNYE, 5 mit PE BN/BK/GY/BU/GNYE. Ab 7 Adern: schwarze, nummerierte Adern und GNYE.
 */
const connectionCables = (crossSection: CrossSection): CableTypePreset[] => [
  cableType(
    `Anschlussleitung 2x${cs(crossSection)}`,
    'Farbige Adern',
    colored(['BN', 'BU'], crossSection),
  ),
  cableType(`Anschlussleitung 3G${cs(crossSection)}`, 'Farbige Adern mit Schutzleiter', [
    ...colored(['BN', 'BU'], crossSection),
    pe(crossSection),
  ]),
  cableType(`Anschlussleitung 4G${cs(crossSection)}`, 'Farbige Adern mit Schutzleiter', [
    ...colored(['BN', 'BK', 'GY'], crossSection),
    pe(crossSection),
  ]),
  cableType(`Anschlussleitung 5G${cs(crossSection)}`, 'Farbige Adern mit Schutzleiter', [
    ...colored(['BN', 'BK', 'GY', 'BU'], crossSection),
    pe(crossSection),
  ]),
  cableType(`Steuerleitung 7G${cs(crossSection)}`, 'Nummerierte Adern mit Schutzleiter', [
    ...numbered(6, crossSection),
    pe(crossSection),
  ]),
  cableType(`Steuerleitung 12G${cs(crossSection)}`, 'Nummerierte Adern mit Schutzleiter', [
    ...numbered(11, crossSection),
    pe(crossSection),
  ]),
];

/**
 * Kabeltyp-Vorlagen. Enthält die drei Typen des Beispielprojekts „Förderband“ (`Motorleitung 4G1,5`,
 * `Steuerleitung 4x0,75 geschirmt`, `Sensorleitung 3x0,34`). Sensorleitungen mit der verbreiteten
 * Aderfolge für Sensor-Steckverbinder (BN +, BU −, BK Signal, WH zweites Signal).
 */
export const CableTypePresets: readonly CableTypePreset[] = Object.freeze([
  ...connectionCables(750),
  ...connectionCables(1500),
  ...connectionCables(2500),
  cableType('Motorleitung 4G1,5', 'Nummerierte Adern mit Schutzleiter', [
    ...numbered(3, 1500),
    pe(1500),
  ]),
  cableType('Motorleitung 4G2,5', 'Nummerierte Adern mit Schutzleiter', [
    ...numbered(3, 2500),
    pe(2500),
  ]),
  cableType('Steuerleitung 4x0,75 geschirmt', 'Nummerierte Adern, Gesamtschirm', [
    ...numbered(4, 750),
    shield(),
  ]),
  cableType('Steuerleitung 7G0,75 geschirmt', 'Nummerierte Adern mit Schutzleiter, Gesamtschirm', [
    ...numbered(6, 750),
    pe(750),
    shield(),
  ]),
  cableType('Sensorleitung 3x0,34', 'Sensoranschluss dreiadrig', colored(['BN', 'BU', 'BK'], 340)),
  cableType(
    'Sensorleitung 4x0,34',
    'Sensoranschluss vieradrig',
    colored(['BN', 'WH', 'BU', 'BK'], 340),
  ),
]);
