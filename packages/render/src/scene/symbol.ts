import type {
  Box,
  Color,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  Layer,
  PageObject,
  ResolvedStroke,
  ResolvedSymbolText,
  SymbolDefinition,
  SymbolGraphic,
  SymbolInstanceLayout,
  SymbolInstanceObject,
  SymbolPreviewList,
  SymbolStroke,
  TextMetricsProvider,
  Vec2,
} from '@ecad/core';
import {
  BuiltinIds,
  FunctionDefinitions,
  SymbolDefaults,
  approximateTextMetrics,
  layoutSymbolInstance,
} from '@ecad/core';
import { FallbackStroke } from './constants';
import { r } from './round';
import { textCommands } from './text';

/** Eingaben für den Symbolaufbau (Teilmenge von `ObjectBuildContext`). */
export interface SymbolBuildContext {
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly metrics: TextMetricsProvider;
  readonly purpose?: 'screen' | 'print' | undefined;
}

export type PlainGraphic = Exclude<SymbolGraphic, { kind: 'text' }>;

const TextLayerIds = {
  instance: null,
  deviceTexts: BuiltinIds.layers.deviceTexts,
  connectionNames: BuiltinIds.layers.connectionNames,
} as const;

/** Ist der Layer für den Zweck sichtbar (Bildschirm: `visible`, Druck: `printable`)? Unbekannt = ja. */
export function isLayerShown(
  layers: ReadonlyMap<EntityId, Layer>,
  layerId: EntityId,
  purpose: 'screen' | 'print' | undefined,
): boolean {
  const l = layers.get(layerId);
  if (!l) return true;
  return purpose === 'print' ? l.printable : l.visible;
}

export function symbolStroke(
  s: SymbolStroke,
  layer: Layer | undefined,
  colorOverride: Color | null,
): ResolvedStroke {
  return {
    color: colorOverride ?? layer?.color ?? FallbackStroke.color,
    width: Math.max(1, r(s.width ?? SymbolDefaults.lineWidth)),
    lineType: s.lineType ?? layer?.lineType ?? FallbackStroke.lineType,
  };
}

export function graphicCommand(g: PlainGraphic, stroke: ResolvedStroke): DrawCommand {
  switch (g.kind) {
    case 'line':
      return {
        op: 'line',
        x1: r(g.start.x),
        y1: r(g.start.y),
        x2: r(g.end.x),
        y2: r(g.end.y),
        stroke,
      };
    case 'polyline': {
      const points: number[] = [];
      for (const p of g.points) points.push(r(p.x), r(p.y));
      return {
        op: 'polyline',
        points,
        closed: g.closed,
        stroke,
        fill: g.closed && g.filled ? stroke.color : null,
      };
    }
    case 'rectangle':
      return {
        op: 'rect',
        x: r(g.origin.x),
        y: r(g.origin.y),
        width: r(g.width),
        height: r(g.height),
        stroke,
        fill: g.filled ? stroke.color : null,
      };
    case 'circle':
      return {
        op: 'circle',
        cx: r(g.center.x),
        cy: r(g.center.y),
        r: r(g.radius),
        stroke,
        fill: g.filled ? stroke.color : null,
      };
    case 'arc':
      return {
        op: 'arc',
        cx: r(g.center.x),
        cy: r(g.center.y),
        r: r(g.radius),
        startAngle: r(g.startAngle),
        sweepAngle: r(g.sweepAngle),
        stroke,
      };
  }
}

function textCmds(
  t: ResolvedSymbolText,
  color: Color,
  metrics: TextMetricsProvider,
): DrawCommand[] {
  return textCommands(
    {
      position: t.position,
      content: t.content,
      height: t.height,
      rotation: t.rotation,
      hAlign: t.hAlign,
      vAlign: t.vAlign,
      font: 'standard',
    },
    color,
    metrics,
  );
}

/**
 * Zeichenbefehle einer aufgelösten Instanz: erst Grafik (Layer der Instanz), dann Texte in Layout-Reihenfolge
 * (feste Texte, Gerätetexte, Anschlussbezeichnungen). Texte unsichtbarer/nicht druckbarer Text-Layer entfallen.
 */
export function symbolLayoutCommands(
  layout: SymbolInstanceLayout,
  instanceLayerId: EntityId,
  ctx: SymbolBuildContext,
): DrawCommand[] {
  const instLayer = ctx.layers.get(instanceLayerId);
  const out: DrawCommand[] = [];
  for (const g of layout.graphics) {
    out.push(
      graphicCommand(g as PlainGraphic, symbolStroke((g as PlainGraphic).stroke, instLayer, null)),
    );
  }
  for (const t of layout.texts) {
    const layerId = TextLayerIds[t.layer] ?? instanceLayerId;
    if (layerId !== instanceLayerId && !isLayerShown(ctx.layers, layerId, ctx.purpose)) continue;
    const layer = ctx.layers.get(layerId);
    out.push(...textCmds(t, layer?.color ?? FallbackStroke.color, ctx.metrics));
  }
  return out;
}

/**
 * Ein Display-Item je Symbolinstanz (Quelle `object`, Layer der Instanz, Hüllkörper `layout.bounds`).
 * Fehlt das Projektsymbol (`layout` = null), ist die Befehlsliste leer.
 */
export function buildSymbolItem(
  object: SymbolInstanceObject,
  layout: SymbolInstanceLayout | null,
  ctx: SymbolBuildContext,
): DisplayItem {
  if (layout === null) {
    const { x, y } = object.position;
    return {
      source: { type: 'object', objectId: object.id },
      layerId: object.layerId,
      bounds: { minX: x, minY: y, maxX: x, maxY: y },
      commands: [],
    };
  }
  return {
    source: { type: 'object', objectId: object.id },
    layerId: object.layerId,
    bounds: layout.bounds,
    commands: symbolLayoutCommands(layout, object.layerId, ctx),
  };
}

export interface SymbolPreviewOptions {
  readonly metrics?: TextMetricsProvider | undefined;
  /** Strichfarbe (Standard: Standardfarbe der Seitenlinien). */
  readonly color?: Color | undefined;
  readonly rotation?: 0 | 90_000 | 180_000 | 270_000 | undefined;
  readonly mirrored?: boolean | undefined;
  /** Text je Platzhalter (Schlüssel → Text); Standard siehe `defaultPlaceholderText`. */
  readonly textValues?: Readonly<Record<string, string>> | undefined;
  /** Anschlussbezeichnungen (Standardnamen) mitzeichnen. Standard: ja. */
  readonly showConnectionNames?: boolean | undefined;
}

/** Platzhaltertext einer Textquelle, z. B. `-K?` für das Kennzeichen (Kennbuchstabe aus der Funktionstabelle). */
export function defaultPlaceholderText(def: SymbolDefinition, source: string): string {
  if (source === 'device.designation') {
    return `-${FunctionDefinitions[def.functionKind].letterCodes.singleLetter}?`;
  }
  if (source === 'device.description') return '…';
  // M7: Kanaltexte bleiben leer, statt Symbole mit mehreren Kanälen mit „?“ zu überschreiben
  if (source.startsWith('plc.')) return '';
  return '?';
}

/**
 * Vorschau eines Symbols ohne Seite (Bibliotheksbrowser, Symbol-Editor, Platzieren). Lokale Koordinaten,
 * Ursprung = Einfügepunkt; alles ganzzahlig. Rein und DOM-frei.
 */
export function buildSymbolPreview(
  def: SymbolDefinition,
  options: SymbolPreviewOptions = {},
): SymbolPreviewList {
  const metrics = options.metrics ?? approximateTextMetrics;
  const color = options.color ?? FallbackStroke.color;
  const values: Record<string, string> = {};
  for (const slot of def.textSlots) {
    values[slot.key] = options.textValues?.[slot.key] ?? defaultPlaceholderText(def, slot.source);
  }
  const layout = layoutSymbolInstance(
    {
      position: { x: 0, y: 0 },
      rotation: options.rotation ?? 0,
      mirrored: options.mirrored ?? false,
      connectionNames: {},
      textPlacements: {},
    },
    def,
    values,
    metrics,
  );
  const commands: DrawCommand[] = [];
  for (const g of layout.graphics) {
    const p = g as PlainGraphic;
    commands.push(
      graphicCommand(p, {
        color,
        width: Math.max(1, r(p.stroke.width ?? SymbolDefaults.lineWidth)),
        lineType: p.stroke.lineType ?? 'solid',
      }),
    );
  }
  for (const t of layout.texts) {
    if (t.role === 'connectionName' && options.showConnectionNames === false) continue;
    commands.push(...textCmds(t, color, metrics));
  }
  const bounds: Box = layout.bounds;
  const connections: Vec2[] = layout.connections.map((c) => ({
    x: r(c.position.x),
    y: r(c.position.y),
  }));
  return { bounds, commands, connections };
}

// ---------------------------------------------------------------------------
// Inkrementelle Aktualisierung
// ---------------------------------------------------------------------------

/** Was sich geändert hat: Objekte, Betriebsmittel, Projektsymbole und/oder Potenzialdefinitionen. */
export interface SymbolSceneChange {
  readonly objectIds?: readonly EntityId[] | undefined;
  readonly deviceIds?: readonly EntityId[] | undefined;
  readonly projectSymbolIds?: readonly EntityId[] | undefined;
  /** M3: geänderte Potenzialdefinitionen (Name/Art) → ihre Potenzialverbinder. */
  readonly potentialIds?: readonly EntityId[] | undefined;
  /**
   * M3 (optional): Zustand VOR der Änderung. Damit erkennt die Aktualisierung gelöschte bzw. umgehängte
   * Leitungen und baut die betroffenen Knoten neu (Punkt hängt von der Leitungszahl ab). Fehlt er, werden
   * die Knoten-Anker jeder genannten, noch vorhandenen Leitung vorsichtshalber neu aufgebaut.
   */
  readonly previous?: DocumentState | undefined;
  /**
   * M4 (optional): Objekte mit geänderter Querverweis-Anzeige (`CrossReferenceUpdate.changedObjectIds`);
   * für sie wird nur das Querverweis-Item neu aufgebaut bzw. entfernt (`buildAffectedItems`).
   */
  readonly crossReferenceObjectIds?: Iterable<EntityId> | undefined;
  /** M4 (optional): `CrossReferenceUpdate.all` → alle Querverweis-Items (der Seite) neu. */
  readonly crossReferencesAll?: boolean | undefined;
  /**
   * M5 (optional): geänderte Kabel (Entität `cable`, z. B. Typ übernommen) → ihre Kabeldefinitionslinien.
   * Geänderte Kabel-Devices (Kennzeichen) wirken schon über `deviceIds`.
   */
  readonly cableIds?: readonly EntityId[] | undefined;
  /** M5 (optional): geänderte Kabeltypen (Name) → Kabeldefinitionslinien der Kabel dieses Typs. */
  readonly cableTypeIds?: readonly EntityId[] | undefined;
  /** M5 (optional): geänderte/gelöschte Adern (Kurzaufbau) → Kabeldefinitionslinien ihres Kabels. */
  readonly cableCoreIds?: readonly EntityId[] | undefined;
}

function junctionAnchors(object: PageObject | undefined): EntityId[] {
  if (object?.kind !== 'wire') return [];
  const out: EntityId[] = [];
  for (const end of [object.from, object.to]) {
    if (end.type === 'junction') out.push(end.objectId);
  }
  return out;
}

/**
 * Kabeldefinitionslinien, deren Darstellung von genannten Kabeln, Kabeltypen oder Adern abhängt
 * (Kennzeichen, Typname, Kurzaufbau). Gelöschte Kabel/Adern werden über `previous` aufgelöst.
 */
export function cableDefinitionIdsFor(
  state: DocumentState,
  change: {
    readonly cableIds?: readonly EntityId[] | undefined;
    readonly cableTypeIds?: readonly EntityId[] | undefined;
    readonly cableCoreIds?: readonly EntityId[] | undefined;
    readonly previous?: DocumentState | undefined;
  },
): EntityId[] {
  const out: EntityId[] = [];
  const prev = change.previous;
  const deviceIds = new Set<EntityId>();
  const byCable = (cableId: EntityId): void => {
    const c = state.cables.get(cableId) ?? prev?.cables.get(cableId);
    if (c !== undefined) deviceIds.add(c.deviceId);
  };
  for (const id of change.cableIds ?? []) byCable(id);
  for (const id of change.cableCoreIds ?? []) {
    const core = state.cableCores.get(id) ?? prev?.cableCores.get(id);
    if (core !== undefined) byCable(core.cableId);
  }
  if (change.cableTypeIds !== undefined && change.cableTypeIds.length > 0) {
    const types = new Set(change.cableTypeIds);
    for (const c of state.cables.values()) {
      if (c.cableTypeId !== null && types.has(c.cableTypeId)) deviceIds.add(c.deviceId);
    }
  }
  for (const d of deviceIds) for (const id of state.getCableDefinitionIds(d)) out.push(id);
  return out;
}

/**
 * Alle von einer Änderung betroffenen Objekt-IDs: genannte Objekte, Darstellungen der genannten
 * Betriebsmittel (`getDeviceObjectIds`), Instanzen der genannten Projektsymbole (`getSymbolUsage`),
 * Verbinder genannter Potenziale (`getPotentialConnectorIds`), M5: Kabeldefinitionslinien genannter
 * Kabel-Devices, Kabel, Kabeltypen und Adern (`cableDefinitionIdsFor`); dazu die an genannten Objekten und
 * Instanzen genannter Projektsymbole hängenden Leitungen (`getAttachedWireIds`) und die Knoten an hinzugefügten,
 * gelöschten oder umgehängten Leitungen. Ohne Duplikate, in stabiler Reihenfolge.
 */
export function collectAffectedObjectIds(
  state: DocumentState,
  change: SymbolSceneChange,
): EntityId[] {
  const seen = new Set<EntityId>();
  const withAttached = (id: EntityId): void => {
    seen.add(id);
    for (const w of state.getAttachedWireIds(id)) seen.add(w);
  };
  for (const id of change.objectIds ?? []) {
    withAttached(id);
    const now = state.pageObjects.get(id);
    if (change.previous === undefined) {
      for (const j of junctionAnchors(now)) seen.add(j);
      continue;
    }
    const before = junctionAnchors(change.previous.pageObjects.get(id));
    const after = junctionAnchors(now);
    for (const j of before) if (!after.includes(j)) seen.add(j);
    for (const j of after) if (!before.includes(j)) seen.add(j);
  }
  for (const d of change.deviceIds ?? []) {
    for (const id of state.getDeviceObjectIds(d)) seen.add(id);
    // M5: Kabeldefinitionslinien zeigen das Kennzeichen des Kabel-Devices
    for (const id of state.getCableDefinitionIds(d)) seen.add(id);
  }
  for (const s of change.projectSymbolIds ?? [])
    for (const id of state.getSymbolUsage(s)) withAttached(id);
  for (const p of change.potentialIds ?? [])
    for (const id of state.getPotentialConnectorIds(p)) seen.add(id);
  for (const id of cableDefinitionIdsFor(state, change)) seen.add(id);
  return [...seen];
}
