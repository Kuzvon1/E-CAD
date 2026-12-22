import type { CabinetPartRef } from '../contracts/cabinet';
import type { HitTestCabinetSurface } from '../contracts/cabinetLayout';
import type { Box } from '../contracts/geometry';
import { linearPartBox } from './geometry';
import { railBox } from './layout';

/**
 * Parts under a point of a surface (model coordinates), topmost first: devices, then ducts, then rails. Within
 * one kind the later drawn part (further down / right) comes first.
 */
export const hitTestCabinetSurface: HitTestCabinetSurface = (
  state,
  layout,
  surfaceId,
  point,
  tolerance,
) => {
  const hit = (box: Box): boolean =>
    point.x >= box.minX - tolerance &&
    point.x <= box.maxX + tolerance &&
    point.y >= box.minY - tolerance &&
    point.y <= box.maxY + tolerance;
  const byTopLeft = (a: { box: Box; id: string }, b: { box: Box; id: string }): number =>
    a.box.minY - b.box.minY || a.box.minX - b.box.minX || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const topmost = (
    type: CabinetPartRef['type'],
    parts: { box: Box; id: string }[],
  ): CabinetPartRef[] =>
    parts
      .filter((p) => hit(p.box))
      .sort(byTopLeft)
      .reverse()
      .map((p) => ({ type, id: p.id }));

  const items = layout.items
    .filter((i) => i.surfaceId === surfaceId)
    .map((i) => ({ box: i.box, id: i.placementId }));
  const ducts = state.getCabinetDuctIds(surfaceId).flatMap((id) => {
    const d = state.cabinetDucts.get(id);
    return d === undefined
      ? []
      : [{ id, box: linearPartBox(d.orientation, d.position, d.length, d.faceWidth) }];
  });
  const rails = state.getCabinetRailIds(surfaceId).flatMap((id) => {
    const rail = state.cabinetRails.get(id);
    return rail === undefined ? [] : [{ id, box: railBox(rail) }];
  });
  return [...topmost('placement', items), ...topmost('duct', ducts), ...topmost('rail', rails)];
};
