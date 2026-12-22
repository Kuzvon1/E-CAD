import type { CabinetPartRef } from '../../contracts/cabinet';
import type { CabinetIssue, CabinetIssueCode } from '../../contracts/cabinetLayout';
import type { EntityId } from '../../contracts/document';
import type { ErrorParams } from '../../contracts/errors';
import type { RuleTarget } from '../../contracts/ruleCheck';
import type { CheckContext, Finding, RuleCheckFunction } from './context';

/**
 * Regeln `cabinet.*` (M8, ADR 0048): übernehmen die Befunde von `computeCabinetLayout`.
 *
 * Parameter der Meldungstexte: `name` (Schrank bzw. „Schrank, Fläche“), `devices` (Kennzeichen, Schienen- und
 * Kanalnamen), `device` (nur `notPlaced`), `number` (Überstand in mm), `numbers` (zwei Maße in mm, „a / b“).
 */

const millimetres = (value: unknown): string =>
  typeof value === 'number' ? String(value / 100) : '?';

function deviceName(ctx: CheckContext, deviceId: EntityId): string {
  const device = ctx.state.devices.get(deviceId);
  return device === undefined ? '' : ctx.deviceDesignation(device);
}

function partName(ctx: CheckContext, part: CabinetPartRef): string {
  switch (part.type) {
    case 'rail':
      return ctx.state.cabinetRails.get(part.id)?.name ?? '';
    case 'duct':
      return ctx.state.cabinetDucts.get(part.id)?.name ?? '';
    case 'placement': {
      const placement = ctx.state.cabinetPlacements.get(part.id);
      return placement === undefined ? '' : deviceName(ctx, placement.deviceId);
    }
  }
}

function params(ctx: CheckContext, issue: CabinetIssue): ErrorParams {
  const cabinet = ctx.state.cabinets.get(issue.cabinetId)?.name ?? '';
  const surface =
    issue.surfaceId === null ? undefined : ctx.state.cabinetSurfaces.get(issue.surfaceId);
  const name = surface === undefined ? cabinet : `${cabinet}, ${surface.name}`;
  // Devices first, then rails and ducts.
  const devices = [
    ...issue.parts.filter((p) => p.type === 'placement'),
    ...issue.parts.filter((p) => p.type !== 'placement'),
  ]
    .map((p) => partName(ctx, p))
    .join(', ');
  const values = issue.params;
  switch (issue.code) {
    case 'notPlaced':
      return { name, device: issue.deviceIds.map((id) => deviceName(ctx, id)).join(', ') };
    case 'outsideSurface':
    case 'beyondRail':
      return { name, devices, number: millimetres(values['excess']) };
    case 'clearance':
      return {
        name,
        devices,
        numbers: `${millimetres(values['actual'])} / ${millimetres(values['required'])}`,
      };
    case 'depthExceeded':
      return {
        name,
        devices,
        numbers: `${millimetres(values['actual'])} / ${millimetres(values['available'])}`,
      };
    default:
      return { name, devices };
  }
}

function targets(issue: CabinetIssue): RuleTarget[] {
  const { surfaceId } = issue;
  if (surfaceId === null) {
    return issue.deviceIds.map((deviceId) => ({ type: 'device', deviceId }));
  }
  // The first target is the jump target: a device before a rail or duct.
  return [...issue.parts]
    .sort((a, b) => Number(a.type !== 'placement') - Number(b.type !== 'placement'))
    .map((part) => ({ type: 'cabinetPart', surfaceId, part }));
}

function rule(code: CabinetIssueCode): RuleCheckFunction {
  return (ctx: CheckContext): Finding[] => {
    if (ctx.state.cabinets.size === 0) return [];
    return ctx
      .cabinetLayout()
      .issues.filter((issue) => issue.code === code)
      .map((issue) => ({
        params: params(ctx, issue),
        targets: targets(issue),
        severity: issue.severity,
      }));
  };
}

export const checkCabinetOverlap = rule('overlap');
export const checkCabinetOutsideSurface = rule('outsideSurface');
export const checkCabinetBeyondRail = rule('beyondRail');
export const checkCabinetClearance = rule('clearance');
export const checkCabinetDepthExceeded = rule('depthExceeded');
export const checkCabinetSizeMissing = rule('sizeMissing');
export const checkCabinetNotPlaced = rule('notPlaced');
export const checkCabinetLocationMismatch = rule('locationMismatch');
export const checkCabinetDuctOverlap = rule('ductOverlap');
export const checkCabinetPlcSlotOrder = rule('plcSlotOrder');
