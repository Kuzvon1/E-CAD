import type { ChangeSet } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { EntityId, PageFormatId, PageOrientation } from '../contracts/document';
import { BuiltinIds, PageFormats } from '../contracts/document';
import {
  CabinetDimensionSets,
  CabinetScalePresets,
  CabinetLimits,
  type CabinetSurface,
} from '../contracts/cabinet';
import { layoutCabinetView } from '../cabinet/viewLayout';
import { approximateTextMetrics } from '../text/metrics';
import type { EcadError, EcadResult } from '../contracts/errors';
import type { Box, Point } from '../contracts/geometry';
import { validateChangeSet } from '../model/changeValidation';
import { ok } from '../result';
import { computeFrameLayout } from '../rules/frameLayout';
import { ChangeBuilder } from './builder';
import { failResult } from './helpers';
import { reject, type CommandErrorKey } from './stripSupport';

/** Shared helpers of the cabinet commands (M8, ADR 0045, 0047). */

/** Drops `undefined` entries of a patch so that they do not overwrite existing fields. */
export function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

const ExtentFields =
  /\.(width|height|length|availableDepth|profileWidth|faceWidth|depth|outer\w+)$/;

/** Model reasons carry no prefix; the user gets `commandErrors.cabinet.<reason>` in every case. */
function cabinetErrorKey(error: EcadError): CommandErrorKey {
  const reason = String(error.params?.['reason']);
  const field = String(error.params?.['field']);
  switch (reason) {
    case 'nameInUse':
      return 'commandErrors.cabinet.nameInUse';
    case 'locationInUse':
      return 'commandErrors.cabinet.locationInUse';
    case 'alreadyPlaced':
      return 'commandErrors.cabinet.alreadyPlaced';
    case 'deviceIsCable':
      return 'commandErrors.cabinet.deviceIsCable';
    case 'unknownReference':
      return 'commandErrors.cabinet.unknownReference';
    case 'inUse':
      return 'commandErrors.cabinet.inUse';
    case 'tooMany':
      return 'commandErrors.cabinet.tooMany';
    case 'tooLong':
      return 'commandErrors.cabinet.tooLong';
    case 'invalidFormat':
      return field.endsWith('.name')
        ? 'commandErrors.cabinet.invalidName'
        : 'commandErrors.cabinet.invalidValue';
    case 'outOfRange':
    case 'notInteger':
      return ExtentFields.test(field)
        ? 'commandErrors.cabinet.invalidExtent'
        : 'commandErrors.cabinet.invalidValue';
    default:
      return 'commandErrors.cabinet.invalidValue';
  }
}

/** Validates the finished ChangeSet and reports violations as cabinet errors. */
export function checkedCabinetChanges(
  state: DocumentState,
  changes: ChangeSet,
): EcadResult<ChangeSet> {
  const r = validateChangeSet(changes, state);
  if (r.ok) return ok(changes);
  return reject(cabinetErrorKey(r.error), { field: String(r.error.params?.['field']) });
}

export function cabinetCommand(
  labelKey: string,
  run: (b: ChangeBuilder, newId: () => EntityId) => EcadResult<void>,
): Command {
  return {
    labelKey,
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const r = run(b, generateId);
      if (!r.ok) return r;
      return checkedCabinetChanges(state, b.build());
    },
  };
}

/** Smallest free name `<prefix><n>`. */
export function nextFreeName(prefix: string, taken: readonly { readonly name: string }[]): string {
  const names = new Set(taken.map((t) => t.name));
  let n = 1;
  while (names.has(`${prefix}${String(n)}`)) n++;
  return `${prefix}${String(n)}`;
}

function isLocked(b: ChangeBuilder, layerId: EntityId): boolean {
  return b.state.layers.get(layerId)?.locked === true;
}

/** Deletes a surface with its rails, ducts, placements and views (cascade, ADR 0045). */
export function removeSurfaceContents(b: ChangeBuilder, surfaceId: EntityId): EcadResult<void> {
  for (const view of b.viewsOfSurface(surfaceId)) {
    if (isLocked(b, view.layerId)) return failResult('layerLocked', { id: view.id });
    b.removeObject(view.id);
  }
  for (const rail of b.railsOfSurface(surfaceId)) removeRail(b, rail.id);
  for (const duct of b.ductsOfSurface(surfaceId)) b.remove('cabinetDuct', duct.id);
  for (const p of b.placementsOfSurface(surfaceId)) b.remove('cabinetPlacement', p.id);
  b.remove('cabinetSurface', surfaceId);
  return ok(undefined);
}

/** Deletes a rail; its devices are unplaced afterwards. */
export function removeRail(b: ChangeBuilder, railId: EntityId): void {
  for (const p of b.placementsOfRail(railId)) b.remove('cabinetPlacement', p.id);
  b.remove('cabinetRail', railId);
}

// --- Aufbauplan ----------------------------------------------------------------------------------

/** Free space between two views and between a view and the drawing area, 1/100 mm. */
export const ViewGap = 300;
/** Sheet margin if the page has no usable title block template. */
const PlainMargin = 1_000;

/** Drawing area of a new page: inner frame above the title block. */
export function drawingArea(
  state: DocumentState,
  format: PageFormatId,
  orientation: PageOrientation,
  templateId: EntityId | null,
): Box {
  const paper = PageFormats[format];
  const width = orientation === 'landscape' ? paper.height : paper.width;
  const height = orientation === 'landscape' ? paper.width : paper.height;
  const template =
    templateId === null ? undefined : state.titleBlockTemplates.get(templateId)?.definition;
  if (template !== undefined) {
    const layout = computeFrameLayout(width, height, template.frame, {
      width: template.titleBlock.width,
      height: template.titleBlock.height,
    });
    return {
      minX: layout.inner.x,
      minY: layout.inner.y,
      maxX: layout.inner.x + layout.inner.width,
      maxY: layout.titleBlockOrigin.y,
    };
  }
  return {
    minX: PlainMargin,
    minY: PlainMargin,
    maxX: width - PlainMargin,
    maxY: height - PlainMargin,
  };
}

/**
 * Sheet bounds of each surface view relative to its surface corner: the drawing itself, with all dimension
 * chains and the heading.
 */
function viewExtents(state: DocumentState, surfaces: readonly CabinetSurface[], scale: number) {
  return surfaces.map(
    (s) =>
      layoutCabinetView(
        state,
        { surfaceId: s.id, position: { x: 0, y: 0 }, scale, dimensions: CabinetDimensionSets },
        { metrics: approximateTextMetrics, language: 'de' },
      ).bounds,
  );
}

/**
 * View positions in rows from the top left; surfaces of a row are level with each other. A view that no longer
 * fits beside the others starts a new row. `fits` = everything stays inside the drawing area.
 */
function arrange(
  extents: readonly Box[],
  area: Box,
): { readonly positions: Point[]; readonly fits: boolean } {
  const rows: Box[][] = [];
  let used = 0;
  for (const b of extents) {
    const width = b.maxX - b.minX + ViewGap;
    const row = rows[rows.length - 1];
    if (row === undefined || area.minX + ViewGap + used + width > area.maxX) {
      rows.push([b]);
      used = width;
    } else {
      row.push(b);
      used += width;
    }
  }
  const positions: Point[] = [];
  let fits = true;
  let y = area.minY + ViewGap;
  for (const row of rows) {
    const top = Math.min(...row.map((b) => b.minY));
    const bottom = Math.max(...row.map((b) => b.maxY));
    let x = area.minX + ViewGap;
    for (const b of row) {
      positions.push({ x: x - b.minX, y: y - top });
      x += b.maxX - b.minX + ViewGap;
    }
    y += bottom - top + ViewGap;
    if (x > area.maxX || y > area.maxY) fits = false;
  }
  return { positions, fits };
}

/**
 * Smallest preset denominator at which all views fit on the sheet; beyond the presets every integer up to
 * `CabinetLimits.maxScale`. `null` = they do not fit at any scale (headings do not shrink).
 */
export function autoScale(
  state: DocumentState,
  surfaces: readonly CabinetSurface[],
  area: Box,
): number | null {
  const last = CabinetScalePresets[CabinetScalePresets.length - 1] ?? 1;
  const candidates: number[] = [...CabinetScalePresets];
  for (let n = last + 1; n <= CabinetLimits.maxScale; n++) candidates.push(n);
  return candidates.find((n) => arrange(viewExtents(state, surfaces, n), area).fits) ?? null;
}

/** Top left corners of the surfaces on the sheet, in rows (`arrange`). */
export function viewPositions(
  state: DocumentState,
  surfaces: readonly CabinetSurface[],
  scale: number,
  area: Box,
): Point[] {
  return arrange(viewExtents(state, surfaces, scale), area).positions;
}

export const CabinetLayerId = BuiltinIds.layers.cabinet;
