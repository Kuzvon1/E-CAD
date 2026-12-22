import type { PropertyFieldType, PropertyTarget, PropertyValue } from '../contracts/inspector';
import {
  DimensionOrientations,
  LineTypes,
  PageFormatIds,
  PageOrientations,
  TextHAligns,
  TextVAligns,
} from '../contracts/document';
import { DeviceLimits } from '../contracts/device';
import { ConnectionDirections } from '../contracts/symbol';
import { JunctionStyles, WireNumberSources, WireRoutingModes } from '../contracts/wiring';
import { StripKinds } from '../contracts/terminals';
import { PlcSignalTypes } from '../contracts/plc';
import { parseArticleKey } from './articleGroup';

/** Statische Beschreibung eines Feldschlüssels (unabhängig vom Dokumentzustand). */
export interface KeySpec {
  readonly type: PropertyFieldType;
  readonly nullable: boolean;
  readonly readOnly: boolean;
  /** Erlaubte Werte bei `enum`, wenn fest. */
  readonly values?: readonly string[] | undefined;
  /** `objects`, `device` oder `page`: Ziele, auf die der Schlüssel zutrifft. */
  readonly targets: readonly PropertyTarget['type'][];
}

const OBJ = ['objects'] as const;
const DEV = ['objects', 'device'] as const;
const PAGE = ['page'] as const;

const fixed: Readonly<Record<string, KeySpec>> = {
  'object.layerId': { type: 'layer', nullable: false, readOnly: false, targets: OBJ },
  'style.stroke.color': { type: 'color', nullable: true, readOnly: false, targets: OBJ },
  'style.stroke.width': { type: 'length', nullable: true, readOnly: false, targets: OBJ },
  'style.stroke.lineType': {
    type: 'enum',
    nullable: true,
    readOnly: false,
    values: LineTypes,
    targets: OBJ,
  },
  'style.fill': { type: 'color', nullable: true, readOnly: false, targets: OBJ },
  'geometry.start.x': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.start.y': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.end.x': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.end.y': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.center.x': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.center.y': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.radius': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.origin.x': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.origin.y': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.width': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.height': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.position.x': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.position.y': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'geometry.closed': { type: 'boolean', nullable: false, readOnly: false, targets: OBJ },
  'arc.startAngle': { type: 'angle', nullable: false, readOnly: false, targets: OBJ },
  'arc.sweepAngle': { type: 'angle', nullable: false, readOnly: false, targets: OBJ },
  'text.content': { type: 'multilineText', nullable: false, readOnly: false, targets: OBJ },
  'text.height': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'text.rotation': { type: 'angle', nullable: false, readOnly: false, targets: OBJ },
  'text.hAlign': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: TextHAligns,
    targets: OBJ,
  },
  'text.vAlign': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: TextVAligns,
    targets: OBJ,
  },
  'text.color': { type: 'color', nullable: true, readOnly: false, targets: OBJ },
  'dimension.orientation': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: DimensionOrientations,
    targets: OBJ,
  },
  'dimension.offset': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'dimension.decimals': { type: 'integer', nullable: false, readOnly: false, targets: OBJ },
  'dimension.textOverride': { type: 'text', nullable: true, readOnly: false, targets: OBJ },
  'dimension.textHeight': { type: 'length', nullable: false, readOnly: false, targets: OBJ },
  'symbol.name': { type: 'text', nullable: false, readOnly: true, targets: OBJ },
  'symbol.functionKind': { type: 'enum', nullable: false, readOnly: true, targets: OBJ },
  'symbol.rotation': { type: 'angle', nullable: false, readOnly: false, targets: OBJ },
  'symbol.mirrored': { type: 'boolean', nullable: false, readOnly: false, targets: OBJ },
  'symbol.role': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: ['main', 'secondary'],
    targets: OBJ,
  },
  'wire.number': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'wire.numberSource': {
    type: 'enum',
    nullable: false,
    readOnly: true,
    values: WireNumberSources,
    targets: OBJ,
  },
  'wire.crossSection': { type: 'enum', nullable: true, readOnly: false, targets: OBJ },
  'wire.color': { type: 'enum', nullable: true, readOnly: false, targets: OBJ },
  'wire.routing': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: WireRoutingModes,
    targets: OBJ,
  },
  'junction.style': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: JunctionStyles,
    targets: OBJ,
  },
  'connector.potentialId': { type: 'enum', nullable: false, readOnly: false, targets: OBJ },
  'connector.name': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'connector.direction': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: ConnectionDirections,
    targets: OBJ,
  },
  'crossReference.targets': {
    type: 'multilineText',
    nullable: false,
    readOnly: true,
    targets: OBJ,
  },
  'crossReference.showText': { type: 'boolean', nullable: false, readOnly: false, targets: OBJ },
  'crossReference.showMirror': { type: 'boolean', nullable: false, readOnly: false, targets: OBJ },
  // M5: Klemme/Pin der ausgewählten Darstellung, Leiste und Kabel des Betriebsmittels, Ader der Leitung
  'terminal.name': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'terminal.typeId': { type: 'enum', nullable: true, readOnly: false, targets: OBJ },
  'terminal.levelCount': { type: 'integer', nullable: false, readOnly: false, targets: OBJ },
  'terminal.description': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'pin.name': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'pin.description': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'strip.entries': { type: 'multilineText', nullable: false, readOnly: true, targets: OBJ },
  'strip.kind': {
    type: 'enum',
    nullable: false,
    readOnly: true,
    values: StripKinds,
    targets: DEV,
  },
  'strip.entryCount': { type: 'integer', nullable: false, readOnly: true, targets: DEV },
  'cable.typeId': { type: 'enum', nullable: false, readOnly: false, targets: DEV },
  'cable.length': { type: 'integer', nullable: true, readOnly: false, targets: DEV },
  'cable.summary': { type: 'text', nullable: false, readOnly: true, targets: DEV },
  'cable.coreCount': { type: 'integer', nullable: false, readOnly: true, targets: DEV },
  'wire.cableCoreId': { type: 'enum', nullable: true, readOnly: false, targets: OBJ },
  // M7: Kanal des ausgewählten SPS-Symbols, Baugruppe des Betriebsmittels
  'plcChannel.list': { type: 'multilineText', nullable: false, readOnly: true, targets: OBJ },
  'plcChannel.module': { type: 'text', nullable: false, readOnly: true, targets: OBJ },
  'plcChannel.name': { type: 'text', nullable: false, readOnly: true, targets: OBJ },
  'plcChannel.signalType': {
    type: 'enum',
    nullable: false,
    readOnly: true,
    values: PlcSignalTypes,
    targets: OBJ,
  },
  'plcChannel.address': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'plcChannel.tagName': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'plcChannel.comment': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'plcChannel.signal': { type: 'text', nullable: false, readOnly: false, targets: OBJ },
  'plcModule.station': { type: 'enum', nullable: true, readOnly: false, targets: DEV },
  'plcModule.rack': { type: 'integer', nullable: false, readOnly: false, targets: DEV },
  'plcModule.slot': { type: 'integer', nullable: false, readOnly: false, targets: DEV },
  'plcModule.typeLabel': { type: 'text', nullable: false, readOnly: false, targets: DEV },
  // M8: Schrankaufbau des Betriebsmittels (nur Mindestabstände änderbar) und Ansicht im Aufbauplan
  'cabinetPlacement.mount': {
    type: 'enum',
    nullable: false,
    readOnly: true,
    values: ['rail', 'surface', 'notMounted'],
    targets: DEV,
  },
  'cabinetPlacement.cabinet': { type: 'text', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.surface': { type: 'text', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.rail': { type: 'text', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.offset': { type: 'length', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.positionX': { type: 'length', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.positionY': { type: 'length', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.rotation': { type: 'angle', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.width': { type: 'length', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.height': { type: 'length', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.depth': { type: 'length', nullable: true, readOnly: true, targets: DEV },
  'cabinetPlacement.fallbackSize': {
    type: 'boolean',
    nullable: false,
    readOnly: true,
    targets: DEV,
  },
  'cabinetPlacement.article': { type: 'text', nullable: false, readOnly: true, targets: DEV },
  'cabinetPlacement.clearanceTop': {
    type: 'length',
    nullable: false,
    readOnly: false,
    targets: DEV,
  },
  'cabinetPlacement.clearanceRight': {
    type: 'length',
    nullable: false,
    readOnly: false,
    targets: DEV,
  },
  'cabinetPlacement.clearanceBottom': {
    type: 'length',
    nullable: false,
    readOnly: false,
    targets: DEV,
  },
  'cabinetPlacement.clearanceLeft': {
    type: 'length',
    nullable: false,
    readOnly: false,
    targets: DEV,
  },
  'cabinetView.surface': { type: 'text', nullable: false, readOnly: true, targets: OBJ },
  'cabinetView.scale': { type: 'integer', nullable: false, readOnly: false, targets: OBJ },
  'cabinetView.dimensions.overall': {
    type: 'boolean',
    nullable: false,
    readOnly: false,
    targets: OBJ,
  },
  'cabinetView.dimensions.rails': {
    type: 'boolean',
    nullable: false,
    readOnly: false,
    targets: OBJ,
  },
  'cabinetView.dimensions.surfaceItems': {
    type: 'boolean',
    nullable: false,
    readOnly: false,
    targets: OBJ,
  },
  'cableDefinition.labelVisible': {
    type: 'boolean',
    nullable: false,
    readOnly: false,
    targets: OBJ,
  },
  'device.designation': { type: 'designation', nullable: false, readOnly: false, targets: DEV },
  'device.description': { type: 'text', nullable: false, readOnly: false, targets: DEV },
  'device.functionNodeId': { type: 'structureNode', nullable: true, readOnly: false, targets: DEV },
  'device.locationNodeId': { type: 'structureNode', nullable: true, readOnly: false, targets: DEV },
  'page.kind': { type: 'enum', nullable: false, readOnly: true, targets: PAGE },
  'page.title': { type: 'text', nullable: false, readOnly: false, targets: PAGE },
  'page.number': { type: 'integer', nullable: false, readOnly: false, targets: PAGE },
  'page.format': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: PageFormatIds,
    targets: PAGE,
  },
  'page.orientation': {
    type: 'enum',
    nullable: false,
    readOnly: false,
    values: PageOrientations,
    targets: PAGE,
  },
  'page.functionNodeId': { type: 'structureNode', nullable: true, readOnly: false, targets: PAGE },
  'page.locationNodeId': { type: 'structureNode', nullable: true, readOnly: false, targets: PAGE },
  'page.gridSize': { type: 'length', nullable: true, readOnly: false, targets: PAGE },
  'page.templateId': { type: 'enum', nullable: true, readOnly: false, targets: PAGE },
};

const propertyKey = new RegExp(DeviceLimits.propertyKeyPattern);

/** Felder der Gruppe „Querverweise“ (M4, ADR 0026/0027). */
export const CrossReferenceKeys = {
  /** Nur lesend: Kontaktspiegel-Einträge und Zieltexte, eine Zeile je Eintrag. */
  targets: 'crossReference.targets',
  /** Querverweistext anzeigen (`textPlacements.<Platzhalter bzw. crossReference>.visible`). */
  showText: 'crossReference.showText',
  /** Kontaktspiegel anzeigen (`textPlacements.contactMirror.visible`), nur Hauptdarstellungen. */
  showMirror: 'crossReference.showMirror',
} as const;

export const ConnectionNamePrefix = 'symbol.connectionName.';
export const TextVisiblePrefix = 'symbol.textVisible.';
export const DevicePropertyPrefix = 'device.property.';

/** Beschreibung eines Schlüssels oder `undefined` (unbekannt). */
export function keySpec(key: string): KeySpec | undefined {
  const known = fixed[key];
  if (known !== undefined) return known;
  if (key.startsWith(ConnectionNamePrefix) && key.length > ConnectionNamePrefix.length) {
    return { type: 'text', nullable: false, readOnly: false, targets: OBJ };
  }
  if (key.startsWith(TextVisiblePrefix) && key.length > TextVisiblePrefix.length) {
    return { type: 'boolean', nullable: false, readOnly: false, targets: OBJ };
  }
  const article = parseArticleKey(key);
  if (article !== undefined) {
    return article.field === 'quantity'
      ? { type: 'integer', nullable: false, readOnly: false, targets: DEV }
      : {
          type:
            article.field === 'origin' ? 'enum' : article.field === 'resolved' ? 'integer' : 'text',
          nullable: false,
          readOnly: true,
          targets: DEV,
        };
  }
  if (
    key.startsWith(DevicePropertyPrefix) &&
    propertyKey.test(key.slice(DevicePropertyPrefix.length))
  ) {
    return { type: 'text', nullable: false, readOnly: false, targets: DEV };
  }
  return undefined;
}

/** Prüft Wert und Typ gegen die Beschreibung. `true` = zulässig. */
export function valueMatches(spec: KeySpec, value: PropertyValue): boolean {
  if (value === null) return spec.nullable;
  switch (spec.type) {
    case 'text':
    case 'multilineText':
    case 'designation':
    case 'color':
    case 'layer':
    case 'structureNode':
      return typeof value === 'string';
    case 'enum':
      return (
        typeof value === 'string' && (spec.values === undefined || spec.values.includes(value))
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'length':
    case 'angle':
      return typeof value === 'number' && Number.isFinite(value);
  }
}
