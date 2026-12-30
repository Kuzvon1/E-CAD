import { checkEmbeddedImages, checkImageRef } from '../images/files';
import { templateImageRefs } from '../images/refs';
import { ImageLimits } from '../contracts/images';
import {
  BuiltinIds,
  BuiltinLayerKeys,
  DesignationStyles,
  DimensionOrientations,
  FontKeys,
  LayerLimits,
  LineTypes,
  PageFormatIds,
  PageKinds,
  PageLimits,
  PageObjectLimits,
  PageOrientations,
  PropertyLimits,
  StructureAspects,
  StructureLimits,
  TextHAligns,
  TextVAligns,
} from '../contracts/document';
import {
  DesignationDisplayModes,
  DesignationNumberings,
  DesignationNumberingScopes,
  DeviceLimits,
  DeviceRoles,
  LetterCodeSchemes,
} from '../contracts/device';
import { SymbolLimits, SymbolRotations, SymbolTextSlotKeyPattern } from '../contracts/symbol';
import { CoordLimits, Units } from '../contracts/geometry';
import { CrossReferenceLimits, CrossReferencePlacementKeys } from '../contracts/crossReference';
import {
  TitleBlockFormat,
  TitleBlockLimits,
  type TitleBlockTemplateFile,
} from '../contracts/titleBlock';
import { runTolerantCheck, type ExchangeFileOptions, type TolerantResult } from './loadTolerance';
import type { EcadResult } from '../contracts/errors';
import { ecadError, err, ok } from '../result';
import {
  IdPattern,
  ValidationFailure,
  angle,
  asRec,
  type Rec,
  bool,
  checkKeys,
  color,
  colorOrNull,
  fail,
  id,
  idOrNull,
  int,
  invalidChange,
  length,
  lineWidth,
  maxSpan,
  oneOf,
  point,
  str,
  stroke,
  validationResult,
} from './primitives';
import {
  checkLanguageSettings,
  checkRevisionSettings,
  checkRuleCheckSettings,
} from './qualitySettings';
import {
  checkContinuationFields,
  checkJunctionFields,
  checkPotentialConnectorFields,
  checkWireFields,
  checkWireSettings,
} from './wiringValidate';
import { checkCrossReferenceSettings } from './crossReferenceSettings';
import { checkArticleSettings } from './articleValidate';
import { checkChannelAssignmentsShape, checkPlcSettings } from './plcValidate';
import { checkCabinetSettings, checkCabinetViewFields } from './cabinetValidate';
import {
  checkCableDefinitionFields,
  checkReportSettings,
  checkStripAssignmentsShape,
  checkTerminalSettings,
} from './terminalCableValidate';

export { IdPattern, ValidationFailure, invalidChange, validationResult };

/**
 * Validatoren für Dokumententitäten (Wertebereiche, Ganzzahligkeit, Enums, Limits). Sie prüfen nur
 * die Entität selbst; Referenzen und Eindeutigkeit prüft `validateChangeSet`/`createDocumentState`.
 * Fehler: `INVALID_DOCUMENT_CHANGE` mit `params.reason` (maschinenlesbar) und `params.field`.
 */

const StructureCodePattern = new RegExp(StructureLimits.codePattern);
const PageFieldKeyPattern = new RegExp(PageLimits.fieldKeyPattern);
const PropertyKeyPattern = new RegExp(PropertyLimits.keyPattern);
const ConnectionIdPattern = new RegExp(SymbolLimits.connectionIdPattern);
const SlotKeyPattern = new RegExp(SymbolTextSlotKeyPattern);

// --- Entitäten -----------------------------------------------------------------------------------

const GridMin = 10;
const GridMax = 5_000;

export function validateSettings(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkSettings(value);
  });
}
export function checkSettings(value: unknown, field = 'settings'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'designationStyle',
      'defaultPageFormat',
      'defaultPageOrientation',
      'defaultTemplateId',
      'gridSize',
      'defaultTextHeight',
      'designation',
      'wires',
      'crossReferences',
      'terminals',
      'reports',
      'articles',
      'plc',
      'cabinet',
      'ruleCheck',
      'revisions',
      'languages',
    ],
    field,
  );
  oneOf(r['designationStyle'], DesignationStyles, `${field}.designationStyle`);
  oneOf(r['defaultPageFormat'], PageFormatIds, `${field}.defaultPageFormat`);
  oneOf(r['defaultPageOrientation'], PageOrientations, `${field}.defaultPageOrientation`);
  idOrNull(r['defaultTemplateId'], `${field}.defaultTemplateId`);
  int(r['gridSize'], `${field}.gridSize`, GridMin, GridMax);
  int(
    r['defaultTextHeight'],
    `${field}.defaultTextHeight`,
    PageObjectLimits.minTextHeight,
    PageObjectLimits.maxTextHeight,
  );
  checkDesignationSettings(r['designation'], `${field}.designation`);
  checkWireSettings(r['wires'], `${field}.wires`);
  checkCrossReferenceSettings(r['crossReferences'], `${field}.crossReferences`);
  checkTerminalSettings(r['terminals'], `${field}.terminals`);
  checkReportSettings(r['reports'], `${field}.reports`);
  checkArticleSettings(r['articles'], `${field}.articles`);
  checkPlcSettings(r['plc'], `${field}.plc`);
  checkCabinetSettings(r['cabinet'], `${field}.cabinet`);
  checkRuleCheckSettings(r['ruleCheck'], `${field}.ruleCheck`);
  checkRevisionSettings(r['revisions'], `${field}.revisions`);
  checkLanguageSettings(r['languages'], `${field}.languages`);
}

/** Kennzeichen-Einstellungen (`ProjectSettings.designation`, ab Migration 3). */
export function checkDesignationSettings(value: unknown, field = 'designation'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'letterCodeScheme',
      'numbering',
      'numberingScope',
      'displayMode',
      'autoAssignOnPlace',
      'renumberOnPaste',
    ],
    field,
  );
  oneOf(r['letterCodeScheme'], LetterCodeSchemes, `${field}.letterCodeScheme`);
  oneOf(r['numbering'], DesignationNumberings, `${field}.numbering`);
  oneOf(r['numberingScope'], DesignationNumberingScopes, `${field}.numberingScope`);
  oneOf(r['displayMode'], DesignationDisplayModes, `${field}.displayMode`);
  bool(r['autoAssignOnPlace'], `${field}.autoAssignOnPlace`);
  bool(r['renumberOnPaste'], `${field}.renumberOnPaste`);
}

export function validateProperty(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkProperty(value);
  });
}
export function checkProperty(value: unknown, field = 'property'): void {
  const r = asRec(value, field);
  checkKeys(r, ['key', 'value'], field);
  const key = str(r['key'], `${field}.key`, 40, 1);
  if (!PropertyKeyPattern.test(key)) fail('invalidKey', `${field}.key`);
  str(r['value'], `${field}.value`, PropertyLimits.valueMaxLength);
}

export function validateStructureNode(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkStructureNode(value);
  });
}
export function checkStructureNode(value: unknown, field = 'structureNode'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'aspect', 'parentId', 'code', 'description', 'sortOrder'], field);
  const nodeId = id(r['id'], `${field}.id`);
  oneOf(r['aspect'], StructureAspects, `${field}.aspect`);
  const parent = idOrNull(r['parentId'], `${field}.parentId`);
  if (parent === nodeId) fail('selfReference', `${field}.parentId`);
  const code = str(r['code'], `${field}.code`, StructureLimits.codeMaxLength, 1);
  if (!StructureCodePattern.test(code)) fail('invalidCode', `${field}.code`);
  str(r['description'], `${field}.description`, StructureLimits.descriptionMaxLength);
  int(r['sortOrder'], `${field}.sortOrder`, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
}

export function validateLayer(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkLayer(value);
  });
}
export function checkLayer(value: unknown, field = 'layer'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'name',
      'builtinKey',
      'color',
      'lineWidth',
      'lineType',
      'visible',
      'locked',
      'printable',
      'sortOrder',
    ],
    field,
  );
  const layerId = id(r['id'], `${field}.id`);
  str(r['name'], `${field}.name`, LayerLimits.nameMaxLength);
  const key = r['builtinKey'];
  if (key !== null) {
    const k = oneOf(key, BuiltinLayerKeys, `${field}.builtinKey`);
    if (BuiltinIds.layers[k] !== layerId) fail('builtinIdMismatch', `${field}.id`);
  }
  color(r['color'], `${field}.color`);
  lineWidth(r['lineWidth'], `${field}.lineWidth`);
  oneOf(r['lineType'], LineTypes, `${field}.lineType`);
  bool(r['visible'], `${field}.visible`);
  bool(r['locked'], `${field}.locked`);
  bool(r['printable'], `${field}.printable`);
  int(r['sortOrder'], `${field}.sortOrder`, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
}

export function validatePage(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkPage(value);
  });
}
export function checkPage(value: unknown, field = 'page'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'kind',
      'functionNodeId',
      'locationNodeId',
      'number',
      'title',
      'format',
      'orientation',
      'templateId',
      'gridSize',
      'fieldValues',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  oneOf(r['kind'], PageKinds, `${field}.kind`);
  idOrNull(r['functionNodeId'], `${field}.functionNodeId`);
  idOrNull(r['locationNodeId'], `${field}.locationNodeId`);
  int(r['number'], `${field}.number`, 1, PageLimits.maxNumber);
  str(r['title'], `${field}.title`, PageLimits.titleMaxLength);
  oneOf(r['format'], PageFormatIds, `${field}.format`);
  oneOf(r['orientation'], PageOrientations, `${field}.orientation`);
  idOrNull(r['templateId'], `${field}.templateId`);
  if (r['gridSize'] !== null) int(r['gridSize'], `${field}.gridSize`, GridMin, GridMax);
  const fv = asRec(r['fieldValues'], `${field}.fieldValues`);
  const keys = Object.keys(fv);
  if (keys.length > PageLimits.maxFieldValues) fail('tooMany', `${field}.fieldValues`);
  for (const k of keys) {
    if (!PageFieldKeyPattern.test(k)) fail('invalidKey', `${field}.fieldValues.${k}`);
    str(fv[k], `${field}.fieldValues.${k}`, PageLimits.fieldValueMaxLength);
  }
}

const BASE_KEYS = ['id', 'pageId', 'layerId', 'z', 'kind'] as const;

export function validatePageObject(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkPageObject(value);
  });
}
export function checkPageObject(value: unknown, field = 'pageObject'): void {
  const r = asRec(value, field);
  const kind = r['kind'];
  const base = (extra: readonly string[]): void => {
    checkKeys(r, [...BASE_KEYS, ...extra], field);
    id(r['id'], `${field}.id`);
    id(r['pageId'], `${field}.pageId`);
    id(r['layerId'], `${field}.layerId`);
    int(r['z'], `${field}.z`, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  };
  switch (kind) {
    case 'cabinetView':
      base(['surfaceId', 'position', 'scale', 'dimensions']);
      checkCabinetViewFields(r, field);
      break;
    case 'line':
      base(['start', 'end', 'stroke']);
      point(r['start'], `${field}.start`);
      point(r['end'], `${field}.end`);
      stroke(r['stroke'], `${field}.stroke`);
      break;
    case 'polyline': {
      base(['points', 'closed', 'stroke', 'fill']);
      const pts = r['points'];
      if (!Array.isArray(pts)) fail('notArray', `${field}.points`);
      if (pts.length < 2) fail('tooFewPoints', `${field}.points`);
      if (pts.length > PageObjectLimits.maxPolylinePoints) fail('tooMany', `${field}.points`);
      pts.forEach((p, i) => {
        point(p, `${field}.points[${String(i)}]`);
      });
      const closed = bool(r['closed'], `${field}.closed`);
      stroke(r['stroke'], `${field}.stroke`);
      const fill = colorOrNull(r['fill'], `${field}.fill`);
      if (fill !== null && !closed) fail('fillRequiresClosed', `${field}.fill`);
      break;
    }
    case 'rectangle': {
      base(['origin', 'width', 'height', 'stroke', 'fill']);
      point(r['origin'], `${field}.origin`);
      const w = length(r['width'], `${field}.width`);
      const h = length(r['height'], `${field}.height`);
      const o = r['origin'] as { x: number; y: number };
      if (o.x + w > CoordLimits.max || o.y + h > CoordLimits.max)
        fail('outOfRange', `${field}.width`);
      stroke(r['stroke'], `${field}.stroke`);
      colorOrNull(r['fill'], `${field}.fill`);
      break;
    }
    case 'image':
      base(['origin', 'width', 'height', 'quarterTurns', 'mirrored', 'image']);
      checkImagePlacement(r, field);
      break;
    case 'circle':
      base(['center', 'radius', 'stroke', 'fill']);
      point(r['center'], `${field}.center`);
      length(r['radius'], `${field}.radius`);
      stroke(r['stroke'], `${field}.stroke`);
      colorOrNull(r['fill'], `${field}.fill`);
      break;
    case 'arc': {
      base(['center', 'radius', 'startAngle', 'sweepAngle', 'stroke']);
      point(r['center'], `${field}.center`);
      length(r['radius'], `${field}.radius`);
      angle(r['startAngle'], `${field}.startAngle`);
      const sweep = int(
        r['sweepAngle'],
        `${field}.sweepAngle`,
        -(Units.fullCircle - 1),
        Units.fullCircle - 1,
      );
      if (sweep === 0) fail('zeroSweep', `${field}.sweepAngle`);
      stroke(r['stroke'], `${field}.stroke`);
      break;
    }
    case 'text':
      base(['position', 'content', 'height', 'rotation', 'hAlign', 'vAlign', 'font', 'color']);
      point(r['position'], `${field}.position`);
      str(r['content'], `${field}.content`, PageObjectLimits.maxTextLength, 1);
      int(
        r['height'],
        `${field}.height`,
        PageObjectLimits.minTextHeight,
        PageObjectLimits.maxTextHeight,
      );
      angle(r['rotation'], `${field}.rotation`);
      oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
      oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
      oneOf(r['font'], FontKeys, `${field}.font`);
      colorOrNull(r['color'], `${field}.color`);
      break;
    case 'dimension':
      base([
        'start',
        'end',
        'orientation',
        'offset',
        'decimals',
        'textOverride',
        'textHeight',
        'stroke',
      ]);
      point(r['start'], `${field}.start`);
      point(r['end'], `${field}.end`);
      oneOf(r['orientation'], DimensionOrientations, `${field}.orientation`);
      int(r['offset'], `${field}.offset`, -maxSpan, maxSpan);
      int(r['decimals'], `${field}.decimals`, 0, 2);
      if (r['textOverride'] !== null) str(r['textOverride'], `${field}.textOverride`, 200);
      int(
        r['textHeight'],
        `${field}.textHeight`,
        PageObjectLimits.minTextHeight,
        PageObjectLimits.maxTextHeight,
      );
      stroke(r['stroke'], `${field}.stroke`);
      break;
    case 'symbol': {
      base([
        'symbolId',
        'deviceId',
        'role',
        'position',
        'rotation',
        'mirrored',
        'connectionNames',
        'textPlacements',
        // M5: optional, fehlt = keine Leistenzuordnung (`undefined` zählt wie „fehlt“)
        ...(r['stripAssignments'] === undefined ? [] : ['stripAssignments']),
        // M7: optional, fehlt = keine Kanalzuordnung
        ...(r['channelAssignments'] === undefined ? [] : ['channelAssignments']),
      ]);
      if (r['channelAssignments'] !== undefined) {
        checkChannelAssignmentsShape(r['channelAssignments'], `${field}.channelAssignments`);
      }
      if (r['stripAssignments'] !== undefined) {
        checkStripAssignmentsShape(r['stripAssignments'], `${field}.stripAssignments`);
      }
      id(r['symbolId'], `${field}.symbolId`);
      idOrNull(r['deviceId'], `${field}.deviceId`);
      oneOf(r['role'], DeviceRoles, `${field}.role`);
      point(r['position'], `${field}.position`);
      checkSymbolRotation(r['rotation'], `${field}.rotation`);
      bool(r['mirrored'], `${field}.mirrored`);
      const names = asRec(r['connectionNames'], `${field}.connectionNames`);
      const nameKeys = Object.keys(names);
      if (nameKeys.length > SymbolLimits.maxConnections)
        fail('tooMany', `${field}.connectionNames`);
      for (const k of nameKeys) {
        if (!ConnectionIdPattern.test(k)) fail('invalidKey', `${field}.connectionNames.${k}`);
        str(names[k], `${field}.connectionNames.${k}`, SymbolLimits.connectionNameMaxLength);
      }
      const placements = asRec(r['textPlacements'], `${field}.textPlacements`);
      const placementKeys = Object.keys(placements);
      // Platzhalter des Symbols plus die reservierten Querverweis-Schlüssel (ADR 0026/0027)
      const maxPlacements =
        SymbolLimits.maxTextSlots + Object.keys(CrossReferencePlacementKeys).length;
      if (placementKeys.length > maxPlacements) fail('tooMany', `${field}.textPlacements`);
      for (const k of placementKeys) {
        const at = `${field}.textPlacements.${k}`;
        if (!SlotKeyPattern.test(k)) fail('invalidKey', at);
        const p = asRec(placements[k], at);
        checkKeys(p, ['offset', 'visible'], at);
        point(p['offset'], `${at}.offset`);
        bool(p['visible'], `${at}.visible`);
      }
      break;
    }
    case 'wire':
      base([
        'from',
        'to',
        'vertices',
        'routing',
        'attributes',
        'stroke',
        'label',
        // M5: optional, fehlt = keine Kabelader
        ...(r['cableCoreId'] === undefined ? [] : ['cableCoreId']),
      ]);
      checkWireFields(r, field);
      if (r['cableCoreId'] !== undefined) id(r['cableCoreId'], `${field}.cableCoreId`);
      break;
    case 'junction':
      base(['position', 'style']);
      checkJunctionFields(r, field);
      break;
    case 'potentialConnector':
      base(['position', 'potentialId', 'direction', 'label']);
      checkPotentialConnectorFields(r, field);
      break;
    case 'continuation':
      base(['position', 'name', 'direction', 'label']);
      checkContinuationFields(r, field);
      break;
    case 'cableDefinition':
      base(['deviceId', 'start', 'end', 'label']);
      checkCableDefinitionFields(r, field);
      break;
    default:
      fail('invalidEnum', `${field}.kind`);
  }
}

function checkSymbolRotation(v: unknown, field: string): void {
  if (typeof v !== 'number' || !(SymbolRotations as readonly number[]).includes(v)) {
    fail('invalidEnum', field);
  }
}

// --- Betriebsmittel ------------------------------------------------------------------------------

const ProductCodePattern = new RegExp(DeviceLimits.productCodePattern);
const DevicePropertyKeyPattern = new RegExp(DeviceLimits.propertyKeyPattern);

export function validateDevice(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkDevice(value);
  });
}
export function checkDevice(value: unknown, field = 'device'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'functionNodeId', 'locationNodeId', 'productCode', 'description', 'properties'],
    field,
  );
  id(r['id'], `${field}.id`);
  idOrNull(r['functionNodeId'], `${field}.functionNodeId`);
  idOrNull(r['locationNodeId'], `${field}.locationNodeId`);
  const code = str(r['productCode'], `${field}.productCode`, DeviceLimits.productCodeMaxLength);
  if (!ProductCodePattern.test(code)) fail('invalidCode', `${field}.productCode`);
  str(r['description'], `${field}.description`, DeviceLimits.descriptionMaxLength);
  const props = asRec(r['properties'], `${field}.properties`);
  const keys = Object.keys(props);
  if (keys.length > DeviceLimits.maxProperties) fail('tooMany', `${field}.properties`);
  for (const k of keys) {
    if (!DevicePropertyKeyPattern.test(k)) fail('invalidKey', `${field}.properties.${k}`);
    str(props[k], `${field}.properties.${k}`, DeviceLimits.propertyValueMaxLength);
  }
}

/** Lage und Verweis eines Bilds (Seitenobjekt und Vorlagengrafik, M15). */
function checkImagePlacement(r: Rec, field: string): void {
  point(r['origin'], `${field}.origin`);
  const o = r['origin'] as { x: number; y: number };
  for (const [key, start] of [
    ['width', o.x],
    ['height', o.y],
  ] as const) {
    const size = int(r[key], `${field}.${key}`, ImageLimits.minEdge, CoordLimits.max);
    if (start + size > CoordLimits.max) fail('outOfRange', `${field}.${key}`);
  }
  int(r['quarterTurns'], `${field}.quarterTurns`, 0, 3);
  bool(r['mirrored'], `${field}.mirrored`);
  checkImageRef(r['image'], `${field}.image`);
}

// --- Schriftfeld-Vorlage -------------------------------------------------------------------------

function checkTemplateGraphic(v: unknown, field: string): void {
  const r = asRec(v, field);
  switch (r['kind']) {
    case 'line':
      checkKeys(r, ['kind', 'start', 'end', 'width', 'lineType'], field);
      point(r['start'], `${field}.start`);
      point(r['end'], `${field}.end`);
      lineWidth(r['width'], `${field}.width`);
      oneOf(r['lineType'], LineTypes, `${field}.lineType`);
      break;
    case 'rectangle':
      checkKeys(r, ['kind', 'origin', 'width', 'height', 'lineWidth', 'fill'], field);
      point(r['origin'], `${field}.origin`);
      length(r['width'], `${field}.width`);
      length(r['height'], `${field}.height`);
      lineWidth(r['lineWidth'], `${field}.lineWidth`);
      colorOrNull(r['fill'], `${field}.fill`);
      break;
    case 'text':
      checkKeys(
        r,
        [
          'kind',
          'position',
          'content',
          'labelKey',
          'height',
          'rotation',
          'hAlign',
          'vAlign',
          'font',
        ],
        field,
      );
      point(r['position'], `${field}.position`);
      str(r['content'], `${field}.content`, PageObjectLimits.maxTextLength);
      if (r['labelKey'] !== null) str(r['labelKey'], `${field}.labelKey`, 200, 1);
      int(
        r['height'],
        `${field}.height`,
        PageObjectLimits.minTextHeight,
        PageObjectLimits.maxTextHeight,
      );
      angle(r['rotation'], `${field}.rotation`);
      oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
      oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
      oneOf(r['font'], FontKeys, `${field}.font`);
      break;
    case 'image':
      checkKeys(
        r,
        ['kind', 'origin', 'width', 'height', 'quarterTurns', 'mirrored', 'image'],
        field,
      );
      checkImagePlacement(r, field);
      break;
    default:
      fail('invalidEnum', `${field}.kind`);
  }
}

function checkTemplateField(v: unknown, field: string): string {
  const r = asRec(v, field);
  checkKeys(
    r,
    ['key', 'source', 'position', 'height', 'hAlign', 'vAlign', 'font', 'maxWidth'],
    field,
  );
  const key = str(r['key'], `${field}.key`, 40, 1);
  // Unbekannte Quellen sind erlaubt (Vorlage bleibt ladbar, Feld bleibt leer).
  str(r['source'], `${field}.source`, 200, 1);
  point(r['position'], `${field}.position`);
  int(
    r['height'],
    `${field}.height`,
    PageObjectLimits.minTextHeight,
    PageObjectLimits.maxTextHeight,
  );
  oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
  oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
  oneOf(r['font'], FontKeys, `${field}.font`);
  if (r['maxWidth'] !== null) length(r['maxWidth'], `${field}.maxWidth`);
  return key;
}

const MarginMax = 100_000;
/**
 * Kleinstes unterstütztes Blatt ist A4 hoch (210 x 297 mm). Damit der Rahmen auf jedem Format ein
 * positives, brauchbares Innenmaß behält, müssen je Richtung mindestens 50 mm (5000 = 1/100 mm)
 * übrig bleiben: linker + rechter Rand (+ 2 x Streifenbreite) <= 210 - 50 mm, oberer + unterer
 * Rand (+ 2 x Streifenbreite) <= 297 - 50 mm. Die Grenze gilt formatunabhängig, weil die Vorlage
 * auf jedem Blatt verwendbar sein muss.
 */
const MinInnerSize = 5_000;
const SmallestSheetWidth = 21_000;
const SmallestSheetHeight = 29_700;

export function checkTitleBlockDefinition(value: unknown, field = 'definition'): void {
  const r = asRec(value, field);
  checkKeys(r, ['format', 'formatVersion', 'frame', 'titleBlock'], field);
  if (r['format'] !== TitleBlockFormat.id) fail('invalidFormat', `${field}.format`);
  int(r['formatVersion'], `${field}.formatVersion`, 1, TitleBlockFormat.version);

  const frame = asRec(r['frame'], `${field}.frame`);
  checkKeys(frame, ['margins', 'lineWidth', 'zones'], `${field}.frame`);
  const m = asRec(frame['margins'], `${field}.frame.margins`);
  checkKeys(m, ['left', 'top', 'right', 'bottom'], `${field}.frame.margins`);
  for (const side of ['left', 'top', 'right', 'bottom']) {
    int(m[side], `${field}.frame.margins.${side}`, 0, MarginMax);
  }
  lineWidth(frame['lineWidth'], `${field}.frame.lineWidth`);
  if (frame['zones'] !== null) {
    const z = asRec(frame['zones'], `${field}.frame.zones`);
    // `columnCount` ist optional (M4, ADR 0025, additiv ohne Migration); `undefined` zählt wie "fehlt".
    const hasColumnCount = z['columnCount'] !== undefined;
    checkKeys(
      z,
      ['targetSize', 'stripWidth', 'textHeight', ...(hasColumnCount ? ['columnCount'] : [])],
      `${field}.frame.zones`,
    );
    int(z['targetSize'], `${field}.frame.zones.targetSize`, 1_000, maxSpan);
    if (hasColumnCount) {
      int(
        z['columnCount'],
        `${field}.frame.zones.columnCount`,
        CrossReferenceLimits.columnCountMin,
        CrossReferenceLimits.columnCountMax,
      );
    }
    int(z['stripWidth'], `${field}.frame.zones.stripWidth`, 0, MarginMax);
    int(
      z['textHeight'],
      `${field}.frame.zones.textHeight`,
      PageObjectLimits.minTextHeight,
      PageObjectLimits.maxTextHeight,
    );
  }
  const strip = frame['zones'] === null ? 0 : (frame['zones'] as { stripWidth: number }).stripWidth;
  const horizontal = (m['left'] as number) + (m['right'] as number) + 2 * strip;
  const vertical = (m['top'] as number) + (m['bottom'] as number) + 2 * strip;
  if (horizontal > SmallestSheetWidth - MinInnerSize) fail('outOfRange', `${field}.frame.margins`);
  if (vertical > SmallestSheetHeight - MinInnerSize) fail('outOfRange', `${field}.frame.margins`);

  const tb = asRec(r['titleBlock'], `${field}.titleBlock`);
  checkKeys(tb, ['width', 'height', 'graphics', 'fields'], `${field}.titleBlock`);
  length(tb['width'], `${field}.titleBlock.width`);
  length(tb['height'], `${field}.titleBlock.height`);
  const graphics = tb['graphics'];
  if (!Array.isArray(graphics)) fail('notArray', `${field}.titleBlock.graphics`);
  if (graphics.length > TitleBlockLimits.maxGraphics)
    fail('tooMany', `${field}.titleBlock.graphics`);
  graphics.forEach((g, i) => {
    checkTemplateGraphic(g, `${field}.titleBlock.graphics[${String(i)}]`);
  });
  const fields = tb['fields'];
  if (!Array.isArray(fields)) fail('notArray', `${field}.titleBlock.fields`);
  if (fields.length > TitleBlockLimits.maxFields) fail('tooMany', `${field}.titleBlock.fields`);
  const seen = new Set<string>();
  fields.forEach((f, i) => {
    const key = checkTemplateField(f, `${field}.titleBlock.fields[${String(i)}]`);
    if (seen.has(key)) fail('duplicateKey', `${field}.titleBlock.fields[${String(i)}].key`);
    seen.add(key);
  });
}

export function validateTitleBlockDefinition(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkTitleBlockDefinition(value);
  });
}

function checkTitleBlockFile(value: unknown): void {
  const r = asRec(value, 'file');
  if (r['format'] !== TitleBlockFormat.id) fail('invalidFormat', 'file.format');
  const fv = int(r['formatVersion'], 'file.formatVersion', 1, 1_000_000);
  if (fv > TitleBlockFormat.fileVersion) fail('unsupportedVersion', 'file.formatVersion');
  // Nur Version 2 kennt Bilder (ADR 0095).
  const withImages = fv >= TitleBlockFormat.fileVersion;
  checkKeys(
    r,
    ['format', 'formatVersion', 'name', 'definition', ...(withImages ? ['images'] : [])],
    'file',
  );
  str(r['name'], 'file.name', TitleBlockLimits.nameMaxLength, 1);
  checkTitleBlockDefinition(r['definition'], 'file.definition');
  const refs = templateImageRefs(r['definition']);
  if (!withImages && refs.length > 0) fail('imageMissing', 'file.images');
  checkEmbeddedImages(r['images'], refs, 'file.images');
}

/**
 * Prüft rohes JSON als Schriftfeld-Austauschdatei `*.ecadframe.json` (Format, Version, Name,
 * Definition) mit Ladetoleranz nach ADR 0023 (`strip` beim Import, sonst `reject`). Fehler:
 * `INVALID_TEMPLATE_FILE` (`params.reason`, `params.field`).
 */
export function validateTitleBlockTemplateFile(
  raw: unknown,
  options: ExchangeFileOptions = { unknownFields: 'reject' },
): EcadResult<TolerantResult<TitleBlockTemplateFile>> {
  try {
    const r = runTolerantCheck(raw, options.unknownFields, checkTitleBlockFile);
    return ok({ value: r.value as TitleBlockTemplateFile, strippedFields: r.strippedFields });
  } catch (e) {
    if (e instanceof ValidationFailure) {
      return err(
        ecadError(
          'INVALID_TEMPLATE_FILE',
          { reason: e.reason, field: e.field },
          `invalid template file: ${e.reason} (${e.field})`,
        ),
      );
    }
    throw e;
  }
}

export function validateTitleBlockTemplate(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkTitleBlockTemplate(value);
  });
}
export function checkTitleBlockTemplate(value: unknown, field = 'titleBlockTemplate'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'name', 'builtinKey', 'definition'], field);
  const tid = id(r['id'], `${field}.id`);
  str(r['name'], `${field}.name`, TitleBlockLimits.nameMaxLength, 1);
  const key = r['builtinKey'];
  if (key !== null) {
    str(key, `${field}.builtinKey`, 100, 1);
    if (key === 'default' && tid !== BuiltinIds.defaultTitleBlockTemplate) {
      fail('builtinIdMismatch', `${field}.id`);
    }
  }
  checkTitleBlockDefinition(r['definition'], `${field}.definition`);
}
