import { ConnectionDirections, SymbolLimits } from '../contracts/symbol';
import type { EcadResult } from '../contracts/errors';
import {
  ConnectorLimits,
  JunctionStyles,
  PotentialLimits,
  PotentialTypes,
  WireColorPattern,
  WireLimits,
  WireNumberSources,
  WireNumberingModes,
  WireNumberingPotentialModes,
  WireRoutingModes,
  type WireEnd,
} from '../contracts/wiring';
import type { Point } from '../contracts/geometry';
import {
  asRec,
  bool,
  checkKeys,
  fail,
  id,
  int,
  oneOf,
  point,
  str,
  stroke,
  validationResult,
  type Rec,
} from './primitives';

/**
 * Entitätsvalidatoren für Leitungen, Knoten, Verbinder, Potenzialdefinitionen und
 * `ProjectSettings.wires` (ADR 0018/0021). Nur die Entität selbst; Anker-Ziele, Seitengleichheit,
 * Knotenbelegung und Eindeutigkeit prüft `checkWiringReferences` mit Zustand.
 */

const ConnectionIdPattern = new RegExp(SymbolLimits.connectionIdPattern);
const NumberPattern = new RegExp(WireLimits.numberPattern);
const ColorPattern = new RegExp(WireColorPattern);
const ConnectorNamePattern = new RegExp(ConnectorLimits.namePattern);
const PotentialNamePattern = new RegExp(PotentialLimits.namePattern);

const TemplateMaxLength = 64;

/** Aderfarbe: ein Kürzel oder zwei verschiedene Kürzel. */
export function isValidWireColor(v: unknown): v is string {
  if (typeof v !== 'string' || !ColorPattern.test(v)) return false;
  return v.length !== 4 || v.slice(0, 2) !== v.slice(2);
}

export function wireColorOrNull(v: unknown, field: string): void {
  if (v !== null && !isValidWireColor(v)) fail('invalidColor', field);
}

export function crossSectionOrNull(v: unknown, field: string): void {
  if (v !== null) int(v, field, 1, WireLimits.maxCrossSection);
}

export function labelPlacement(v: unknown, field: string): void {
  if (v === null) return;
  const r = asRec(v, field);
  checkKeys(r, ['offset', 'visible'], field);
  point(r['offset'], `${field}.offset`);
  bool(r['visible'], `${field}.visible`);
}

function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

/** Form eines Ankers; liefert ihn typisiert zurück. */
export function checkWireEnd(v: unknown, field: string): WireEnd {
  const r = asRec(v, field);
  const type = oneOf(r['type'], ['connection', 'junction', 'connector', 'free'], `${field}.type`);
  switch (type) {
    case 'connection': {
      checkKeys(r, ['type', 'objectId', 'connectionId'], field);
      id(r['objectId'], `${field}.objectId`);
      const cid = str(r['connectionId'], `${field}.connectionId`, 16, 1);
      if (!ConnectionIdPattern.test(cid)) fail('invalidKey', `${field}.connectionId`);
      break;
    }
    case 'junction':
    case 'connector':
      checkKeys(r, ['type', 'objectId'], field);
      id(r['objectId'], `${field}.objectId`);
      break;
    case 'free':
      checkKeys(r, ['type', 'point'], field);
      point(r['point'], `${field}.point`);
      break;
  }
  return v as WireEnd;
}

/** Gleicher Anker? (lokal, um Zyklen zwischen model und wiring zu vermeiden) */
function sameEnd(a: WireEnd, b: WireEnd): boolean {
  if (a.type === 'free' || b.type === 'free') {
    return a.type === 'free' && b.type === 'free' && samePoint(a.point, b.point);
  }
  if (a.type !== b.type || a.objectId !== b.objectId) return false;
  return a.type !== 'connection' || (b.type === 'connection' && a.connectionId === b.connectionId);
}

/** Art-spezifische Felder einer Leitung (`r` ist bereits auf Basisfelder/Schlüssel geprüft). */
export function checkWireFields(r: Rec, field: string): void {
  const from = checkWireEnd(r['from'], `${field}.from`);
  const to = checkWireEnd(r['to'], `${field}.to`);
  if (sameEnd(from, to)) fail('sameAnchor', `${field}.to`);
  const vs = r['vertices'];
  if (!Array.isArray(vs)) fail('notArray', `${field}.vertices`);
  if (vs.length > WireLimits.maxVertices) fail('tooMany', `${field}.vertices`);
  vs.forEach((p, i) => {
    point(p, `${field}.vertices[${String(i)}]`);
  });
  const vertices = vs as readonly Point[];
  for (let i = 1; i < vertices.length; i++) {
    const a = vertices[i - 1];
    const b = vertices[i];
    if (a !== undefined && b !== undefined && samePoint(a, b)) {
      fail('duplicatePoint', `${field}.vertices[${String(i)}]`);
    }
  }
  // Freie Enden sind feste Punkte: mit dem Nachbarpunkt vergleichbar ohne Zustand.
  const firstV = vertices[0];
  const lastV = vertices[vertices.length - 1];
  if (from.type === 'free' && firstV !== undefined && samePoint(from.point, firstV)) {
    fail('duplicatePoint', `${field}.from.point`);
  }
  if (to.type === 'free' && lastV !== undefined && samePoint(to.point, lastV)) {
    fail('duplicatePoint', `${field}.to.point`);
  }
  oneOf(r['routing'], WireRoutingModes, `${field}.routing`);
  const a = asRec(r['attributes'], `${field}.attributes`);
  checkKeys(a, ['number', 'numberSource', 'crossSection', 'color'], `${field}.attributes`);
  const num = str(a['number'], `${field}.attributes.number`, WireLimits.numberMaxLength);
  if (!NumberPattern.test(num)) fail('invalidText', `${field}.attributes.number`);
  const source = oneOf(a['numberSource'], WireNumberSources, `${field}.attributes.numberSource`);
  if ((source === 'none') !== (num === '')) {
    fail('numberSourceMismatch', `${field}.attributes.numberSource`);
  }
  crossSectionOrNull(a['crossSection'], `${field}.attributes.crossSection`);
  wireColorOrNull(a['color'], `${field}.attributes.color`);
  stroke(r['stroke'], `${field}.stroke`);
  labelPlacement(r['label'], `${field}.label`);
}

export function checkJunctionFields(r: Rec, field: string): void {
  point(r['position'], `${field}.position`);
  oneOf(r['style'], JunctionStyles, `${field}.style`);
}

export function checkPotentialConnectorFields(r: Rec, field: string): void {
  point(r['position'], `${field}.position`);
  id(r['potentialId'], `${field}.potentialId`);
  oneOf(r['direction'], ConnectionDirections, `${field}.direction`);
  labelPlacement(r['label'], `${field}.label`);
}

export function checkContinuationFields(r: Rec, field: string): void {
  point(r['position'], `${field}.position`);
  const name = str(r['name'], `${field}.name`, ConnectorLimits.nameMaxLength, 1);
  if (!ConnectorNamePattern.test(name)) fail('invalidName', `${field}.name`);
  oneOf(r['direction'], ConnectionDirections, `${field}.direction`);
  labelPlacement(r['label'], `${field}.label`);
}

/** Entität `potential`. */
export function checkPotential(value: unknown, field = 'potential'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'name', 'type', 'voltage', 'description', 'defaultColor', 'defaultCrossSection'],
    field,
  );
  id(r['id'], `${field}.id`);
  const name = str(r['name'], `${field}.name`, PotentialLimits.nameMaxLength, 1);
  if (!PotentialNamePattern.test(name)) fail('invalidName', `${field}.name`);
  oneOf(r['type'], PotentialTypes, `${field}.type`);
  str(r['voltage'], `${field}.voltage`, PotentialLimits.voltageMaxLength);
  str(r['description'], `${field}.description`, PotentialLimits.descriptionMaxLength);
  wireColorOrNull(r['defaultColor'], `${field}.defaultColor`);
  crossSectionOrNull(r['defaultCrossSection'], `${field}.defaultCrossSection`);
}

export function validatePotential(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkPotential(value);
  });
}

/** `ProjectSettings.wires` (ab Migration 4). Die Vorlage prüft hier nur Länge und `{counter}`. */
export function checkWireSettings(value: unknown, field = 'wires'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'numbering',
      'defaultCrossSection',
      'defaultColor',
      'junctionStyle',
      'defaultRouting',
      'showWireNumbers',
    ],
    field,
  );
  const n = asRec(r['numbering'], `${field}.numbering`);
  checkKeys(
    n,
    ['mode', 'template', 'counterStart', 'counterDigits', 'potentialNets', 'numberOnDraw'],
    `${field}.numbering`,
  );
  oneOf(n['mode'], WireNumberingModes, `${field}.numbering.mode`);
  const template = str(n['template'], `${field}.numbering.template`, TemplateMaxLength, 1);
  if (!template.includes('{counter}')) fail('invalidText', `${field}.numbering.template`);
  int(n['counterStart'], `${field}.numbering.counterStart`, 0, 999_999);
  int(n['counterDigits'], `${field}.numbering.counterDigits`, 0, 6);
  oneOf(n['potentialNets'], WireNumberingPotentialModes, `${field}.numbering.potentialNets`);
  bool(n['numberOnDraw'], `${field}.numbering.numberOnDraw`);
  crossSectionOrNull(r['defaultCrossSection'], `${field}.defaultCrossSection`);
  wireColorOrNull(r['defaultColor'], `${field}.defaultColor`);
  oneOf(r['junctionStyle'], JunctionStyles, `${field}.junctionStyle`);
  oneOf(r['defaultRouting'], WireRoutingModes, `${field}.defaultRouting`);
  bool(r['showWireNumbers'], `${field}.showWireNumbers`);
}
