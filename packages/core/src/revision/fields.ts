/** Feldweise Unterschiede zweier Fassungen einer Entität: Name, Aspekt und lesbarer Wert. */
import { formatFunctionNotation } from '../articles/functionNotation';
import type { ArticleFunction } from '../contracts/articleFunctions';
import type { EntityKind } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Point } from '../contracts/geometry';
import type { RevisionAspect, RevisionFieldChange } from '../contracts/revision';
import type { PlcAddress, PlcSignalType } from '../contracts/plc';
import type { WireEnd } from '../contracts/wiring';
import { canonicalEquals } from '../model/canonical';
import { formatPlcAddress } from '../plc/address';
import { formatCrossSectionNumber } from '../rules/cableRules';
import { articleLabel, deviceLabel, pageLabel, structureLabel, wireEndLabel } from './describe';

export type Entity = Readonly<Record<string, unknown>>;

export interface FieldDiff extends RevisionFieldChange {
  /** Schlüssel der Entität (bei Gruppen wie `attributes` der innere). */
  readonly key: string;
  readonly aspect: RevisionAspect;
  /** Dieselbe Zeile aus der Sprachsicht; fehlt, wenn die Originalwerte stehen bleiben. */
  readonly shown?: ShownValues | undefined;
}

export type ShownValues = Pick<RevisionFieldChange, 'before' | 'after'>;

/** Sprachsicht derselben Entität in beiden Ständen (`states` wie bei `diffFields`). */
export interface ShownEntities {
  readonly states: readonly [DocumentState, DocumentState];
  readonly before: Entity;
  readonly after: Entity;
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

/** Wert einer zusammengesetzten Angabe, die sich nicht sinnvoll als Text zeigen lässt (`before` ist dann `null`). */
export const RevisionChangedValue = '#changed';

/** Maße in 1/100 mm. */
const Coordinates = new Set(
  (
    'width height radius offset axisOffset gridSize length textHeight depth lineWidth outerWidth ' +
    'outerHeight outerDepth outerDiameter availableDepth profileWidth faceWidth connectionGrid ' +
    'top right bottom left defaultTextHeight minTextHeight fallbackWidth fallbackHeight ' +
    'fallbackTerminalWidth fallbackAccessoryWidth collisionTolerance lengthEndAllowance ' +
    'lengthTransitionAllowance'
  ).split(' '),
);
const Angles = new Set(['rotation', 'startAngle', 'sweepAngle']);
const Points = new Set(['position', 'start', 'end', 'center', 'origin', 'wireTransition']);
const CrossSections = new Set(['crossSection', 'defaultCrossSection', 'ratedCrossSection']);
/**
 * Gruppen, deren innere Felder einzeln genannt werden (nur wenn der Wert ein Objekt ist). Außer bei
 * `attributes` steht der Gruppenname vor dem Feld, z. B. `strokeLineType`.
 */
const Groups = new Set(['attributes', 'stroke', 'label', 'clearance', 'dimensions', 'mount']);
/** Freie Schlüssel/Wert-Listen: je Schlüssel eine Zeile `Schlüssel: Wert`. */
const Records = new Set(['properties', 'fieldValues', 'texts', 'connectionNames']);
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
  if (key === 'stripId' || key === 'cableId' || key === 'moduleId') {
    const owner =
      state.terminalStrips.get(id) ?? state.cables.get(id) ?? state.plcModules.get(id) ?? null;
    return owner === null ? id : deviceLabel(state, owner.deviceId) || id;
  }
  if (key === 'railId') return state.cabinetRails.get(id)?.name ?? id;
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

const isPlainObject = (value: unknown): value is Entity =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const Uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Namen hinter Verweisen in Listen und Zuordnungen, ohne Doppelte; `null`, wenn keiner auflösbar ist. */
function names(ids: readonly unknown[], name: (id: string) => string | undefined): string | null {
  const found = new Set(ids.flatMap((id) => (typeof id === 'string' ? (name(id) ?? []) : [])));
  return found.size === 0 ? null : clip([...found].join(', '));
}

function entryName(state: DocumentState, id: string): string | undefined {
  const entry = state.stripEntries.get(id);
  return entry === undefined || entry.kind === 'accessory' ? undefined : entry.name;
}

/** Kurze lesbare Angabe zu Listen und zusammengesetzten Werten; nie JSON. */
function compositeText(state: DocumentState, key: string, value: unknown): string | null {
  if (key === 'entryIds') {
    return names(value as readonly unknown[], (id) => entryName(state, id));
  }
  if (key === 'stripAssignments' || key === 'channelAssignments') {
    const refs = Object.values(value as Readonly<Record<string, Entity>>);
    return key === 'stripAssignments'
      ? names(
          refs.map((r) => r['entryId']),
          (id) => entryName(state, id),
        )
      : names(
          refs.map((r) => r['channelId']),
          (id) => state.plcChannels.get(id)?.name,
        );
  }
  if (key === 'price') {
    const { amount, currency } = value as { readonly amount: number; readonly currency: string };
    return `${fixed(amount, 10_000, decimalSeparator(state))} ${currency}`;
  }
  if (key === 'accessories') {
    const items = value as readonly Readonly<Record<string, unknown>>[];
    return items.length === 0
      ? null
      : clip(
          items
            .map(
              (a) =>
                `${String(a['manufacturer'])} ${String(a['orderNumber'])} (${fixed(Number(a['quantity']), 1_000, decimalSeparator(state))})`,
            )
            .join(', '),
        );
  }
  // Leere Liste (`-`, ausdrücklich ohne Funktion) und fehlende Angabe („leer“) bleiben unterscheidbar (ADR 0085).
  if (key === 'functions') {
    const language = state.settings.languages.source.startsWith('de') ? 'de' : 'en';
    return clip(formatFunctionNotation(value as readonly ArticleFunction[], language));
  }
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) {
    return value.length === 0 ? null : clip(value.map(String).join(', '));
  }
  return RevisionChangedValue;
}

function formatValue(
  state: DocumentState,
  entity: Entity,
  kind: EntityKind,
  key: string,
  value: unknown,
): string | null {
  if (value === null || value === undefined) return null;
  const separator = decimalSeparator(state);
  if (typeof value === 'string') {
    if (!key.endsWith('Id')) return clip(value);
    const label = referenceLabel(state, key, value);
    return Uuid.test(label) ? RevisionChangedValue : clip(label);
  }
  if (typeof value === 'number') {
    if (CrossSections.has(key)) return formatCrossSectionNumber(value, separator);
    // Kabellängen stehen in mm und werden in m genannt.
    if (kind === 'cable' && key === 'length') return `${fixed(value, 1_000, separator)} m`;
    if (Coordinates.has(key)) return fixed(value, 100, separator);
    if (Angles.has(key)) return fixed(value, 1_000, separator);
    if (key === 'quantity') return fixed(value, 1_000, separator);
    return String(value);
  }
  if (typeof value === 'boolean') return String(value);
  if (Points.has(key) || (key === 'offset' && isPlainObject(value))) {
    const { x, y } = value as unknown as Point;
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
  return compositeText(state, key, value);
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
const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export function aspectOf(kind: EntityKind, subKind: string, key: string): RevisionAspect {
  return KindKeyAspect[`${subKind}.${key}`] ?? KindAspect[kind] ?? KeyAspect.get(key) ?? 'data';
}

/**
 * Unterschiede zwischen `before` (Werte im Stand `states[1]`) und `after` (Stand `states[0]`). `subKind` ist die
 * Objektart bei Seitenobjekten, sonst die Entitätsart. `shown`: Welche Zeilen es gibt, bestimmen immer die
 * Originale; nur ihr Text kommt je Zeile aus derselben Entität der Sprachsicht.
 */
export function diffFields(
  states: readonly [DocumentState, DocumentState],
  kind: EntityKind,
  subKind: string,
  before: Entity,
  after: Entity,
  shown?: ShownEntities,
): FieldDiff[] {
  const out: FieldDiff[] = [];
  /** Zeichnet beide Seiten einer Zeile als Text; `null`, wenn sich daraus nichts Lesbares ergibt. */
  interface Side {
    readonly states: readonly [DocumentState, DocumentState];
    readonly a: Entity;
    readonly b: Entity;
  }
  const unreadable = (old: string | null, next: string | null): boolean =>
    old === next || [old, next].includes(RevisionChangedValue);

  /** Gleicher Text trotz anderem Wert (oder nicht darstellbar): nur „geändert“. */
  const pair = (
    key: string,
    field: string,
    texts: (side: Side) => readonly [string | null, string | null],
    original: Side,
    view: Side | null,
    aspectKey = key,
  ): void => {
    const [old, next] = texts(original);
    const hidden = unreadable(old, next);
    let other: ShownValues | undefined;
    if (view !== null && !hidden) {
      const [from, to] = texts(view);
      // Gleiche Übersetzung zweier verschiedener Texte: Das Original zeigt die Änderung.
      if (!unreadable(from, to)) other = { before: from, after: to };
    }
    out.push({
      key,
      field,
      aspect: aspectOf(kind, subKind, aspectKey),
      before: hidden ? null : old,
      after: hidden ? RevisionChangedValue : next,
      shown: other,
    });
  };
  const value = (state: DocumentState, entity: Entity, key: string, raw: unknown): string | null =>
    formatValue(state, entity, kind, key, raw);
  const values =
    (key: string, old: (side: Side) => unknown, next: (side: Side) => unknown) =>
    (side: Side): readonly [string | null, string | null] =>
      Records.has(key)
        ? [recordText(old(side)), recordText(next(side))]
        : [
            value(side.states[1], side.a, key, old(side)),
            value(side.states[0], side.b, key, next(side)),
          ];

  const original: Side = { states, a: before, b: after };
  const view: Side | null =
    shown === undefined ? null : { states: shown.states, a: shown.before, b: shown.after };
  const at = (entity: Entity, path: readonly string[]): unknown =>
    path.reduce<unknown>((node, key) => (node as Entity | null | undefined)?.[key], entity);
  const side = (path: readonly string[], key: string) =>
    values(
      key,
      (s) => at(s.a, path),
      (s) => at(s.b, path),
    );

  /** Einstellungen: je geändertem Blatt ein Feld `settings.<Gruppe>.<Name>`. */
  const settings = (path: readonly string[], key: string, old: unknown, next: unknown): void => {
    if (canonicalEquals(old ?? null, next ?? null)) return;
    // `rules` hat freie Schlüssel (Regelcodes) und bleibt ein Feld.
    if (key !== 'rules' && (isPlainObject(old) || isPlainObject(next))) {
      const a = (old ?? {}) as Entity;
      const b = (next ?? {}) as Entity;
      for (const inner of new Set([...Object.keys(a), ...Object.keys(b)])) {
        settings([...path, inner], inner, a[inner], b[inner]);
      }
      return;
    }
    pair(key, `settings.${path.join('.')}`, side(path, key), original, view);
  };

  const walk = (a: Entity, b: Entity, group: string): void => {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key === 'id' && group === '') continue;
      const old = a[key];
      const next = b[key];
      if (canonicalEquals(old ?? null, next ?? null)) continue;
      const nested = isPlainObject(old) || isPlainObject(next);
      if (kind === 'settings') {
        settings([key], key, old, next);
      } else if (group === '' && Groups.has(key) && nested) {
        walk((old ?? {}) as Entity, (next ?? {}) as Entity, key);
      } else {
        const name = fieldName(key);
        const prefixed =
          group === '' || group === 'attributes' ? name : `${group}${upperFirst(name)}`;
        pair(
          key,
          prefixed,
          side(group === '' ? [key] : [group, key], key),
          original,
          view,
          group === '' || group === 'attributes' ? key : group,
        );
      }
    }
  };
  walk(before, after, '');
  return out;
}
