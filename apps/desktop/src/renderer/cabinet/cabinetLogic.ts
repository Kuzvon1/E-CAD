import {
  buildCabinetTree,
  checkCabinetPlacement,
  createStateDesignationFormatter,
  findCabinetOfDevice,
  linearPartAxis,
  linearPartBox,
  moveParts,
  placeDevices,
  resolveCabinetDeviceSize,
  rotatedSize,
} from '@ecad/core';
import type {
  Box,
  CabinetDuct,
  CabinetIssue,
  CabinetItem,
  CabinetLayoutModel,
  CabinetPartRef,
  CabinetPlacementTarget,
  CabinetRail,
  CabinetSurface,
  CabinetTreeNode,
  CabinetWiringModel,
  Command,
  Coord,
  DocumentState,
  EntityId,
  Point,
} from '@ecad/core/contracts';

/**
 * Logik des Fensters „Schaltschrankaufbau“ (M8 T8) ohne React: Maße als Text, Ablageziele beim Ziehen,
 * Vorschau, Meldungsparameter, Baum. Alle Längen in 1/100 mm.
 */

export type MountTarget = Exclude<CabinetPlacementTarget, { readonly type: 'notMounted' }>;

/** Raster beim Ziehen mit der Maus: 1 mm. */
export const DragGrid = 100;

export function formatMm(value: Coord, language: string): string {
  const text = String(Math.round(value) / 100);
  return language.startsWith('de') ? text.replace('.', ',') : text;
}

/** Millimeter als Text (Komma oder Punkt) → 1/100 mm; `null` = keine Zahl. */
export function parseMm(text: string): Coord | null {
  const trimmed = text.trim().replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return null;
  return Math.round(Number(trimmed) * 100);
}

export function partKey(part: CabinetPartRef): string {
  return `${part.type}:${part.id}`;
}

export function deviceLabel(state: DocumentState, deviceId: EntityId): string {
  const device = state.devices.get(deviceId);
  if (device === undefined) return '';
  return createStateDesignationFormatter(state)(device, { mode: 'full' });
}

export function partName(state: DocumentState, part: CabinetPartRef): string {
  if (part.type === 'rail') return state.cabinetRails.get(part.id)?.name ?? '';
  if (part.type === 'duct') return state.cabinetDucts.get(part.id)?.name ?? '';
  const placement = state.cabinetPlacements.get(part.id);
  return placement === undefined ? '' : deviceLabel(state, placement.deviceId);
}

export function railRect(rail: CabinetRail): Box {
  return linearPartBox(rail.orientation, rail.position, rail.length, rail.profileWidth);
}

export function ductRect(duct: CabinetDuct): Box {
  return linearPartBox(duct.orientation, duct.position, duct.length, duct.faceWidth);
}

export function partRect(
  state: DocumentState,
  layout: CabinetLayoutModel,
  part: CabinetPartRef,
): Box | null {
  if (part.type === 'rail') {
    const rail = state.cabinetRails.get(part.id);
    return rail === undefined ? null : railRect(rail);
  }
  if (part.type === 'duct') {
    const duct = state.cabinetDucts.get(part.id);
    return duct === undefined ? null : ductRect(duct);
  }
  return layout.items.find((i) => i.placementId === part.id)?.box ?? null;
}

export function partSurfaceId(state: DocumentState, part: CabinetPartRef): EntityId | null {
  if (part.type === 'rail') return state.cabinetRails.get(part.id)?.surfaceId ?? null;
  if (part.type === 'duct') return state.cabinetDucts.get(part.id)?.surfaceId ?? null;
  const mount = state.cabinetPlacements.get(part.id)?.mount;
  if (mount?.type === 'surface') return mount.surfaceId;
  if (mount?.type === 'rail') return state.cabinetRails.get(mount.railId)?.surfaceId ?? null;
  return null;
}

function snapTo(value: number, candidates: readonly number[], threshold: number): number {
  let best: number | null = null;
  for (const c of candidates) {
    if (
      Math.abs(c - value) <= threshold &&
      (best === null || Math.abs(c - value) < Math.abs(best - value))
    ) {
      best = c;
    }
  }
  return best ?? Math.round(value / DragGrid) * DragGrid;
}

/**
 * Ablageziel für ein gezogenes Bauteil mit der Mitte `center`: die nächste Schiene, deren Achse innerhalb des
 * Bauteils liegt, sonst die Fläche. Fang an Schienenanfang und -ende und an Nachbarkanten (`threshold`, 0 =
 * aus), sonst Raster 1 mm.
 */
export function dropTarget(
  state: DocumentState,
  layout: CabinetLayoutModel,
  surfaceId: EntityId,
  deviceId: EntityId,
  center: Point,
  threshold: number,
): MountTarget {
  const size = resolveCabinetDeviceSize(state, deviceId);
  const current = state.getPlacementByDevice(deviceId)?.mount;
  let best: { rail: CabinetRail; distance: number } | null = null;
  for (const id of state.getCabinetRailIds(surfaceId)) {
    const rail = state.cabinetRails.get(id);
    if (rail === undefined) continue;
    const horizontal = rail.orientation === 'horizontal';
    const across = horizontal ? center.y : center.x;
    const along = horizontal ? center.x : center.y;
    const start = horizontal ? rail.position.x : rail.position.y;
    if (along < start - size.width / 2 || along > start + rail.length + size.width / 2) continue;
    const distance = Math.abs(across - linearPartAxis(rail.orientation, railRect(rail)));
    if (distance > Math.max(size.height, rail.profileWidth) / 2) continue;
    if (best === null || distance < best.distance) best = { rail, distance };
  }

  if (best !== null) {
    const rail = best.rail;
    const horizontal = rail.orientation === 'horizontal';
    const start = horizontal ? rail.position.x : rail.position.y;
    const raw = (horizontal ? center.x : center.y) - size.width / 2 - start;
    const candidates = [0, rail.length - size.width];
    for (const item of layout.items) {
      if (item.railId !== rail.id || item.deviceId === deviceId) continue;
      const from = (horizontal ? item.box.minX : item.box.minY) - start;
      candidates.push(from + item.size.width, from - size.width);
    }
    return {
      type: 'rail',
      railId: rail.id,
      offset: snapTo(raw, threshold > 0 ? candidates : [], threshold),
      axisOffset: current?.type === 'rail' && current.railId === rail.id ? current.axisOffset : 0,
    };
  }

  const rotation = current?.type === 'surface' ? current.rotation : 0;
  const box = rotatedSize(size.width, size.height, rotation);
  const others = layout.items.filter(
    (i) => i.surfaceId === surfaceId && i.railId === null && i.deviceId !== deviceId,
  );
  const snap = threshold > 0;
  return {
    type: 'surface',
    surfaceId,
    position: {
      x: snapTo(center.x - box.width / 2, snap ? others.map((i) => i.box.minX) : [], threshold),
      y: snapTo(center.y - box.height / 2, snap ? others.map((i) => i.box.minY) : [], threshold),
    },
    rotation,
  };
}

export interface Preview {
  readonly boxes: readonly Box[];
  readonly issues: readonly CabinetIssue[];
  /** `false` = nur die Lage gezeigt, keine Prüfung gerechnet (neutral darstellen). */
  readonly checked: boolean;
}

export function previewDrop(
  state: DocumentState,
  deviceId: EntityId,
  target: MountTarget,
): Preview {
  const result = checkCabinetPlacement(state, [deviceId], target);
  return {
    boxes: result.items.map((i: CabinetItem) => i.box),
    issues: result.issues,
    checked: true,
  };
}

/** Vorschau beim Ziehen und der Befehl beim Loslassen (`null` = nichts ändert sich). */
export interface DragPlan {
  readonly preview: Preview;
  readonly command: Command | null;
}

/**
 * Ziehen gewählter Teile um `delta`. Ein einzelnes Bauteil darf die Schiene wechseln: Ziel aus
 * `dropTarget`, Vorschau und Befehl rechnen mit demselben Ziel. Schienen, Kanäle und mehrere Teile werden
 * gemeinsam verschoben und erst nach dem Loslassen geprüft.
 */
export function planPartsDrag(
  state: DocumentState,
  layout: CabinetLayoutModel,
  surfaceId: EntityId,
  refs: readonly CabinetPartRef[],
  delta: Point,
  snap: number,
): DragPlan | null {
  const moved = delta.x !== 0 || delta.y !== 0;
  const only = refs.length === 1 ? refs[0] : undefined;
  if (only?.type === 'placement') {
    const placement = state.cabinetPlacements.get(only.id);
    const box = partRect(state, layout, only);
    if (placement === undefined || box === null) return null;
    if (!moved) return { preview: { boxes: [box], issues: [], checked: false }, command: null };
    const target = dropTarget(
      state,
      layout,
      surfaceId,
      placement.deviceId,
      { x: (box.minX + box.maxX) / 2 + delta.x, y: (box.minY + box.maxY) / 2 + delta.y },
      snap,
    );
    return {
      preview: previewDrop(state, placement.deviceId, target),
      command: placeDevices([placement.deviceId], target),
    };
  }

  const movedRails = new Set(refs.flatMap((r) => (r.type === 'rail' ? [r.id] : [])));
  const boxes = refs.flatMap((ref): Box[] => {
    const box = partRect(state, layout, ref);
    if (box === null) return [];
    let { x, y } = delta;
    const mount = ref.type === 'placement' ? state.cabinetPlacements.get(ref.id)?.mount : undefined;
    // Bauteile gehen auf ihrer Schiene nur längs mit, außer die Schiene selbst wird bewegt.
    if (mount?.type === 'rail' && !movedRails.has(mount.railId)) {
      if (state.cabinetRails.get(mount.railId)?.orientation === 'horizontal') y = 0;
      else x = 0;
    }
    return [{ minX: box.minX + x, minY: box.minY + y, maxX: box.maxX + x, maxY: box.maxY + y }];
  });
  return {
    preview: { boxes, issues: [], checked: false },
    command: moved ? moveParts(refs, delta) : null,
  };
}

export interface DuctFillRow {
  readonly ductId: EntityId;
  readonly name: string;
  readonly wireCount: number;
  /** Füllgrad in Prozent, Text mit Dezimalzeichen der Sprache. */
  readonly percent: string;
  /** `true` = es fehlen Leitungen in der Summe, der Wert ist eine Untergrenze. */
  readonly atLeast: boolean;
  readonly unknownDiameterCount: number;
  readonly limitPercent: number;
  readonly exceeded: boolean;
}

/**
 * Füllgrad der Kanäle eines Schranks. `unroutedCount`: Leitungen ohne Weg, weil ein Gerät nicht platziert
 * ist; sie fehlen in jedem Kanal des Schranks.
 */
export function ductFill(
  state: DocumentState,
  wiring: CabinetWiringModel,
  cabinetId: EntityId,
  ductIds: readonly EntityId[],
  language: string,
): { readonly rows: readonly DuctFillRow[]; readonly unroutedCount: number } {
  const cabinet = wiring.cabinets.get(cabinetId);
  const unroutedCount = cabinet?.wires.filter((w) => w.lengthStatus === 'notPlaced').length ?? 0;
  const rows = ductIds.flatMap((id): DuctFillRow[] => {
    const fill = cabinet?.ducts.find((d) => d.ductId === id);
    if (fill === undefined) return [];
    const percent = (fill.fillPermille / 10).toFixed(1);
    return [
      {
        ductId: id,
        name: state.cabinetDucts.get(id)?.name ?? '',
        wireCount: fill.wireCount,
        percent: language.startsWith('de') ? percent.replace('.', ',') : percent,
        atLeast: fill.unknownDiameterCount > 0 || unroutedCount > 0,
        unknownDiameterCount: fill.unknownDiameterCount,
        limitPercent: fill.limitPercent,
        exceeded: fill.exceeded,
      },
    ];
  });
  return { rows, unroutedCount };
}

export function worstSeverity(issues: readonly CabinetIssue[]): 'error' | 'warning' | 'ok' {
  if (issues.some((i) => i.severity === 'error')) return 'error';
  return issues.some((i) => i.severity === 'warning') ? 'warning' : 'ok';
}

/** Parameter der Meldungstexte `ruleCheck.cabinet.<code>`, wie in core `cabinetRules`, Zahlen je Sprache. */
export function issueParams(
  state: DocumentState,
  issue: CabinetIssue,
  language: string,
): Record<string, string> {
  const cabinet = state.cabinets.get(issue.cabinetId)?.name ?? '';
  const surface = issue.surfaceId === null ? undefined : state.cabinetSurfaces.get(issue.surfaceId);
  const name = surface === undefined ? cabinet : `${cabinet}, ${surface.name}`;
  const devices = [
    ...issue.parts.filter((p) => p.type === 'placement'),
    ...issue.parts.filter((p) => p.type !== 'placement'),
  ]
    .map((p) => {
      // Vorschau: Platzierungen, die es noch nicht gibt, heißen `preview:<deviceId>`.
      if (p.type === 'placement' && p.id.startsWith('preview:')) {
        return deviceLabel(state, p.id.slice('preview:'.length));
      }
      return partName(state, p);
    })
    .join(', ');
  const mm = (key: string): string => {
    const value = issue.params[key];
    return typeof value === 'number' ? formatMm(value, language) : '?';
  };
  const device = issue.deviceIds.map((id) => deviceLabel(state, id)).join(', ');
  return {
    name,
    devices,
    device,
    number: mm('excess'),
    numbers:
      issue.code === 'clearance'
        ? `${mm('actual')} / ${mm('required')}`
        : `${mm('actual')} / ${mm('available')}`,
  };
}

export type TreeRow =
  | { readonly type: 'cabinet'; readonly id: EntityId; readonly label: string }
  | {
      readonly type: 'surface';
      readonly id: EntityId;
      readonly cabinetId: EntityId;
      readonly label: string;
    }
  | { readonly type: 'rail' | 'duct'; readonly id: EntityId; readonly label: string }
  | {
      readonly type: 'device';
      readonly deviceId: EntityId;
      readonly placementId: EntityId | null;
      readonly label: string;
    }
  | {
      readonly type: 'group';
      readonly id: 'unplaced' | 'notMounted';
      readonly cabinetId: EntityId;
    }
  | {
      readonly type: 'notMounted';
      readonly deviceId: EntityId;
      readonly placementId: EntityId;
      readonly label: string;
    };

/**
 * Zeilen des linken Baums: je Schrank die Flächen mit Schienen, Kanälen und Betriebsmitteln, dann die nicht
 * platzierten und die ausgenommenen („Nicht im Schrankaufbau“).
 */
export function cabinetRows(state: DocumentState): TreeRow[] {
  const rows: TreeRow[] = [];
  const excluded = [...state.cabinetPlacements.values()].filter(
    (p) => p.mount.type === 'notMounted',
  );
  const named = (ids: readonly EntityId[], map: ReadonlyMap<EntityId, { name: string }>) =>
    ids
      .map((id) => ({ id, label: map.get(id)?.name ?? '' }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const device = (node: CabinetTreeNode): TreeRow[] =>
    node.type === 'device'
      ? [
          {
            type: 'device',
            deviceId: node.deviceId,
            placementId: node.placementId,
            label: node.label,
          },
        ]
      : [];
  for (const cabinet of buildCabinetTree(state)) {
    if (cabinet.type !== 'cabinet') continue;
    rows.push({ type: 'cabinet', id: cabinet.cabinetId, label: cabinet.label });
    for (const child of cabinet.children) {
      if (child.type !== 'surface') continue;
      rows.push({
        type: 'surface',
        id: child.surfaceId,
        cabinetId: cabinet.cabinetId,
        label: child.label,
      });
      for (const r of named(state.getCabinetRailIds(child.surfaceId), state.cabinetRails)) {
        rows.push({ type: 'rail', ...r });
      }
      for (const d of named(state.getCabinetDuctIds(child.surfaceId), state.cabinetDucts)) {
        rows.push({ type: 'duct', ...d });
      }
      rows.push(...child.children.flatMap(device));
    }
    const unplaced = cabinet.children.flatMap(device);
    if (unplaced.length > 0) {
      rows.push({ type: 'group', id: 'unplaced', cabinetId: cabinet.cabinetId }, ...unplaced);
    }
    const out = excluded
      .filter((p) => findCabinetOfDevice(state, p.deviceId) === cabinet.cabinetId)
      .map((p) => ({ deviceId: p.deviceId, label: deviceLabel(state, p.deviceId), id: p.id }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    if (out.length > 0) {
      rows.push({ type: 'group', id: 'notMounted', cabinetId: cabinet.cabinetId });
      for (const o of out) {
        rows.push({ type: 'notMounted', deviceId: o.deviceId, placementId: o.id, label: o.label });
      }
    }
  }
  return rows;
}

export interface LinearDraft {
  readonly orientation: 'horizontal' | 'vertical';
  readonly position: Point;
  readonly length: Coord;
}

/** Aus zwei Mauspunkten eine Schiene bzw. einen Kanal: die längere Richtung zählt, der Start liegt auf der Achse. */
export function linearFromDrag(from: Point, to: Point, width: Coord): LinearDraft {
  const round = (v: number): number => Math.round(v / DragGrid) * DragGrid;
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  const length = round(Math.abs(horizontal ? to.x - from.x : to.y - from.y));
  return {
    orientation: horizontal ? 'horizontal' : 'vertical',
    position: horizontal
      ? { x: round(Math.min(from.x, to.x)), y: round(from.y - width / 2) }
      : { x: round(from.x - width / 2), y: round(Math.min(from.y, to.y)) },
    length,
  };
}

/** Vorschlag für eine neue Schiene: unter der untersten, mittig mit 40 mm Rand. */
export function nextRail(
  state: DocumentState,
  surface: CabinetSurface,
): { readonly position: Point; readonly length: Coord } {
  const margin = 4_000;
  const length = Math.max(1_000, surface.width - 2 * margin);
  const ys = state
    .getCabinetRailIds(surface.id)
    .flatMap((id) => state.cabinetRails.get(id)?.position.y ?? []);
  const y = ys.length === 0 ? 10_000 : Math.max(...ys) + 20_000;
  return {
    position: {
      x: Math.round((surface.width - length) / 2),
      y: Math.min(y, Math.max(0, surface.height - 3_500)),
    },
    length,
  };
}
