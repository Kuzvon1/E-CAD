import { ImageLimits } from '../contracts/images';
import type { ArticleOwnerRef } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import { DeviceLimits, KnownDevicePropertyKeys } from '../contracts/device';
import type { EntityId, PageObject, StructureAspect } from '../contracts/document';
import {
  BuiltinIds,
  DimensionOrientations,
  LineTypes,
  PageFormatIds,
  PageObjectLimits,
  PageOrientations,
  TextHAligns,
  TextVAligns,
} from '../contracts/document';
import type {
  BuildPropertySheet,
  PropertyField,
  PropertyFieldType,
  PropertyGroup,
  PropertyOption,
  PropertySheet,
  PropertySheetContext,
  PropertyTarget,
  PropertyValue,
} from '../contracts/inspector';
import { ConnectionDirections, SymbolRotations } from '../contracts/symbol';
import {
  ConnectorLimits,
  JunctionStyles,
  WireColorCodes,
  WireCrossSectionPresets,
  WireLimits,
  WireNumberSources,
  WireRoutingModes,
  type WireObject,
} from '../contracts/wiring';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import { CabinetDimensionSets, CabinetLimits } from '../contracts/cabinet';
import { resolveDeviceUsages } from '../articles/resolve';
import { resolveCabinetDeviceSize } from '../cabinet/deviceSize';
import {
  contactMirrorEntryText,
  crossReferenceTextSlot,
  OverflowText,
} from '../crossReference/layout';
import { computeObjectCrossReferences } from '../crossReference/query';
import { otherRepresentationTargets } from '../crossReference/query';
import { isElectricalPage } from '../rules/discipline';
import { designationKeyFromNodes } from './labels';
import { articleFields } from './articleGroup';
import type { CableCore } from '../contracts/cables';
import { CableLimits } from '../contracts/cables';
import type { StripEntry } from '../contracts/terminals';
import { StripKinds, TerminalLimits } from '../contracts/terminals';
import { formatCableCoreSummary } from '../rules/cableRules';
import { formatDeviceDesignation, naturalCompareDesignation } from '../rules/deviceDesignation';
import { resolveStripSlots } from '../rules/stripRules';
import { PlcLimits, PlcSignalTypes, type PlcChannel } from '../contracts/plc';
import { formatPlcAddress } from '../plc/address';
import { resolvePlcSlots } from '../plc/slots';
import { formatStripPinReference } from '../terminalCable/queries';
import {
  ConnectionNamePrefix,
  CrossReferenceKeys,
  DevicePropertyPrefix,
  TextVisiblePrefix,
} from './keys';

interface Entry {
  readonly group: string;
  readonly field: PropertyField;
}

interface FieldExtra {
  readonly options?: readonly PropertyOption[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly readOnly?: boolean;
  readonly labelKey?: string;
}

function field(
  group: string,
  key: string,
  type: PropertyFieldType,
  value: PropertyValue,
  extra: FieldExtra = {},
): Entry {
  return {
    group,
    field: {
      key,
      labelKey: extra.labelKey ?? `inspector.field.${key}`,
      type,
      value,
      readOnly: extra.readOnly ?? false,
      ...(extra.options === undefined ? {} : { options: extra.options }),
      ...(extra.min === undefined ? {} : { min: extra.min }),
      ...(extra.max === undefined ? {} : { max: extra.max }),
      ...(extra.maxLength === undefined ? {} : { maxLength: extra.maxLength }),
    },
  };
}

const enumOptions = (prefix: string, values: readonly string[]): PropertyOption[] =>
  values.map((v) => ({ value: v, labelKey: `inspector.option.${prefix}.${v}` }));

/**
 * Layer-Auswahl. Der mitgelieferte Layer `crossReferences` nimmt nur abgeleitete Querverweise auf und
 * wird nicht angeboten (außer ein Objekt liegt bereits darauf, z. B. aus einer älteren Datei).
 */
function layerOptions(state: DocumentState, currentLayerId: EntityId): PropertyOption[] {
  return [...state.layers.values()]
    .filter((l) => l.id !== BuiltinIds.layers.crossReferences || l.id === currentLayerId)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1))
    .map((l) =>
      l.builtinKey === null
        ? { value: l.id, label: l.name }
        : { value: l.id, labelKey: `layers.builtin.${l.builtinKey}` },
    );
}

/** Auswahl der Strukturknoten eines Aspekts (Wert = ID, '' = keine Zuordnung). */
export function structureOptions(state: DocumentState, aspect: StructureAspect): PropertyOption[] {
  const style = state.settings.designationStyle;
  const nodes = [...state.structureNodes.values()].filter((n) => n.aspect === aspect);
  const labelled = nodes.map((n) => ({ n, label: designationKeyFromNodes(state, n.id, style) }));
  labelled.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return [
    { value: '', labelKey: 'inspector.noStructure' },
    ...labelled.map((x) => ({ value: x.n.id, label: x.label })),
  ];
}

function strokeFields(o: Extract<PageObject, { stroke: unknown }>): Entry[] {
  return [
    field('style', 'style.stroke.color', 'color', o.stroke.color),
    field('style', 'style.stroke.width', 'length', o.stroke.width, {
      min: 1,
      max: PageObjectLimits.maxLineWidth,
    }),
    field('style', 'style.stroke.lineType', 'enum', o.stroke.lineType, {
      options: enumOptions('lineType', LineTypes),
    }),
  ];
}

function symbolFields(state: DocumentState, o: Extract<PageObject, { kind: 'symbol' }>): Entry[] {
  const out: Entry[] = [];
  const sym = state.projectSymbols.get(o.symbolId);
  const def = sym?.definition;
  out.push(
    field('geometry', 'geometry.position.x', 'length', o.position.x),
    field('geometry', 'geometry.position.y', 'length', o.position.y),
    field('symbol', 'symbol.name', 'text', def?.name.de ?? '', { readOnly: true }),
    field('symbol', 'symbol.functionKind', 'enum', def?.functionKind ?? '', {
      readOnly: true,
      options:
        def === undefined
          ? []
          : [{ value: def.functionKind, labelKey: `functions.${def.functionKind}` }],
    }),
    field('symbol', 'symbol.rotation', 'angle', o.rotation, {
      min: 0,
      max: SymbolRotations[SymbolRotations.length - 1] ?? 270_000,
    }),
    field('symbol', 'symbol.mirrored', 'boolean', o.mirrored),
    field('symbol', 'symbol.role', 'enum', o.role, {
      options: enumOptions('role', ['main', 'secondary']),
    }),
  );
  if (def !== undefined) {
    for (const c of def.connections) {
      out.push(
        field(
          'symbol',
          `${ConnectionNamePrefix}${c.id}`,
          'text',
          o.connectionNames[c.id] ?? c.defaultName,
          {
            maxLength: 16,
            labelKey: 'inspector.field.symbol.connectionName',
            // Anschlussnamen zugeordneter Kanalsymbole kommen vom Kanal (ADR 0039)
            readOnly: o.channelAssignments?.[c.id] !== undefined,
          },
        ),
      );
    }
    for (const s of def.textSlots) {
      // Querverweis-Platzhalter: eigener Schalter in der Gruppe `crossReference`.
      if (s.source === 'crossReference') continue;
      out.push(
        field(
          'symbol',
          `${TextVisiblePrefix}${s.key}`,
          'boolean',
          o.textPlacements[s.key]?.visible ?? true,
          { labelKey: 'inspector.field.symbol.textVisible' },
        ),
      );
    }
  }
  if (o.deviceId !== null) {
    out.push(crossReferenceTargetsField(state, o.id));
    const { key } = crossReferenceTextSlot(state, o);
    out.push(
      field(
        'crossReference',
        CrossReferenceKeys.showText,
        'boolean',
        o.textPlacements[key]?.visible ?? true,
      ),
    );
    if (o.role === 'main') {
      out.push(
        field(
          'crossReference',
          CrossReferenceKeys.showMirror,
          'boolean',
          o.textPlacements[CrossReferencePlacementKeys.contactMirror]?.visible ?? true,
        ),
      );
    }
  }
  return out;
}

/**
 * Nur lesendes Feld „Querverweise“: Kontaktspiegel-Einträge (`13 14 /5.3`, Hauptkontakte zuerst,
 * Schließer vor Öffner) und Zieltexte, je Zeile einer; „…“ bei weggelassenen Zielen.
 */
function crossReferenceTargetsField(state: DocumentState, objectId: EntityId): Entry {
  const refs = computeObjectCrossReferences(state, objectId);
  const lines: string[] = [];
  const m = refs?.contactMirror ?? null;
  if (m !== null) {
    for (const list of [m.main.no, m.main.nc, m.auxiliary.no, m.auxiliary.nc]) {
      for (const e of list) lines.push(contactMirrorEntryText(e));
    }
  }
  for (const t of refs?.targets ?? []) lines.push(t.text);
  if ((refs?.overflow ?? 0) > 0) lines.push(OverflowText);
  // M11: Darstellungen anderer Fachrichtungen nennt nur das Eigenschaftenfenster, nicht das Blatt.
  lines.push(...otherRepresentationTargets(state, objectId));
  return field('crossReference', CrossReferenceKeys.targets, 'multilineText', lines.join('\n'), {
    readOnly: true,
  });
}

/** Anzeige eines Querschnitts (1/1000 mm²) in mm², z. B. `1.5 mm²`. */
export function formatCrossSection(value: number): string {
  return `${String(value / 1000)} mm²`;
}

/** Vorgeschlagene Aderfarben: alle Einzelkürzel und Grün-Gelb. */
export const WireColorOptions: readonly string[] = [...WireColorCodes, 'GNYE'];

const NotSet: PropertyOption = { value: '', labelKey: 'inspector.option.notSet' };

/** M11: Linie einer anderen Fachrichtung: Beschriftung und Linienart statt Querschnitt und Farbe. */
function lineFields(o: WireObject): Entry[] {
  return [
    field('wire', 'wire.number', 'text', o.attributes.number, {
      maxLength: WireLimits.numberMaxLength,
      labelKey: 'inspector.field.wire.caption',
    }),
    field('wire', 'wire.routing', 'enum', o.routing, {
      options: enumOptions('wireRouting', WireRoutingModes),
    }),
    ...strokeFields(o),
  ];
}

function wireFields(o: WireObject): Entry[] {
  const cs = o.attributes.crossSection;
  const presets: number[] = [...WireCrossSectionPresets];
  if (cs !== null && !presets.includes(cs)) presets.push(cs);
  presets.sort((a, b) => a - b);
  const color = o.attributes.color;
  const colors = [...WireColorOptions];
  if (color !== null && !colors.includes(color)) colors.push(color);
  return [
    field('wire', 'wire.number', 'text', o.attributes.number, {
      maxLength: WireLimits.numberMaxLength,
    }),
    field('wire', 'wire.numberSource', 'enum', o.attributes.numberSource, {
      readOnly: true,
      options: enumOptions('wireNumberSource', WireNumberSources),
    }),
    field('wire', 'wire.crossSection', 'enum', cs === null ? '' : String(cs), {
      options: [
        NotSet,
        ...presets.map((v) => ({ value: String(v), label: formatCrossSection(v) })),
      ],
    }),
    field('wire', 'wire.color', 'enum', color ?? '', {
      options: [
        NotSet,
        ...colors.map((c) =>
          WireColorOptions.includes(c)
            ? { value: c, labelKey: `inspector.option.wireColor.${c}` }
            : { value: c, label: c },
        ),
      ],
    }),
    field('wire', 'wire.routing', 'enum', o.routing, {
      options: enumOptions('wireRouting', WireRoutingModes),
    }),
    ...strokeFields(o),
  ];
}

/** Einträge, denen die Instanz zugeordnet ist, in Slot-Reihenfolge (ohne Doppelte). */
function assignedEntries(
  state: DocumentState,
  o: Extract<PageObject, { kind: 'symbol' }>,
): StripEntry[] {
  const assignments = o.stripAssignments;
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  if (assignments === undefined || def === undefined) return [];
  const out: StripEntry[] = [];
  for (const slot of resolveStripSlots(def)) {
    const first = slot.connectionIds[0];
    const ref = first === undefined ? undefined : assignments[first];
    const e = ref === undefined ? undefined : state.stripEntries.get(ref.entryId);
    if (e !== undefined && !out.some((x) => x.id === e.id)) out.push(e);
  }
  return out;
}

/** Felder der zugeordneten Klemme bzw. des Pins (M5): Name, Typ, Ebenen, Bemerkung änderbar. */
function stripMemberFields(
  state: DocumentState,
  o: Extract<PageObject, { kind: 'symbol' }>,
): Entry[] {
  const entries = assignedEntries(state, o);
  if (entries.length === 0) return [];
  const page = state.pages.get(o.pageId);
  const refs = entries.map((e) =>
    formatStripPinReference(
      state,
      { entryId: e.id, level: 1 },
      {
        mode: state.settings.designation.displayMode,
        relativeTo: {
          functionNodeId: page?.functionNodeId ?? null,
          locationNodeId: page?.locationNodeId ?? null,
        },
      },
    ),
  );
  const out: Entry[] = [
    field('terminal', 'strip.entries', 'multilineText', refs.join('\n'), { readOnly: true }),
  ];
  const only = entries.length === 1 ? entries[0] : undefined;
  if (only?.kind === 'terminal') {
    const types = [...state.terminalTypes.values()].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1,
    );
    out.push(
      field('terminal', 'terminal.name', 'text', only.name, {
        maxLength: TerminalLimits.entryNameMaxLength,
      }),
      field('terminal', 'terminal.typeId', 'enum', only.terminalTypeId ?? '', {
        options: [
          { value: '', labelKey: 'inspector.option.notSet' },
          ...types.map((t) => ({ value: t.id, label: t.name })),
        ],
      }),
      field('terminal', 'terminal.levelCount', 'integer', only.levelCount, {
        min: 1,
        max: TerminalLimits.maxLevels,
        readOnly: only.terminalTypeId !== null,
      }),
      field('terminal', 'terminal.description', 'text', only.description, {
        maxLength: TerminalLimits.descriptionMaxLength,
      }),
    );
  } else if (only?.kind === 'pin') {
    out.push(
      field('terminal', 'pin.name', 'text', only.name, {
        maxLength: TerminalLimits.entryNameMaxLength,
      }),
      field('terminal', 'pin.description', 'text', only.description, {
        maxLength: TerminalLimits.descriptionMaxLength,
      }),
    );
  }
  return out;
}

/** Kanäle, denen die Instanz zugeordnet ist, in Slot-Reihenfolge. */
function assignedChannels(
  state: DocumentState,
  o: Extract<PageObject, { kind: 'symbol' }>,
): PlcChannel[] {
  const assignments = o.channelAssignments;
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  if (assignments === undefined || def === undefined) return [];
  const out: PlcChannel[] = [];
  for (const slot of resolvePlcSlots(def)) {
    const ref = assignments[slot.connectionIds[0] ?? ''];
    const c = ref === undefined ? undefined : state.plcChannels.get(ref.channelId);
    if (c !== undefined) out.push(c);
  }
  return out;
}

/**
 * Felder des zugeordneten SPS-Kanals (M7). Bei mehreren Kanälen je Symbol nur eine lesbare Liste; geändert
 * wird dann im Fenster „SPS und Bus“.
 */
function plcChannelFields(
  state: DocumentState,
  o: Extract<PageObject, { kind: 'symbol' }>,
  ctx: PropertySheetContext,
): Entry[] {
  const channels = assignedChannels(state, o);
  const first = channels[0];
  if (first === undefined) return [];
  const style = state.settings.plc.addressStyle;
  if (channels.length > 1) {
    const lines = channels.map((c) =>
      [c.name, formatPlcAddress(c.signalType, c.address, style), c.tagName]
        .filter((t) => t !== '')
        .join('  '),
    );
    return [
      field('plcChannel', 'plcChannel.list', 'multilineText', lines.join('\n'), {
        readOnly: true,
      }),
    ];
  }
  const module = state.plcModules.get(first.moduleId);
  const device = module === undefined ? undefined : state.devices.get(module.deviceId);
  const text = (key: string, value: string, maxLength: number): Entry =>
    field('plcChannel', `plcChannel.${key}`, 'text', value, { maxLength });
  return [
    field(
      'plcChannel',
      'plcChannel.module',
      'text',
      device === undefined ? '' : ctx.formatDesignation(device, { mode: 'full' }),
      { readOnly: true },
    ),
    field('plcChannel', 'plcChannel.name', 'text', first.name, { readOnly: true }),
    field('plcChannel', 'plcChannel.signalType', 'enum', first.signalType, {
      readOnly: true,
      options: enumOptions('plcSignalType', PlcSignalTypes),
    }),
    text('address', formatPlcAddress(first.signalType, first.address, style), 16),
    text('tagName', first.tagName, 128),
    text('comment', first.comment, PlcLimits.textMaxLength),
    text('signal', first.signal, PlcLimits.textMaxLength),
  ];
}

/** Felder der SPS-Baugruppe eines Betriebsmittels (M7). */
function plcModuleFields(state: DocumentState, d: Device): Entry[] {
  const module = state.getPlcModuleByDevice(d.id);
  if (module === undefined) return [];
  const stations = [...state.plcStations.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return [
    field('plcModule', 'plcModule.station', 'enum', module.stationId ?? '', {
      options: [
        { value: '', labelKey: 'inspector.option.notSet' },
        ...stations.map((s) => ({ value: s.id, label: s.name })),
      ],
    }),
    field('plcModule', 'plcModule.rack', 'integer', module.rack, {
      min: 0,
      max: PlcLimits.maxRack,
    }),
    field('plcModule', 'plcModule.slot', 'integer', module.slot, {
      min: 0,
      max: PlcLimits.maxSlot,
    }),
    field('plcModule', 'plcModule.typeLabel', 'text', module.typeLabel, {
      maxLength: PlcLimits.textMaxLength,
    }),
  ];
}

/** `<Hersteller> <Bestellnummer>` der ersten eigenen Zuordnung, '' ohne Artikel. */
function mainArticleLabel(state: DocumentState, deviceId: EntityId): string {
  const usage = resolveDeviceUsages(state, [deviceId]).usages.find(
    (u) =>
      u.origin === 'own' &&
      u.accessoryOf === null &&
      u.bridgeId === null &&
      u.stripEntryId === null,
  );
  const article = usage === undefined ? undefined : state.articles.get(usage.articleId);
  return article === undefined ? '' : `${article.manufacturer} ${article.orderNumber}`;
}

/** Gruppe „Schrankaufbau“ eines platzierten Betriebsmittels (M8); leer ohne Platzierung. */
function cabinetPlacementFields(state: DocumentState, d: Device): Entry[] {
  const placement = state.getPlacementByDevice(d.id);
  if (placement === undefined) return [];
  const mount = placement.mount;
  const rail = mount.type === 'rail' ? state.cabinetRails.get(mount.railId) : undefined;
  const surfaceId = mount.type === 'surface' ? mount.surfaceId : rail?.surfaceId;
  const surface = surfaceId === undefined ? undefined : state.cabinetSurfaces.get(surfaceId);
  const cabinet = surface === undefined ? undefined : state.cabinets.get(surface.cabinetId);
  const group = 'cabinetPlacement';
  const readOnly = (key: string, type: PropertyFieldType, value: PropertyValue): Entry =>
    field(group, `cabinetPlacement.${key}`, type, value, { readOnly: true });
  const out: Entry[] = [
    field(group, 'cabinetPlacement.mount', 'enum', mount.type, {
      readOnly: true,
      options: enumOptions('cabinetMount', ['rail', 'surface', 'notMounted']),
    }),
  ];
  if (mount.type === 'notMounted') return out;
  out.push(
    readOnly('cabinet', 'text', cabinet?.name ?? ''),
    readOnly('surface', 'text', surface?.name ?? ''),
  );
  if (mount.type === 'rail') {
    out.push(
      readOnly('rail', 'text', rail?.name ?? ''),
      readOnly('offset', 'length', mount.offset),
    );
  } else {
    out.push(
      readOnly('positionX', 'length', mount.position.x),
      readOnly('positionY', 'length', mount.position.y),
      readOnly('rotation', 'angle', mount.rotation),
    );
  }
  const size = resolveCabinetDeviceSize(state, d.id);
  out.push(
    readOnly('width', 'length', size.width),
    readOnly('height', 'length', size.height),
    readOnly('depth', 'length', size.depth),
    readOnly(
      'fallbackSize',
      'boolean',
      size.missing.includes('width') || size.missing.includes('height'),
    ),
  );
  // Maßgebend ist der Hauptartikel (ADR 0046); Leisten summieren über ihre Einträge
  if (state.getStripByDevice(d.id)?.kind !== 'terminalStrip') {
    out.push(readOnly('article', 'text', mainArticleLabel(state, d.id)));
  }
  const clearance = placement.clearance ?? state.settings.cabinet.defaultClearance;
  for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
    const value = clearance[side.toLowerCase() as keyof typeof clearance];
    out.push(
      field(group, `cabinetPlacement.clearance${side}`, 'length', value, {
        min: 0,
        max: CabinetLimits.maxClearance,
      }),
    );
  }
  return out;
}

/** Felder der Leiste bzw. des Kabels eines Betriebsmittels (M5). */
function ownerFields(state: DocumentState, d: Device): Entry[] {
  const strip = state.getStripByDevice(d.id);
  if (strip !== undefined) {
    const count = state
      .getStripEntryIds(strip.id)
      .filter((id) => state.stripEntries.get(id)?.kind !== 'accessory').length;
    return [
      field('strip', 'strip.kind', 'enum', strip.kind, {
        readOnly: true,
        options: enumOptions('stripKind', StripKinds),
      }),
      field('strip', 'strip.entryCount', 'integer', count, { readOnly: true }),
    ];
  }
  const cable = state.getCableByDevice(d.id);
  if (cable === undefined) return [];
  const cores: CableCore[] = [];
  for (const id of state.getCableCoreIds(cable.id)) {
    const c = state.cableCores.get(id);
    if (c !== undefined) cores.push(c);
  }
  const types = [...state.cableTypes.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1,
  );
  return [
    field('cable', 'cable.typeId', 'enum', cable.cableTypeId ?? '', {
      options: [
        ...(cable.cableTypeId === null ? [{ value: '', labelKey: 'inspector.option.notSet' }] : []),
        ...types.map((t) => ({ value: t.id, label: t.name })),
      ],
    }),
    field('cable', 'cable.length', 'integer', cable.length, {
      min: 1,
      max: CableLimits.maxLength,
    }),
    field('cable', 'cable.summary', 'text', formatCableCoreSummary(cores, ','), {
      readOnly: true,
    }),
    field('cable', 'cable.coreCount', 'integer', cores.length, { readOnly: true }),
  ];
}

/**
 * Auswahl der Ader einer Leitung (M5): alle Adern aller Kabel, nach Kabelkennzeichen (natürlich), dann
 * Aderreihenfolge; Beschriftung `-W1: 1 (BK)`.
 */
function coreOptions(state: DocumentState): PropertyOption[] {
  let options = coreOptionsCache.get(state);
  if (options === undefined) coreOptionsCache.set(state, (options = buildCoreOptions(state)));
  return options;
}

/** Je Zustand einmal: Bei Mehrfachauswahl fragt jede Leitung nach derselben Liste aller Adern. */
const coreOptionsCache = new WeakMap<DocumentState, PropertyOption[]>();

function buildCoreOptions(state: DocumentState): PropertyOption[] {
  const cables = [...state.cables.values()]
    .map((c) => {
      const d = state.devices.get(c.deviceId);
      const label =
        d === undefined
          ? ''
          : formatDeviceDesignation(d, state.structureNodes, {
              style: state.settings.designationStyle,
              mode: 'full',
            });
      return { c, label };
    })
    .sort(
      (a, b) =>
        naturalCompareDesignation(a.label, b.label) ||
        (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0),
    );
  const out: PropertyOption[] = [{ value: '', labelKey: 'inspector.option.notSet' }];
  for (const { c, label } of cables) {
    for (const id of state.getCableCoreIds(c.id)) {
      const core = state.cableCores.get(id);
      if (core === undefined) continue;
      const color =
        core.color === null || core.color === core.designation ? '' : ` (${core.color})`;
      out.push({ value: core.id, label: `${label}: ${core.designation}${color}` });
    }
  }
  return out;
}

function objectEntries(state: DocumentState, o: PageObject, ctx: PropertySheetContext): Entry[] {
  const out: Entry[] = [
    field('general', 'object.layerId', 'layer', o.layerId, {
      options: layerOptions(state, o.layerId),
    }),
  ];
  switch (o.kind) {
    case 'line':
      out.push(
        field('geometry', 'geometry.start.x', 'length', o.start.x),
        field('geometry', 'geometry.start.y', 'length', o.start.y),
        field('geometry', 'geometry.end.x', 'length', o.end.x),
        field('geometry', 'geometry.end.y', 'length', o.end.y),
        ...strokeFields(o),
      );
      break;
    case 'polyline':
      out.push(field('geometry', 'geometry.closed', 'boolean', o.closed), ...strokeFields(o));
      if (o.closed) out.push(field('style', 'style.fill', 'color', o.fill));
      break;
    case 'rectangle':
      out.push(
        field('geometry', 'geometry.origin.x', 'length', o.origin.x),
        field('geometry', 'geometry.origin.y', 'length', o.origin.y),
        field('geometry', 'geometry.width', 'length', o.width, { min: 1 }),
        field('geometry', 'geometry.height', 'length', o.height, { min: 1 }),
        ...strokeFields(o),
        field('style', 'style.fill', 'color', o.fill),
      );
      break;
    case 'image':
      out.push(
        field('geometry', 'geometry.origin.x', 'length', o.origin.x),
        field('geometry', 'geometry.origin.y', 'length', o.origin.y),
        field('geometry', 'geometry.width', 'length', o.width, { min: ImageLimits.minEdge }),
        field('geometry', 'geometry.height', 'length', o.height, { min: ImageLimits.minEdge }),
      );
      break;
    case 'circle':
      out.push(
        field('geometry', 'geometry.center.x', 'length', o.center.x),
        field('geometry', 'geometry.center.y', 'length', o.center.y),
        field('geometry', 'geometry.radius', 'length', o.radius, { min: 1 }),
        ...strokeFields(o),
        field('style', 'style.fill', 'color', o.fill),
      );
      break;
    case 'arc':
      out.push(
        field('geometry', 'geometry.center.x', 'length', o.center.x),
        field('geometry', 'geometry.center.y', 'length', o.center.y),
        field('geometry', 'geometry.radius', 'length', o.radius, { min: 1 }),
        field('geometry', 'arc.startAngle', 'angle', o.startAngle, { min: 0, max: 359_999 }),
        field('geometry', 'arc.sweepAngle', 'angle', o.sweepAngle, { min: -359_999, max: 359_999 }),
        ...strokeFields(o),
      );
      break;
    case 'text':
      out.push(
        field('geometry', 'geometry.position.x', 'length', o.position.x),
        field('geometry', 'geometry.position.y', 'length', o.position.y),
        field('text', 'text.content', 'multilineText', o.content, {
          maxLength: PageObjectLimits.maxTextLength,
        }),
        field('text', 'text.height', 'length', o.height, {
          min: PageObjectLimits.minTextHeight,
          max: PageObjectLimits.maxTextHeight,
        }),
        field('text', 'text.rotation', 'angle', o.rotation, { min: 0, max: 359_999 }),
        field('text', 'text.hAlign', 'enum', o.hAlign, {
          options: enumOptions('hAlign', TextHAligns),
        }),
        field('text', 'text.vAlign', 'enum', o.vAlign, {
          options: enumOptions('vAlign', TextVAligns),
        }),
        field('style', 'text.color', 'color', o.color),
      );
      break;
    case 'dimension':
      out.push(
        field('geometry', 'geometry.start.x', 'length', o.start.x),
        field('geometry', 'geometry.start.y', 'length', o.start.y),
        field('geometry', 'geometry.end.x', 'length', o.end.x),
        field('geometry', 'geometry.end.y', 'length', o.end.y),
        field('dimension', 'dimension.orientation', 'enum', o.orientation, {
          options: enumOptions('dimensionOrientation', DimensionOrientations),
        }),
        field('dimension', 'dimension.offset', 'length', o.offset),
        field('dimension', 'dimension.decimals', 'integer', o.decimals, { min: 0, max: 2 }),
        field('dimension', 'dimension.textOverride', 'text', o.textOverride),
        field('dimension', 'dimension.textHeight', 'length', o.textHeight, {
          min: PageObjectLimits.minTextHeight,
          max: PageObjectLimits.maxTextHeight,
        }),
        ...strokeFields(o),
      );
      break;
    case 'symbol':
      out.push(
        ...symbolFields(state, o),
        ...stripMemberFields(state, o),
        ...plcChannelFields(state, o, ctx),
      );
      break;
    case 'wire':
      if (!isElectricalPage(state, o.pageId)) {
        out.push(...lineFields(o));
        break;
      }
      out.push(...wireFields(o));
      // Ader nur anbieten, wenn das Projekt Kabel hat (oder die Leitung schon eine Ader trägt)
      if (state.cables.size > 0 || o.cableCoreId !== undefined) {
        out.push(
          field('wire', 'wire.cableCoreId', 'enum', o.cableCoreId ?? '', {
            options: coreOptions(state),
          }),
        );
      }
      break;
    case 'cableDefinition':
      out.push(
        field('geometry', 'geometry.start.x', 'length', o.start.x),
        field('geometry', 'geometry.start.y', 'length', o.start.y),
        field('geometry', 'geometry.end.x', 'length', o.end.x),
        field('geometry', 'geometry.end.y', 'length', o.end.y),
        field('cable', 'cableDefinition.labelVisible', 'boolean', o.label?.visible ?? true),
      );
      break;
    case 'junction':
      out.push(
        field('geometry', 'geometry.position.x', 'length', o.position.x),
        field('geometry', 'geometry.position.y', 'length', o.position.y),
        field('junction', 'junction.style', 'enum', o.style, {
          options: enumOptions('junctionStyle', JunctionStyles),
        }),
      );
      break;
    case 'potentialConnector':
    case 'continuation':
      out.push(
        field('geometry', 'geometry.position.x', 'length', o.position.x),
        field('geometry', 'geometry.position.y', 'length', o.position.y),
      );
      if (o.kind === 'potentialConnector') {
        out.push(
          field('connector', 'connector.potentialId', 'enum', o.potentialId, {
            options: [...state.potentials.values()]
              .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1))
              .map((p) => ({ value: p.id, label: p.name })),
          }),
        );
      } else {
        out.push(
          field('connector', 'connector.name', 'text', o.name, {
            maxLength: ConnectorLimits.nameMaxLength,
          }),
        );
      }
      out.push(
        field('connector', 'connector.direction', 'enum', o.direction, {
          options: enumOptions('direction', ConnectionDirections),
        }),
        crossReferenceTargetsField(state, o.id),
      );
      break;
    case 'cabinetView':
      out.push(
        field('cabinetView', 'cabinetView.surface', 'text', surfaceLabel(state, o.surfaceId), {
          readOnly: true,
        }),
        field('cabinetView', 'cabinetView.scale', 'integer', o.scale, {
          min: 1,
          max: CabinetLimits.maxScale,
        }),
        ...CabinetDimensionSets.map((set) =>
          field(
            'cabinetView',
            `cabinetView.dimensions.${set}`,
            'boolean',
            o.dimensions.includes(set),
          ),
        ),
        field('geometry', 'geometry.position.x', 'length', o.position.x),
        field('geometry', 'geometry.position.y', 'length', o.position.y),
      );
      break;
  }
  return out;
}

/** `<Schrank>: <Fläche>`. */
function surfaceLabel(state: DocumentState, surfaceId: EntityId): string {
  const surface = state.cabinetSurfaces.get(surfaceId);
  if (surface === undefined) return '';
  return `${state.cabinets.get(surface.cabinetId)?.name ?? ''}: ${surface.name}`;
}

function articleEntries(state: DocumentState, owner: ArticleOwnerRef): Entry[] {
  return articleFields(state, owner).map((f) => ({ group: 'article', field: f }));
}

function deviceEntries(
  state: DocumentState,
  d: Device,
  ctx: PropertySheetContext,
  withStructure: boolean,
): Entry[] {
  const out: Entry[] = [];
  if (withStructure) {
    out.push(
      field(
        'device',
        'device.designation',
        'designation',
        ctx.formatDesignation(d, { mode: 'full' }),
      ),
    );
  }
  out.push(
    field('device', 'device.description', 'text', d.description, {
      maxLength: DeviceLimits.descriptionMaxLength,
    }),
  );
  if (withStructure) {
    out.push(
      field('device', 'device.functionNodeId', 'structureNode', d.functionNodeId ?? '', {
        options: structureOptions(state, 'function'),
      }),
      field('device', 'device.locationNodeId', 'structureNode', d.locationNodeId ?? '', {
        options: structureOptions(state, 'location'),
      }),
    );
  }
  out.push(
    ...ownerFields(state, d),
    ...plcModuleFields(state, d),
    ...cabinetPlacementFields(state, d),
  );
  const keys = new Set<string>([...KnownDevicePropertyKeys, ...Object.keys(d.properties)]);
  for (const k of [...keys].sort()) {
    out.push(
      field('deviceProperties', `${DevicePropertyPrefix}${k}`, 'text', d.properties[k] ?? '', {
        maxLength: DeviceLimits.propertyValueMaxLength,
        labelKey: `deviceProperties.${k}`,
      }),
    );
  }
  return out;
}

const GROUP_ORDER = [
  'general',
  'device',
  'strip',
  'terminal',
  'plcModule',
  'cabinetPlacement',
  'cabinetView',
  'plcChannel',
  'cable',
  'article',
  'symbol',
  'wire',
  'junction',
  'connector',
  'crossReference',
  'geometry',
  'text',
  'dimension',
  'style',
  'deviceProperties',
];

function mergeEntries(lists: readonly (readonly Entry[])[]): PropertyGroup[] {
  const first = lists[0];
  if (first === undefined) return [];
  const maps = lists.map((l) => new Map(l.map((e) => [e.field.key, e] as const)));
  const merged: Entry[] = [];
  for (const e of first) {
    const all = maps.map((m) => m.get(e.field.key));
    if (all.some((x) => x === undefined)) continue;
    const entries = all as Entry[];
    const same = entries.every((x) => x.field.value === e.field.value);
    merged.push({
      group: e.group,
      field: {
        ...e.field,
        value: same ? e.field.value : { mixed: true },
        readOnly: entries.some((x) => x.field.readOnly),
      },
    });
  }
  const groups = new Map<string, PropertyField[]>();
  for (const e of merged) {
    const list = groups.get(e.group);
    if (list === undefined) groups.set(e.group, [e.field]);
    else list.push(e.field);
  }
  const ids = [...groups.keys()].sort(
    (a, b) =>
      (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || (a < b ? -1 : 1),
  );
  return ids.map((id) => ({ id, labelKey: `inspector.group.${id}`, fields: groups.get(id) ?? [] }));
}

/** Betriebsmittel eines Objekts (Symbolinstanz bzw. Kabeldefinitionslinie) oder `null`. */
export function objectDeviceId(o: PageObject): EntityId | null {
  if (o.kind === 'symbol') return o.deviceId;
  if (o.kind === 'cableDefinition') return o.deviceId;
  return null;
}

function emptySheet(target: PropertyTarget, titleKey: string): PropertySheet {
  return { target, titleKey, count: 0, groups: [] };
}

/**
 * Felder je Ziel (Schlüssel und Verhalten siehe `inspector/keys.ts`). Bei Mehrfachauswahl nur Felder,
 * die ALLE Ziele haben; abweichende Werte als `{ mixed: true }`. Kennzeichen, Funktions- und Ortszuordnung
 * erscheinen nur, wenn alle Instanzen zum selben Betriebsmittel gehören.
 */
export const buildPropertySheet: BuildPropertySheet = (state, target, context) => {
  switch (target.type) {
    case 'page': {
      const p = state.pages.get(target.id);
      if (p === undefined) return emptySheet(target, 'inspector.title.page');
      const entries: Entry[] = [
        field('general', 'page.kind', 'enum', p.kind, {
          readOnly: true,
          options: enumOptions('pageKind', [p.kind]),
        }),
        field('general', 'page.title', 'text', p.title, { maxLength: 200 }),
        field('general', 'page.number', 'integer', p.number, { min: 1, max: 99_999 }),
        field('general', 'page.format', 'enum', p.format, {
          options: PageFormatIds.map((f) => ({ value: f, label: f })),
        }),
        field('general', 'page.orientation', 'enum', p.orientation, {
          options: enumOptions('pageOrientation', PageOrientations),
        }),
        field('general', 'page.functionNodeId', 'structureNode', p.functionNodeId ?? '', {
          options: structureOptions(state, 'function'),
        }),
        field('general', 'page.locationNodeId', 'structureNode', p.locationNodeId ?? '', {
          options: structureOptions(state, 'location'),
        }),
        field('general', 'page.gridSize', 'length', p.gridSize, { min: 10, max: 5_000 }),
        field('general', 'page.templateId', 'enum', p.templateId ?? '', {
          options: [
            { value: '', labelKey: 'inspector.noTemplate' },
            ...[...state.titleBlockTemplates.values()]
              .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
              .map((t) => ({ value: t.id, label: t.name })),
          ],
        }),
      ];
      return {
        target,
        titleKey: 'inspector.title.page',
        count: 1,
        groups: mergeEntries([entries]),
      };
    }
    case 'device': {
      const d = state.devices.get(target.id);
      if (d === undefined) return emptySheet(target, 'inspector.title.device');
      return {
        target,
        titleKey: 'inspector.title.device',
        count: 1,
        groups: mergeEntries([
          [
            ...deviceEntries(state, d, context, true),
            ...articleEntries(state, { kind: 'device', id: d.id }),
          ],
        ]),
      };
    }
    case 'objects': {
      const objects: PageObject[] = [];
      for (const id of new Set<EntityId>(target.ids)) {
        const o = state.pageObjects.get(id);
        if (o !== undefined) objects.push(o);
      }
      if (objects.length === 0) return emptySheet(target, 'inspector.title.objects');
      const kinds = new Set(objects.map((o) => o.kind));
      const only = kinds.size === 1 ? [...kinds][0] : undefined;
      const titleKey = only === undefined ? 'inspector.title.mixed' : `inspector.title.${only}`;
      const deviceIds = objects.map(objectDeviceId);
      const distinct = new Set(deviceIds);
      const lists: Entry[][] = objects.map((o) => {
        const entries = objectEntries(state, o, context);
        const deviceId = objectDeviceId(o);
        if (deviceId !== null) {
          const d = state.devices.get(deviceId);
          if (d !== undefined)
            entries.push(...deviceEntries(state, d, context, distinct.size === 1));
        }
        // M6: Artikel der Klemme/des Pins der Darstellung, sonst des Betriebsmittels
        const entryRefs =
          o.kind === 'symbol' && o.stripAssignments !== undefined
            ? [...new Set(Object.values(o.stripAssignments).map((r) => r.entryId))]
            : [];
        if (entryRefs.length === 1) {
          entries.push(...articleEntries(state, { kind: 'stripEntry', id: entryRefs[0] ?? '' }));
        } else if (deviceId !== null) {
          entries.push(...articleEntries(state, { kind: 'device', id: deviceId }));
        }
        return entries;
      });
      return { target, titleKey, count: objects.length, groups: mergeEntries(lists) };
    }
  }
};
