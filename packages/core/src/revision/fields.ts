/** Feldweise Unterschiede zweier Fassungen einer Entität: Name, Aspekt und lesbarer Wert. */
import type { EntityKind } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Point } from '../contracts/geometry';
import type { RevisionAspect, RevisionFieldChange } from '../contracts/revision';
import type { PlcAddress, PlcSignalType } from '../contracts/plc';
import type { WireEnd } from '../contracts/wiring';
import { canonicalEquals, canonicalJson } from '../model/canonical';
import { formatPlcAddress } from '../plc/address';
import { formatCrossSectionNumber } from '../rules/cableRules';
import { articleLabel, deviceLabel, pageLabel, structureLabel, wireEndLabel } from './describe';

export type Entity = Readonly<Record<string, unknown>>;

export interface FieldDiff extends RevisionFieldChange {
  /** Schlüssel der Entität (bei Gruppen wie `attributes` der innere). */
  readonly key: string;
  readonly aspect: RevisionAspect;
}

/** Arten, bei denen alle Felder denselben Aspekt haben. */
const KindAspect: Partial<Record<EntityKind, RevisionAspect>> = {
  settings: 'data',
  layer: 'data',
  titleBlockTemplate: 'data',
  reportTemplate: 'data',
  reportDefinition: 'data',
  projectSymbol: 'data',
  customRule: 'data',
  property: 'text',
  translation: 'text',
  article: 'parts',
  terminalType: 'parts',
  cableType: 'parts',
  cabinet: 'layout',
  cabinetSurface: 'layout',
  cabinetRail: 'layout',
  cabinetDuct: 'layout',
  cabinetPlacement: 'layout',
};

const keys = (
  aspect: RevisionAspect,
  list: string,
): readonly (readonly [string, RevisionAspect])[] => list.split(' ').map((key) => [key, aspect]);

const KeyAspect: ReadonlyMap<string, RevisionAspect> = new Map([
  ...keys(
    'electrical',
    'from to crossSection color cableCoreId connectionNames deviceId channelAssignments stripAssignments ' +
      'symbolId potentialId address signalType terminals signal rack slot stationId voltage type ' +
      'entryIds level controllerId networkId moduleId stripId cableId owner',
  ),
  ...keys(
    'parts',
    'cableTypeId terminalTypeId levelCount typeLabel length articleId quantity quantityMode purpose variant',
  ),
  ...keys(
    'text',
    'title description content comment tagName name productCode functionNodeId locationNodeId number ' +
      'code fieldValues textOverride designation nodeName label',
  ),
  ...keys(
    'layout',
    'position rotation mirrored textPlacements z layerId vertices routing stroke start end points closed ' +
      'fill center origin width height radius startAngle sweepAngle hAlign vAlign font orientation offset ' +
      'decimals textHeight direction style pageId sortIndex sortOrder format templateId gridSize role ' +
      'scale dimensions surfaceId',
  ),
  ...keys('data', 'kind numberSource properties parentId accessory'),
]);

/** Abweichungen von der allgemeinen Zuordnung je Art. */
const KindKeyAspect: Readonly<Record<string, RevisionAspect>> = {
  'wire.number': 'electrical',
  'wire.label': 'layout',
  'potential.name': 'electrical',
  'continuation.name': 'electrical',
  'busNode.address': 'electrical',
  'potential.defaultCrossSection': 'electrical',
  'potential.defaultColor': 'electrical',
};

const Coordinates = new Set([
  'width',
  'height',
  'radius',
  'offset',
  'gridSize',
  'length',
  'textHeight',
  'depth',
]);
const Angles = new Set(['rotation', 'startAngle', 'sweepAngle']);
const Points = new Set(['position', 'start', 'end', 'center', 'origin', 'wireTransition']);
const CrossSections = new Set(['crossSection', 'defaultCrossSection', 'ratedCrossSection']);
/** Gruppen, deren innere Felder einzeln genannt werden. */
const Groups = new Set(['attributes']);
/** Freie Schlüssel/Wert-Listen: je Schlüssel eine Zeile `Schlüssel: Wert`. */
const Records = new Set(['properties', 'fieldValues', 'texts']);
const MaxValueLength = 200;

const clip = (text: string): string =>
  text.length > MaxValueLength ? `${text.slice(0, MaxValueLength - 1)}…` : text;

export const decimalSeparator = (state: DocumentState): ',' | '.' =>
  state.settings.languages.source.startsWith('de') ? ',' : '.';

/** Festkommazahl ohne überflüssige Nullen, z. B. 25600 / 100 → `256`. */
function fixed(value: number, divisor: number, separator: string): string {
  return String(value / divisor).replace('.', separator);
}

/** Klartext zu einem Verweis; unbekannte Kennung bleibt stehen. */
function referenceLabel(state: DocumentState, key: string, id: string): string {
  if (key === 'functionNodeId' || key === 'locationNodeId' || key === 'parentId') {
    return structureLabel(state, id) || id;
  }
  if (key === 'articleId') return articleLabel(state, id) || id;
  if (key === 'deviceId' || key === 'controllerId') return deviceLabel(state, id) || id;
  if (key === 'pageId') {
    const page = state.pages.get(id);
    return page === undefined ? id : pageLabel(state, page);
  }
  if (key === 'cableCoreId') {
    const core = state.cableCores.get(id);
    const cable = core === undefined ? undefined : state.cables.get(core.cableId);
    return cable === undefined
      ? id
      : `${deviceLabel(state, cable.deviceId)}:${core?.designation ?? ''}`;
  }
  const layer = state.layers.get(id);
  if (layer !== undefined) return layer.name || (layer.builtinKey ?? id);
  return (
    state.potentials.get(id)?.name ??
    state.terminalTypes.get(id)?.name ??
    state.cableTypes.get(id)?.name ??
    state.plcStations.get(id)?.name ??
    state.busNetworks.get(id)?.name ??
    state.titleBlockTemplates.get(id)?.name ??
    state.reportTemplates.get(id)?.name ??
    state.projectSymbols.get(id)?.definition.name.de ??
    state.cabinetSurfaces.get(id)?.name ??
    id
  );
}

function formatValue(
  state: DocumentState,
  entity: Entity,
  key: string,
  value: unknown,
): string | null {
  if (value === null || value === undefined) return null;
  const separator = decimalSeparator(state);
  if (typeof value === 'string') {
    return clip(key.endsWith('Id') ? referenceLabel(state, key, value) : value);
  }
  if (typeof value === 'number') {
    if (CrossSections.has(key)) return formatCrossSectionNumber(value, separator);
    if (Coordinates.has(key)) return fixed(value, 100, separator);
    if (Angles.has(key)) return fixed(value, 1_000, separator);
    if (key === 'quantity') return fixed(value, 1_000, separator);
    return String(value);
  }
  if (Points.has(key)) {
    const { x, y } = value as Point;
    return `${fixed(x, 100, separator)}/${fixed(y, 100, separator)}`;
  }
  if (key === 'from' || key === 'to') return wireEndLabel(state, value as WireEnd);
  if (key === 'address') {
    return formatPlcAddress(
      entity['signalType'] as PlcSignalType,
      value as PlcAddress,
      state.settings.plc.addressStyle,
    );
  }
  return clip(canonicalJson(value));
}

function recordText(value: unknown): string | null {
  const entries = Object.entries((value ?? {}) as Readonly<Record<string, unknown>>);
  if (entries.length === 0) return null;
  return clip(
    entries
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join('; '),
  );
}

const fieldName = (key: string): string => (key.endsWith('Id') ? key.slice(0, -2) : key);

export function aspectOf(kind: EntityKind, subKind: string, key: string): RevisionAspect {
  return KindKeyAspect[`${subKind}.${key}`] ?? KindAspect[kind] ?? KeyAspect.get(key) ?? 'data';
}

/**
 * Unterschiede zwischen `before` (Werte im Stand `states[1]`) und `after` (Stand `states[0]`). `subKind` ist die
 * Objektart bei Seitenobjekten, sonst die Entitätsart.
 */
export function diffFields(
  states: readonly [DocumentState, DocumentState],
  kind: EntityKind,
  subKind: string,
  before: Entity,
  after: Entity,
): FieldDiff[] {
  const [afterState, beforeState] = states;
  const out: FieldDiff[] = [];
  const add = (key: string, old: string | null, next: string | null): void => {
    out.push({
      key,
      field: kind === 'settings' ? 'settings' : fieldName(key),
      aspect: aspectOf(kind, subKind, key),
      before: old,
      after: next,
    });
  };
  const walk = (a: Entity, b: Entity): void => {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key === 'id') continue;
      const old = a[key];
      const next = b[key];
      if (canonicalEquals(old ?? null, next ?? null)) continue;
      if (Groups.has(key)) {
        walk((old ?? {}) as Entity, (next ?? {}) as Entity);
      } else if (kind === 'settings') {
        add(
          key,
          clip(`${key}: ${canonicalJson(old ?? null)}`),
          clip(`${key}: ${canonicalJson(next ?? null)}`),
        );
      } else if (Records.has(key)) {
        add(key, recordText(old), recordText(next));
      } else {
        add(
          key,
          formatValue(beforeState, before, key, old),
          formatValue(afterState, after, key, next),
        );
      }
    }
  };
  walk(before, after);
  return out;
}
