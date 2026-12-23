import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import {
  canonicalJson,
  normalizeLoadedSettings,
  normalizeLoadedTemplateReferences,
  type DocumentSnapshot,
  type Device,
  type ProjectSymbol,
  type EntityChange,
  type Layer,
  type Page,
  type PageObject,
  type PotentialDefinition,
  type ProjectProperty,
  type ProjectSettings,
  type BusNetwork,
  type BusNode,
  type Cabinet,
  type CabinetDuct,
  type CabinetPlacement,
  type CabinetRail,
  type CabinetSurface,
  type PlcChannel,
  type PlcModule,
  type PlcStation,
  type StructureNode,
  type TitleBlockTemplate,
  type WireEnd,
  type TerminalType,
  type TerminalStrip,
  type StripEntry,
  type TerminalBridge,
  type CableType,
  type Cable,
  type CableCore,
  type Article,
  type ArticleAssignment,
  type ArticleOwnerKind,
  type ReportTemplate,
  type ReportDefinition,
  normalizeLoadedReportTemplate,
  type CustomRule,
  type RuleException,
  type Revision,
  type Translation,
} from '@ecad/core';

/**
 * Abbildung Entität <-> Tabellenzeile (ADR 0010) als reine Funktionen plus dünne Lese-/Schreibschicht.
 * Die Zeilen werden beim Lesen nur strukturell auf Spaltentypen geprüft; die inhaltliche Prüfung
 * (Wertebereiche, Referenzen, Eindeutigkeit) macht core über `createDocumentState`.
 */

/** Zeile verletzt das Dateiformat (falscher Spaltentyp, ungültiges JSON). Führt zu FILE_CORRUPT. */
export class CorruptRowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorruptRowError';
  }
}

export type Row = Readonly<Record<string, unknown>>;
export type Params = SQLInputValue[];

function text(row: Row, column: string): string {
  const v = row[column];
  if (typeof v === 'string') return v;
  throw new CorruptRowError(`column ${column} is not text`);
}

function textOrNull(row: Row, column: string): string | null {
  const v = row[column];
  if (v === null) return null;
  if (typeof v === 'string') return v;
  throw new CorruptRowError(`column ${column} is not text or NULL`);
}

function int(row: Row, column: string): number {
  const v = row[column];
  if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
  throw new CorruptRowError(`column ${column} is not an integer`);
}

function intOrNull(row: Row, column: string): number | null {
  return row[column] === null ? null : int(row, column);
}

function flag(row: Row, column: string): boolean {
  const v = int(row, column);
  if (v === 0) return false;
  if (v === 1) return true;
  throw new CorruptRowError(`column ${column} is not 0 or 1`);
}

function jsonObject(row: Row, column: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text(row, column));
  } catch (error) {
    if (error instanceof CorruptRowError) throw error;
    throw new CorruptRowError(`column ${column} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CorruptRowError(`column ${column} is not a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

// --- Zeile -> Entität -------------------------------------------------------------------------

/**
 * Einstellungen lesen. Die Gruppe `crossReferences` (Migration 5) ist ladetolerant (ADR 0026): fehlende
 * oder ungültige Felder → Standard; jede Abweichung geht an `onWarning`. Alles andere prüft core streng.
 */
export function rowToSettings(row: Row, onWarning?: (warning: string) => void): ProjectSettings {
  const normalized = normalizeLoadedSettings(jsonObject(row, 'data'));
  if (onWarning !== undefined) for (const w of normalized.warnings) onWarning(w);
  return normalized.value;
}

export function rowToProperty(row: Row): ProjectProperty {
  return { key: text(row, 'key'), value: text(row, 'value') };
}

export function rowToStructureNode(row: Row): StructureNode {
  return {
    id: text(row, 'id'),
    aspect: text(row, 'aspect') as StructureNode['aspect'],
    parentId: textOrNull(row, 'parent_id'),
    code: text(row, 'code'),
    description: text(row, 'description'),
    sortOrder: int(row, 'sort_order'),
  };
}

export function rowToLayer(row: Row): Layer {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    builtinKey: textOrNull(row, 'builtin_key') as Layer['builtinKey'],
    color: text(row, 'color'),
    lineWidth: int(row, 'line_width'),
    lineType: text(row, 'line_type') as Layer['lineType'],
    visible: flag(row, 'visible'),
    locked: flag(row, 'locked'),
    printable: flag(row, 'printable'),
    sortOrder: int(row, 'sort_order'),
  };
}

export function rowToTemplate(row: Row): TitleBlockTemplate {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    builtinKey: textOrNull(row, 'builtin_key'),
    definition: jsonObject(row, 'definition') as unknown as TitleBlockTemplate['definition'],
  };
}

export function rowToPage(row: Row): Page {
  const fieldValues = jsonObject(row, 'field_values');
  return {
    id: text(row, 'id'),
    kind: text(row, 'kind') as Page['kind'],
    functionNodeId: textOrNull(row, 'function_node_id'),
    locationNodeId: textOrNull(row, 'location_node_id'),
    number: int(row, 'number'),
    title: text(row, 'title'),
    format: text(row, 'format') as Page['format'],
    orientation: text(row, 'orientation') as Page['orientation'],
    templateId: textOrNull(row, 'template_id'),
    gridSize: intOrNull(row, 'grid_size'),
    fieldValues: fieldValues as Page['fieldValues'],
  };
}

export function rowToDevice(row: Row): Device {
  return {
    id: text(row, 'id'),
    functionNodeId: textOrNull(row, 'function_node_id'),
    locationNodeId: textOrNull(row, 'location_node_id'),
    productCode: text(row, 'product_code'),
    description: text(row, 'description'),
    properties: jsonObject(row, 'properties') as Device['properties'],
  };
}

export function rowToProjectSymbol(row: Row): ProjectSymbol {
  const definition = jsonObject(row, 'definition') as unknown as ProjectSymbol['definition'];
  // Die Spalte symbol_key (eindeutiger Index) muss zur Definition passen, sonst findet
  // findProjectSymbol das falsche Symbol.
  if (text(row, 'symbol_key') !== definition.key) {
    throw new CorruptRowError('column symbol_key does not match definition.key');
  }
  return {
    id: text(row, 'id'),
    libraryId: text(row, 'library_id'),
    libraryVersion: text(row, 'library_version'),
    connectionGrid: int(row, 'connection_grid'),
    definition,
  };
}

export function rowToPotential(row: Row): PotentialDefinition {
  return {
    ...jsonObject(row, 'data'),
    id: text(row, 'id'),
    name: text(row, 'name'),
    type: text(row, 'type'),
  } as unknown as PotentialDefinition;
}

/**
 * Setzt die Ziel-ID eines Ankers aus der Spalte wieder ein (ADR 0018: in `data` steht sie nicht).
 * Freie Enden haben NULL, alle anderen eine ID; sonst ist die Zeile beschädigt.
 */
function anchorWithTarget(
  data: Record<string, unknown>,
  key: 'from' | 'to',
  target: string | null,
): unknown {
  const end = data[key];
  if (typeof end !== 'object' || end === null || Array.isArray(end)) {
    throw new CorruptRowError(`wire.${key} is not an object`);
  }
  const type = (end as Record<string, unknown>)['type'];
  if (type === 'free') {
    if (target !== null) throw new CorruptRowError(`column ${key}_object_id set for free end`);
    return end;
  }
  if (target === null)
    throw new CorruptRowError(`column ${key}_object_id missing for anchored end`);
  return { ...end, objectId: target };
}

export function rowToPageObject(row: Row): PageObject {
  const data = jsonObject(row, 'data');
  const symbolId = textOrNull(row, 'symbol_id');
  const deviceId = textOrNull(row, 'device_id');
  const fromId = textOrNull(row, 'from_object_id');
  const toId = textOrNull(row, 'to_object_id');
  const potentialId = textOrNull(row, 'potential_id');
  // Spalte erst ab Schema 6 (Migration 6); ältere Zeilen kommen nur über die Migration hierher
  const cableCoreId = row['cable_core_id'] === undefined ? null : textOrNull(row, 'cable_core_id');
  // Spalte erst ab Schema 9 (Migration 9)
  const surfaceId =
    row['cabinet_surface_id'] === undefined ? null : textOrNull(row, 'cabinet_surface_id');
  const kind = text(row, 'kind');
  if (kind !== 'cabinetView' && surfaceId !== null) {
    throw new CorruptRowError('column cabinet_surface_id set on non-view object');
  }
  if (kind === 'cabinetView' && (surfaceId === null || 'surfaceId' in data)) {
    throw new CorruptRowError('cabinet view surface must be stored in column cabinet_surface_id');
  }
  if (kind !== 'wire' && cableCoreId !== null) {
    throw new CorruptRowError('column cable_core_id set on non-wire object');
  }
  if (cableCoreId !== null && 'cableCoreId' in data) {
    throw new CorruptRowError('cableCoreId stored in data');
  }
  if (kind !== 'wire' && (fromId !== null || toId !== null)) {
    throw new CorruptRowError('anchor columns set on non-wire object');
  }
  if (kind !== 'potentialConnector' && potentialId !== null) {
    throw new CorruptRowError('column potential_id set on non-connector object');
  }
  if (kind === 'potentialConnector' && potentialId === null) {
    throw new CorruptRowError('column potential_id missing for potential connector');
  }
  if (kind !== 'symbol' && symbolId !== null) {
    throw new CorruptRowError('column symbol_id set on non-symbol object');
  }
  if (kind !== 'symbol' && kind !== 'cableDefinition' && deviceId !== null) {
    throw new CorruptRowError('column device_id set on object without device');
  }
  if (kind === 'cableDefinition' && (deviceId === null || 'deviceId' in data)) {
    throw new CorruptRowError('cable definition device must be stored in column device_id');
  }
  return {
    ...data,
    // symbol_id/device_id stehen nur als Spalten (ADR 0015); nur Symbolinstanzen haben sie im Objekt
    ...(kind === 'symbol' ? { symbolId, deviceId } : {}),
    // Kabeldefinitionslinie: Kabel-Device ebenfalls nur als Spalte device_id (ADR 0031)
    ...(kind === 'cableDefinition' ? { deviceId } : {}),
    // Anker-Ziele und Potenzial stehen nur als Spalten (ADR 0018)
    ...(kind === 'wire'
      ? { from: anchorWithTarget(data, 'from', fromId), to: anchorWithTarget(data, 'to', toId) }
      : {}),
    ...(kind === 'potentialConnector' ? { potentialId } : {}),
    // Aderzuordnung steht nur als Spalte (ADR 0031); fehlt sie, entfällt das optionale Feld
    ...(cableCoreId !== null ? { cableCoreId } : {}),
    // Fläche einer Ansicht steht nur als Spalte (ADR 0050)
    ...(kind === 'cabinetView' ? { surfaceId } : {}),
    id: text(row, 'id'),
    pageId: text(row, 'page_id'),
    layerId: text(row, 'layer_id'),
    kind: text(row, 'kind'),
    z: int(row, 'z'),
  } as unknown as PageObject;
}

// --- Entität -> Parameter ---------------------------------------------------------------------

export function settingsToData(settings: ProjectSettings): string {
  return canonicalJson(settings);
}

export function structureNodeToParams(n: StructureNode): Params {
  return [n.id, n.aspect, n.parentId, n.code, n.description, n.sortOrder];
}

export function layerToParams(l: Layer): Params {
  return [
    l.id,
    l.name,
    l.builtinKey,
    l.color,
    l.lineWidth,
    l.lineType,
    l.visible ? 1 : 0,
    l.locked ? 1 : 0,
    l.printable ? 1 : 0,
    l.sortOrder,
  ];
}

export function templateToParams(t: TitleBlockTemplate): Params {
  return [t.id, t.name, t.builtinKey, canonicalJson(t.definition)];
}

export function pageToParams(p: Page): Params {
  return [
    p.id,
    p.kind,
    p.functionNodeId,
    p.locationNodeId,
    p.number,
    p.title,
    p.format,
    p.orientation,
    p.templateId,
    p.gridSize,
    canonicalJson(p.fieldValues),
  ];
}

export function deviceToParams(d: Device): Params {
  return [
    d.id,
    d.functionNodeId,
    d.locationNodeId,
    d.productCode,
    d.description,
    canonicalJson(d.properties),
  ];
}

export function projectSymbolToParams(s: ProjectSymbol): Params {
  return [
    s.id,
    s.libraryId,
    s.definition.key,
    s.libraryVersion,
    s.connectionGrid,
    canonicalJson(s.definition),
  ];
}

export function potentialToParams(p: PotentialDefinition): Params {
  const { id, name, type, ...rest } = p;
  return [id, name, type, canonicalJson(rest)];
}

function endTarget(end: WireEnd): string | null {
  return end.type === 'free' ? null : end.objectId;
}

function endWithoutTarget(end: WireEnd): unknown {
  if (end.type === 'free') return end;
  const { objectId: _objectId, ...rest } = end;
  return rest;
}

/**
 * Art-spezifische Felder eines Objekts (alles außer den Spalten `id`, `page_id`, `layer_id`, `kind`, `z`,
 * bei Symbolinstanzen auch `symbol_id`, `device_id`, bei Leitungen die Anker-Ziele und `cable_core_id`,
 * bei Potenzialverbindern `potential_id`, bei Kabeldefinitionslinien `device_id`).
 */
export function pageObjectData(o: PageObject): string {
  const { id: _id, pageId: _pageId, layerId: _layerId, kind: _kind, z: _z, ...rest } = o;
  if (o.kind === 'wire') {
    const { cableCoreId: _c, ...wireRest } = rest as typeof rest & { cableCoreId?: unknown };
    return canonicalJson({
      ...wireRest,
      from: endWithoutTarget(o.from),
      to: endWithoutTarget(o.to),
    });
  }
  if (o.kind === 'potentialConnector') {
    const { potentialId: _p, ...connectorRest } = rest as typeof rest & { potentialId?: unknown };
    return canonicalJson(connectorRest);
  }
  if (o.kind === 'cabinetView') {
    const { surfaceId: _s, ...viewRest } = rest as typeof rest & { surfaceId?: unknown };
    return canonicalJson(viewRest);
  }
  if (o.kind === 'cableDefinition') {
    const { deviceId: _d, ...definitionRest } = rest as typeof rest & { deviceId?: unknown };
    return canonicalJson(definitionRest);
  }
  if ('symbolId' in rest) {
    const {
      symbolId: _s,
      deviceId: _d,
      ...symbolRest
    } = rest as typeof rest & {
      symbolId?: unknown;
      deviceId?: unknown;
    };
    return canonicalJson(symbolRest);
  }
  return canonicalJson(rest);
}

export function pageObjectToParams(o: PageObject): Params {
  return [
    o.id,
    o.pageId,
    o.layerId,
    o.kind,
    o.z,
    pageObjectData(o),
    o.kind === 'symbol' ? o.symbolId : null,
    o.kind === 'symbol' || o.kind === 'cableDefinition' ? o.deviceId : null,
    o.kind === 'wire' ? endTarget(o.from) : null,
    o.kind === 'wire' ? endTarget(o.to) : null,
    o.kind === 'potentialConnector' ? o.potentialId : null,
    o.kind === 'wire' ? (o.cableCoreId ?? null) : null,
    o.kind === 'cabinetView' ? o.surfaceId : null,
  ];
}

// --- Klemmen und Kabel (ADR 0031) -------------------------------------------------------------

/**
 * Spalten einer Klemmen-/Kabeltabelle: Spaltenname → Feld der Entität (Text bzw. Ganzzahl). Alle
 * übrigen Felder stehen in `data`. `nullable` Spalten dürfen NULL sein; `onlyFor` setzt das Feld
 * beim Lesen nur für Einträge dieser Art (sonst muss die Spalte NULL sein).
 */
interface ColumnMap {
  readonly column: string;
  readonly field: string;
  readonly type: 'text' | 'int';
  readonly nullable?: boolean;
  readonly onlyForKind?: string;
}

function rowToEntity(row: Row, columns: readonly ColumnMap[]): unknown {
  const data = jsonObject(row, 'data');
  const out: Record<string, unknown> = { ...data };
  const kind = row['kind'];
  for (const c of columns) {
    if (c.field in data) throw new CorruptRowError(`${c.field} stored in data`);
    const value =
      c.type === 'int'
        ? c.nullable === true
          ? intOrNull(row, c.column)
          : int(row, c.column)
        : c.nullable === true
          ? textOrNull(row, c.column)
          : text(row, c.column);
    if (c.onlyForKind !== undefined && kind !== c.onlyForKind) {
      if (value !== null)
        throw new CorruptRowError(`column ${c.column} set for kind ${String(kind)}`);
      continue;
    }
    out[c.field] = value;
  }
  return out;
}

function entityToParams(entity: object, columns: readonly ColumnMap[]): Params {
  const values = entity as Record<string, unknown>;
  const params: Params = columns.map((c) => {
    const v = values[c.field];
    return v === undefined ? null : (v as SQLInputValue);
  });
  const fields = new Set<string>(columns.map((c) => c.field));
  params.push(
    canonicalJson(Object.fromEntries(Object.entries(values).filter(([k]) => !fields.has(k)))),
  );
  return params;
}

const TERMINAL_COLUMNS = {
  terminalType: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  terminalStrip: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'device_id', field: 'deviceId', type: 'text' },
    { column: 'kind', field: 'kind', type: 'text' },
  ],
  stripEntry: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'strip_id', field: 'stripId', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
    { column: 'kind', field: 'kind', type: 'text' },
    {
      column: 'terminal_type_id',
      field: 'terminalTypeId',
      type: 'text',
      nullable: true,
      onlyForKind: 'terminal',
    },
  ],
  terminalBridge: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'strip_id', field: 'stripId', type: 'text' },
  ],
  cableType: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  cable: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'device_id', field: 'deviceId', type: 'text' },
    { column: 'cable_type_id', field: 'cableTypeId', type: 'text', nullable: true },
  ],
  cableCore: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'cable_id', field: 'cableId', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
  ],
} as const satisfies Record<string, readonly ColumnMap[]>;

type TerminalCableKind = keyof typeof TERMINAL_COLUMNS;

export const rowToTerminalType = (row: Row): TerminalType =>
  rowToEntity(row, TERMINAL_COLUMNS.terminalType) as never;
export const rowToTerminalStrip = (row: Row): TerminalStrip =>
  rowToEntity(row, TERMINAL_COLUMNS.terminalStrip) as never;
export const rowToStripEntry = (row: Row): StripEntry =>
  rowToEntity(row, TERMINAL_COLUMNS.stripEntry) as never;
export const rowToTerminalBridge = (row: Row): TerminalBridge =>
  rowToEntity(row, TERMINAL_COLUMNS.terminalBridge) as never;
export const rowToCableType = (row: Row): CableType =>
  rowToEntity(row, TERMINAL_COLUMNS.cableType) as never;
export const rowToCable = (row: Row): Cable => rowToEntity(row, TERMINAL_COLUMNS.cable) as never;
export const rowToCableCore = (row: Row): CableCore =>
  rowToEntity(row, TERMINAL_COLUMNS.cableCore) as never;

export function terminalCableToParams(kind: TerminalCableKind, entity: object): Params {
  return entityToParams(entity, TERMINAL_COLUMNS[kind]);
}

// --- Artikel, Berichtsvorlagen und -definitionen (ADR 0038) ----------------------------------------

const ARTICLE_COLUMNS = {
  article: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'manufacturer', field: 'manufacturer', type: 'text' },
    { column: 'order_number', field: 'orderNumber', type: 'text' },
  ],
  reportTemplate: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
    { column: 'report_kind', field: 'reportKind', type: 'text' },
  ],
  reportDefinition: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'report_kind', field: 'reportKind', type: 'text' },
    { column: 'section', field: 'section', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
    { column: 'template_id', field: 'templateId', type: 'text', nullable: true },
    { column: 'frame_template_id', field: 'frameTemplateId', type: 'text', nullable: true },
  ],
} as const satisfies Record<string, readonly ColumnMap[]>;

type ArticleKindWithColumns = keyof typeof ARTICLE_COLUMNS;

export const rowToArticle = (row: Row): Article =>
  rowToEntity(row, ARTICLE_COLUMNS.article) as never;
export const rowToReportTemplate = (row: Row): ReportTemplate =>
  rowToEntity(row, ARTICLE_COLUMNS.reportTemplate) as never;
export const rowToReportDefinition = (row: Row): ReportDefinition =>
  rowToEntity(row, ARTICLE_COLUMNS.reportDefinition) as never;

/** Besitzerspalte je Besitzerart der Zuordnung (genau eine ist gesetzt, `CHECK` in Migration 7). */
const OWNER_COLUMNS: Readonly<Record<ArticleOwnerKind, string>> = {
  device: 'device_id',
  stripEntry: 'strip_entry_id',
  terminalBridge: 'terminal_bridge_id',
  terminalType: 'terminal_type_id',
  cableType: 'cable_type_id',
};
const OWNER_KINDS = Object.keys(OWNER_COLUMNS) as ArticleOwnerKind[];

export function rowToArticleAssignment(row: Row): ArticleAssignment {
  const data = jsonObject(row, 'data');
  for (const k of ['id', 'articleId', 'owner', 'sortIndex']) {
    if (k in data) throw new CorruptRowError(`${k} stored in data`);
  }
  const kind = text(row, 'owner_kind');
  if (!(OWNER_KINDS as string[]).includes(kind)) {
    throw new CorruptRowError(`unknown owner_kind ${kind}`);
  }
  let ownerId: string | null = null;
  for (const k of OWNER_KINDS) {
    const value = textOrNull(row, OWNER_COLUMNS[k]);
    if (k === kind) ownerId = value;
    else if (value !== null) {
      throw new CorruptRowError(`column ${OWNER_COLUMNS[k]} set for owner_kind ${kind}`);
    }
  }
  if (ownerId === null) throw new CorruptRowError(`owner column missing for owner_kind ${kind}`);
  return {
    ...data,
    id: text(row, 'id'),
    articleId: text(row, 'article_id'),
    owner: { kind: kind as ArticleOwnerKind, id: ownerId },
    sortIndex: int(row, 'sort_index'),
  } as unknown as ArticleAssignment;
}

export function articleAssignmentToParams(a: ArticleAssignment): Params {
  const { id, articleId, owner, sortIndex, ...rest } = a;
  const owners = OWNER_KINDS.map((k) => (k === owner.kind ? owner.id : null));
  return [id, articleId, owner.kind, ...owners, sortIndex, canonicalJson(rest)];
}

export function articleToParams(kind: ArticleKindWithColumns, entity: object): Params {
  return entityToParams(entity, ARTICLE_COLUMNS[kind]);
}

function articleSpec(table: string, kind: ArticleKindWithColumns): TableSpec {
  return {
    table,
    key: 'id',
    columns: [...ARTICLE_COLUMNS[kind].map((c) => c.column), 'data'],
    orderBy: 'id',
  };
}

function terminalSpec(table: string, kind: TerminalCableKind): TableSpec {
  return {
    table,
    key: 'id',
    columns: [...TERMINAL_COLUMNS[kind].map((c) => c.column), 'data'],
    orderBy: 'id',
  };
}

// --- SPS und Bus (ADR 0044) -----------------------------------------------------------------------

const PLC_COLUMNS = {
  plcStation: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
    { column: 'controller_id', field: 'controllerId', type: 'text', nullable: true },
  ],
  plcModule: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'device_id', field: 'deviceId', type: 'text' },
    { column: 'station_id', field: 'stationId', type: 'text', nullable: true },
    { column: 'rack', field: 'rack', type: 'int' },
    { column: 'slot', field: 'slot', type: 'int' },
  ],
  plcChannel: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'module_id', field: 'moduleId', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  busNetwork: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  busNode: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'network_id', field: 'networkId', type: 'text' },
    { column: 'device_id', field: 'deviceId', type: 'text' },
  ],
} as const satisfies Record<string, readonly ColumnMap[]>;

type PlcKind = keyof typeof PLC_COLUMNS;

export const rowToPlcStation = (row: Row): PlcStation =>
  rowToEntity(row, PLC_COLUMNS.plcStation) as never;
export const rowToPlcModule = (row: Row): PlcModule =>
  rowToEntity(row, PLC_COLUMNS.plcModule) as never;
export const rowToPlcChannel = (row: Row): PlcChannel =>
  rowToEntity(row, PLC_COLUMNS.plcChannel) as never;
export const rowToBusNetwork = (row: Row): BusNetwork =>
  rowToEntity(row, PLC_COLUMNS.busNetwork) as never;
export const rowToBusNode = (row: Row): BusNode => rowToEntity(row, PLC_COLUMNS.busNode) as never;

export function plcToParams(kind: PlcKind, entity: object): Params {
  return entityToParams(entity, PLC_COLUMNS[kind]);
}

function plcSpec(table: string, kind: PlcKind): TableSpec {
  return {
    table,
    key: 'id',
    columns: [...PLC_COLUMNS[kind].map((c) => c.column), 'data'],
    orderBy: 'id',
  };
}

// --- Schaltschrankaufbau (ADR 0050) ----------------------------------------------------------------

const CABINET_COLUMNS = {
  cabinet: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
    { column: 'location_node_id', field: 'locationNodeId', type: 'text', nullable: true },
  ],
  cabinetSurface: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'cabinet_id', field: 'cabinetId', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  cabinetRail: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'surface_id', field: 'surfaceId', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  cabinetDuct: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'surface_id', field: 'surfaceId', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
} as const satisfies Record<string, readonly ColumnMap[]>;

type CabinetKindWithColumns = keyof typeof CABINET_COLUMNS;

export const rowToCabinet = (row: Row): Cabinet =>
  rowToEntity(row, CABINET_COLUMNS.cabinet) as never;
export const rowToCabinetSurface = (row: Row): CabinetSurface =>
  rowToEntity(row, CABINET_COLUMNS.cabinetSurface) as never;
export const rowToCabinetRail = (row: Row): CabinetRail =>
  rowToEntity(row, CABINET_COLUMNS.cabinetRail) as never;
export const rowToCabinetDuct = (row: Row): CabinetDuct =>
  rowToEntity(row, CABINET_COLUMNS.cabinetDuct) as never;

export function cabinetToParams(kind: CabinetKindWithColumns, entity: object): Params {
  return entityToParams(entity, CABINET_COLUMNS[kind]);
}

/**
 * Platzierung: Schiene bzw. Fläche stehen nur als Spalten (beide NULL = `notMounted`), der Rest von `mount`
 * und die Abstände in `data`.
 */
export function rowToCabinetPlacement(row: Row): CabinetPlacement {
  const data = jsonObject(row, 'data');
  for (const k of ['id', 'deviceId']) {
    if (k in data) throw new CorruptRowError(`${k} stored in data`);
  }
  const mount = data['mount'];
  if (typeof mount !== 'object' || mount === null || Array.isArray(mount)) {
    throw new CorruptRowError('cabinetPlacement.mount is not an object');
  }
  if ('railId' in mount || 'surfaceId' in mount) {
    throw new CorruptRowError('mount target stored in data');
  }
  const railId = textOrNull(row, 'rail_id');
  const surfaceId = textOrNull(row, 'surface_id');
  const type = (mount as Record<string, unknown>)['type'];
  if ((type === 'rail') !== (railId !== null) || (type === 'surface') !== (surfaceId !== null)) {
    throw new CorruptRowError('columns rail_id/surface_id do not match mount type');
  }
  return {
    ...data,
    id: text(row, 'id'),
    deviceId: text(row, 'device_id'),
    mount: {
      ...mount,
      ...(railId === null ? {} : { railId }),
      ...(surfaceId === null ? {} : { surfaceId }),
    },
  } as unknown as CabinetPlacement;
}

export function cabinetPlacementToParams(p: CabinetPlacement): Params {
  const { id, deviceId, mount, ...rest } = p;
  const { railId, surfaceId, ...mountRest } = mount as typeof mount & {
    railId?: string;
    surfaceId?: string;
  };
  return [
    id,
    deviceId,
    railId ?? null,
    surfaceId ?? null,
    canonicalJson({ ...rest, mount: mountRest }),
  ];
}

function cabinetSpec(table: string, kind: CabinetKindWithColumns): TableSpec {
  return {
    table,
    key: 'id',
    columns: [...CABINET_COLUMNS[kind].map((c) => c.column), 'data'],
    orderBy: 'id',
  };
}

// --- Qualität und Zusammenarbeit (ADR 0064) -------------------------------------------------------

const QUALITY_COLUMNS = {
  customRule: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'name', field: 'name', type: 'text' },
  ],
  ruleException: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'key', field: 'key', type: 'text' },
  ],
  revision: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'label', field: 'label', type: 'text' },
    { column: 'sort_index', field: 'sortIndex', type: 'int' },
    { column: 'state_checksum', field: 'stateChecksum', type: 'text', nullable: true },
  ],
  translation: [
    { column: 'id', field: 'id', type: 'text' },
    { column: 'scope', field: 'scope', type: 'text' },
    { column: 'source', field: 'source', type: 'text' },
  ],
} as const satisfies Record<string, readonly ColumnMap[]>;

type QualityKind = keyof typeof QUALITY_COLUMNS;

export const rowToCustomRule = (row: Row): CustomRule =>
  rowToEntity(row, QUALITY_COLUMNS.customRule) as never;
export const rowToRuleException = (row: Row): RuleException =>
  rowToEntity(row, QUALITY_COLUMNS.ruleException) as never;
export const rowToRevision = (row: Row): Revision =>
  rowToEntity(row, QUALITY_COLUMNS.revision) as never;
export const rowToTranslation = (row: Row): Translation =>
  rowToEntity(row, QUALITY_COLUMNS.translation) as never;

export function qualityToParams(kind: QualityKind, entity: object): Params {
  return entityToParams(entity, QUALITY_COLUMNS[kind]);
}

function qualitySpec(table: string, kind: QualityKind): TableSpec {
  return {
    table,
    key: 'id',
    columns: [...QUALITY_COLUMNS[kind].map((c) => c.column), 'data'],
    orderBy: 'id',
  };
}

// --- Tabellen ---------------------------------------------------------------------------------

interface TableSpec {
  readonly table: string;
  readonly key: string;
  readonly columns: readonly string[];
  readonly orderBy: string;
}

const TABLES = {
  property: {
    table: 'project_property',
    key: 'key',
    columns: ['key', 'value'],
    orderBy: 'key',
  },
  structureNode: {
    table: 'structure_node',
    key: 'id',
    columns: ['id', 'aspect', 'parent_id', 'code', 'description', 'sort_order'],
    orderBy: 'id',
  },
  layer: {
    table: 'layer',
    key: 'id',
    columns: [
      'id',
      'name',
      'builtin_key',
      'color',
      'line_width',
      'line_type',
      'visible',
      'locked',
      'printable',
      'sort_order',
    ],
    orderBy: 'id',
  },
  titleBlockTemplate: {
    table: 'title_block_template',
    key: 'id',
    columns: ['id', 'name', 'builtin_key', 'definition'],
    orderBy: 'id',
  },
  page: {
    table: 'page',
    key: 'id',
    columns: [
      'id',
      'kind',
      'function_node_id',
      'location_node_id',
      'number',
      'title',
      'format',
      'orientation',
      'template_id',
      'grid_size',
      'field_values',
    ],
    orderBy: 'id',
  },
  pageObject: {
    table: 'page_object',
    key: 'id',
    columns: [
      'id',
      'page_id',
      'layer_id',
      'kind',
      'z',
      'data',
      'symbol_id',
      'device_id',
      'from_object_id',
      'to_object_id',
      'potential_id',
      'cable_core_id',
      'cabinet_surface_id',
    ],
    orderBy: 'id',
  },
  device: {
    table: 'device',
    key: 'id',
    columns: [
      'id',
      'function_node_id',
      'location_node_id',
      'product_code',
      'description',
      'properties',
    ],
    orderBy: 'id',
  },
  projectSymbol: {
    table: 'project_symbol',
    key: 'id',
    columns: ['id', 'library_id', 'symbol_key', 'library_version', 'connection_grid', 'definition'],
    orderBy: 'id',
  },
  potential: {
    table: 'potential',
    key: 'id',
    columns: ['id', 'name', 'type', 'data'],
    orderBy: 'id',
  },
  terminalType: terminalSpec('terminal_type', 'terminalType'),
  terminalStrip: terminalSpec('terminal_strip', 'terminalStrip'),
  stripEntry: terminalSpec('strip_entry', 'stripEntry'),
  terminalBridge: terminalSpec('terminal_bridge', 'terminalBridge'),
  cableType: terminalSpec('cable_type', 'cableType'),
  cable: terminalSpec('cable', 'cable'),
  cableCore: terminalSpec('cable_core', 'cableCore'),
  article: articleSpec('article', 'article'),
  articleAssignment: {
    table: 'article_assignment',
    key: 'id',
    columns: [
      'id',
      'article_id',
      'owner_kind',
      ...OWNER_KINDS.map((k) => OWNER_COLUMNS[k]),
      'sort_index',
      'data',
    ],
    orderBy: 'id',
  },
  reportTemplate: articleSpec('report_template', 'reportTemplate'),
  reportDefinition: articleSpec('report_definition', 'reportDefinition'),
  plcStation: plcSpec('plc_station', 'plcStation'),
  plcModule: plcSpec('plc_module', 'plcModule'),
  plcChannel: plcSpec('plc_channel', 'plcChannel'),
  busNetwork: plcSpec('bus_network', 'busNetwork'),
  busNode: plcSpec('bus_node', 'busNode'),
  cabinet: cabinetSpec('cabinet', 'cabinet'),
  cabinetSurface: cabinetSpec('cabinet_surface', 'cabinetSurface'),
  cabinetRail: cabinetSpec('cabinet_rail', 'cabinetRail'),
  cabinetDuct: cabinetSpec('cabinet_duct', 'cabinetDuct'),
  cabinetPlacement: {
    table: 'cabinet_placement',
    key: 'id',
    columns: ['id', 'device_id', 'rail_id', 'surface_id', 'data'],
    orderBy: 'id',
  },
  customRule: qualitySpec('custom_rule', 'customRule'),
  ruleException: qualitySpec('rule_exception', 'ruleException'),
  revision: qualitySpec('revision', 'revision'),
  translation: qualitySpec('translation', 'translation'),
} as const satisfies Record<string, TableSpec>;

function upsertSql(spec: TableSpec): string {
  const placeholders = spec.columns.map(() => '?').join(', ');
  const updates = spec.columns
    .filter((c) => c !== spec.key)
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');
  return `INSERT INTO ${spec.table} (${spec.columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${spec.key}) DO UPDATE SET ${updates}`;
}

// --- Lesen ------------------------------------------------------------------------------------

/** Liest alle Dokumentzeilen (sortiert nach ID bzw. Schlüssel). Wirft `CorruptRowError`. */
export function readDocumentRows(
  db: DatabaseSync,
  onWarning?: (warning: string) => void,
): Omit<DocumentSnapshot, 'sessionId' | 'revision'> {
  const all = (spec: TableSpec): Row[] =>
    db.prepare(`SELECT * FROM ${spec.table} ORDER BY ${spec.orderBy}`).all();
  const settingsRows = db.prepare('SELECT data FROM project_settings WHERE id = 1').all();
  const settingsRow = settingsRows[0];
  if (settingsRow === undefined) throw new CorruptRowError('project_settings row missing');
  const titleBlockTemplates = all(TABLES.titleBlockTemplate).map(rowToTemplate);
  // Vorlagenreferenz der Berichte ladetolerant (fehlende Vorlage → Standard, mit Warnung)
  const templateIds = new Set(titleBlockTemplates.map((t) => t.id));
  const settings = normalizeLoadedTemplateReferences(rowToSettings(settingsRow, onWarning), (id) =>
    templateIds.has(id),
  );
  if (onWarning !== undefined) for (const w of settings.warnings) onWarning(w);
  return {
    settings: settings.value,
    properties: all(TABLES.property).map(rowToProperty),
    structureNodes: all(TABLES.structureNode).map(rowToStructureNode),
    layers: all(TABLES.layer).map(rowToLayer),
    titleBlockTemplates,
    pages: all(TABLES.page).map(rowToPage),
    pageObjects: all(TABLES.pageObject).map(rowToPageObject),
    devices: all(TABLES.device).map(rowToDevice),
    projectSymbols: all(TABLES.projectSymbol).map(rowToProjectSymbol),
    potentials: all(TABLES.potential).map(rowToPotential),
    terminalTypes: all(TABLES.terminalType).map(rowToTerminalType),
    terminalStrips: all(TABLES.terminalStrip).map(rowToTerminalStrip),
    stripEntries: all(TABLES.stripEntry).map(rowToStripEntry),
    terminalBridges: all(TABLES.terminalBridge).map(rowToTerminalBridge),
    cableTypes: all(TABLES.cableType).map(rowToCableType),
    cables: all(TABLES.cable).map(rowToCable),
    cableCores: all(TABLES.cableCore).map(rowToCableCore),
    articles: all(TABLES.article).map(rowToArticle),
    articleAssignments: all(TABLES.articleAssignment).map(rowToArticleAssignment),
    reportTemplates: all(TABLES.reportTemplate).map((row) => {
      // Vorlagen dürfen ältere/neuere Spalten nennen: unbekannte Schlüssel entfallen mit Warnung (ADR 0038)
      const normalized = normalizeLoadedReportTemplate(rowToReportTemplate(row));
      if (onWarning !== undefined) for (const w of normalized.warnings) onWarning(w);
      return normalized.value;
    }),
    reportDefinitions: all(TABLES.reportDefinition).map(rowToReportDefinition),
    plcStations: all(TABLES.plcStation).map(rowToPlcStation),
    plcModules: all(TABLES.plcModule).map(rowToPlcModule),
    plcChannels: all(TABLES.plcChannel).map(rowToPlcChannel),
    busNetworks: all(TABLES.busNetwork).map(rowToBusNetwork),
    busNodes: all(TABLES.busNode).map(rowToBusNode),
    cabinets: all(TABLES.cabinet).map(rowToCabinet),
    cabinetSurfaces: all(TABLES.cabinetSurface).map(rowToCabinetSurface),
    cabinetRails: all(TABLES.cabinetRail).map(rowToCabinetRail),
    cabinetDucts: all(TABLES.cabinetDuct).map(rowToCabinetDuct),
    cabinetPlacements: all(TABLES.cabinetPlacement).map(rowToCabinetPlacement),
    customRules: all(TABLES.customRule).map(rowToCustomRule),
    ruleExceptions: all(TABLES.ruleException).map(rowToRuleException),
    revisions: all(TABLES.revision).map(rowToRevision),
    translations: all(TABLES.translation).map(rowToTranslation),
  };
}

// --- Schreiben --------------------------------------------------------------------------------

interface UniqueColumn {
  readonly column: string;
  /** Feld der Entität; Punkt für eine Ebene tiefer. */
  readonly field: string;
  /** Spalte vom Typ INTEGER: freier Platzhalter ist dann eine negative Zahl. */
  readonly integer?: boolean;
}

/**
 * Nicht verzögerbare eindeutige Indizes (Potenzialname; ab Schema 6 Klemmentyp-/Kabeltypname und das
 * Device je Leiste bzw. Kabel). Werte, die gelöscht oder geändert werden, geben ihren Wert vor dem
 * Schreiben frei, damit ein Tausch innerhalb eines ChangeSets gültig bleibt.
 */
const UNIQUE_COLUMNS = {
  potential: [{ column: 'name', field: 'name' }],
  terminalType: [{ column: 'name', field: 'name' }],
  cableType: [{ column: 'name', field: 'name' }],
  terminalStrip: [{ column: 'device_id', field: 'deviceId' }],
  cable: [{ column: 'device_id', field: 'deviceId' }],
  article: [
    { column: 'manufacturer', field: 'manufacturer' },
    { column: 'order_number', field: 'orderNumber' },
  ],
  reportTemplate: [{ column: 'name', field: 'name' }],
  plcStation: [{ column: 'name', field: 'name' }],
  plcModule: [{ column: 'device_id', field: 'deviceId' }],
  plcChannel: [
    { column: 'module_id', field: 'moduleId' },
    { column: 'name', field: 'name' },
  ],
  busNetwork: [{ column: 'name', field: 'name' }],
  busNode: [
    { column: 'network_id', field: 'networkId' },
    { column: 'device_id', field: 'deviceId' },
  ],
  // location_node_id steckt im eindeutigen Ausdrucksindex (ADR 0050)
  cabinet: [
    { column: 'name', field: 'name' },
    { column: 'location_node_id', field: 'locationNodeId' },
  ],
  cabinetSurface: [
    { column: 'cabinet_id', field: 'cabinetId' },
    { column: 'name', field: 'name' },
  ],
  cabinetRail: [
    { column: 'surface_id', field: 'surfaceId' },
    { column: 'name', field: 'name' },
  ],
  cabinetDuct: [
    { column: 'surface_id', field: 'surfaceId' },
    { column: 'name', field: 'name' },
  ],
  cabinetPlacement: [{ column: 'device_id', field: 'deviceId' }],
  projectSymbol: [
    { column: 'library_id', field: 'libraryId' },
    { column: 'symbol_key', field: 'definition.key' },
  ],
  customRule: [{ column: 'name', field: 'name' }],
  ruleException: [{ column: 'key', field: 'key' }],
  revision: [
    { column: 'label', field: 'label' },
    { column: 'sort_index', field: 'sortIndex', integer: true },
  ],
  translation: [
    { column: 'scope', field: 'scope' },
    { column: 'source', field: 'source' },
  ],
} as const satisfies Record<string, readonly UniqueColumn[]>;

/** Wert eines Felds, auch eine Ebene tiefer (`definition.key`). */
function fieldValue(entity: unknown, field: string): unknown {
  return field
    .split('.')
    .reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], entity);
}

/** Vorbereitete Statements zum Schreiben von Änderungen (pro Sitzung einmal). */
export class ChangeWriter {
  private readonly upserts = new Map<string, StatementSync>();
  private readonly deletes = new Map<string, StatementSync>();
  private readonly updateSettings: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    this.updateSettings = db.prepare('UPDATE project_settings SET data = ? WHERE id = 1');
  }

  private upsert(kind: keyof typeof TABLES): StatementSync {
    let stmt = this.upserts.get(kind);
    if (stmt === undefined) {
      stmt = this.db.prepare(upsertSql(TABLES[kind]));
      this.upserts.set(kind, stmt);
    }
    return stmt;
  }

  private remove(kind: keyof typeof TABLES): StatementSync {
    let stmt = this.deletes.get(kind);
    if (stmt === undefined) {
      const spec = TABLES[kind];
      stmt = this.db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.key} = ?`);
      this.deletes.set(kind, stmt);
    }
    return stmt;
  }

  /**
   * Schreibt alle Änderungen eines ChangeSets. Muss in einer Transaktion laufen. Eindeutige Indizes
   * (`UNIQUE_COLUMNS`) sind nicht verzögerbar: betroffene Zeilen geben ihren Wert deshalb zuerst frei
   * (Tausch zweier Namen in einem ChangeSet ist gültig).
   */
  writeAll(changes: readonly EntityChange[]): void {
    let placeholder = 0;
    for (const c of changes) {
      const unique = UNIQUE_COLUMNS[c.kind as keyof typeof UNIQUE_COLUMNS] as
        readonly UniqueColumn[] | undefined;
      if (unique === undefined || c.before === null) continue;
      const kind = c.kind as keyof typeof UNIQUE_COLUMNS;
      if (c.after === null) this.remove(kind).run(c.id);
      else {
        if (unique.some((u) => fieldValue(c.before, u.field) !== fieldValue(c.after, u.field))) {
          const sets = unique.map((u) => `${u.column} = ?`).join(', ');
          this.db
            .prepare(`UPDATE ${TABLES[kind].table} SET ${sets} WHERE id = ?`)
            .run(
              ...unique.map((u) => (u.integer === true ? --placeholder : `\u0000${c.id}`)),
              c.id,
            );
        }
      }
    }
    for (const c of changes) this.write(c);
  }

  /** Schreibt eine Änderung (Nachher-Zustand bzw. Löschen). Muss in einer Transaktion laufen. */
  write(change: EntityChange): void {
    if (change.kind === 'settings') {
      if (change.after !== null) this.updateSettings.run(settingsToData(change.after));
      return;
    }
    const kind = change.kind;
    if (change.after === null) {
      this.remove(kind).run(change.id);
      return;
    }
    switch (change.kind) {
      case 'property':
        this.upsert('property').run(...([change.after.key, change.after.value] as Params));
        break;
      case 'structureNode':
        this.upsert('structureNode').run(...structureNodeToParams(change.after));
        break;
      case 'layer':
        this.upsert('layer').run(...layerToParams(change.after));
        break;
      case 'titleBlockTemplate':
        this.upsert('titleBlockTemplate').run(...templateToParams(change.after));
        break;
      case 'page':
        this.upsert('page').run(...pageToParams(change.after));
        break;
      case 'pageObject':
        this.upsert('pageObject').run(...pageObjectToParams(change.after));
        break;
      case 'device':
        this.upsert('device').run(...deviceToParams(change.after));
        break;
      case 'projectSymbol':
        this.upsert('projectSymbol').run(...projectSymbolToParams(change.after));
        break;
      case 'potential':
        this.upsert('potential').run(...potentialToParams(change.after));
        break;
      case 'article':
      case 'reportTemplate':
      case 'reportDefinition':
        this.upsert(change.kind).run(...articleToParams(change.kind, change.after));
        break;
      case 'articleAssignment':
        this.upsert('articleAssignment').run(...articleAssignmentToParams(change.after));
        break;
      case 'plcStation':
      case 'plcModule':
      case 'plcChannel':
      case 'busNetwork':
      case 'busNode':
        this.upsert(change.kind).run(...plcToParams(change.kind, change.after));
        break;
      case 'cabinet':
      case 'cabinetSurface':
      case 'cabinetRail':
      case 'cabinetDuct':
        this.upsert(change.kind).run(...cabinetToParams(change.kind, change.after));
        break;
      case 'cabinetPlacement':
        this.upsert('cabinetPlacement').run(...cabinetPlacementToParams(change.after));
        break;
      case 'customRule':
      case 'ruleException':
      case 'revision':
      case 'translation':
        this.upsert(change.kind).run(...qualityToParams(change.kind, change.after));
        break;
      default:
        this.upsert(change.kind).run(...terminalCableToParams(change.kind, change.after));
        break;
    }
  }
}

/** Fügt eine Seite ein (für „Neu“). */
export function insertPage(db: DatabaseSync, page: Page): void {
  db.prepare(upsertSql(TABLES.page)).run(...pageToParams(page));
}

/** Ersetzt die Vorlage mit gleicher ID (für „Neu“: aktuelle Standardvorlage aus core). */
export function upsertTemplate(db: DatabaseSync, template: TitleBlockTemplate): void {
  db.prepare(upsertSql(TABLES.titleBlockTemplate)).run(...templateToParams(template));
}
