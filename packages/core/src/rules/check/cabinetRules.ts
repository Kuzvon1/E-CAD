import { cabinetIssueParams } from '../../cabinet/issueParams';
import type { CabinetIssue, CabinetIssueCode } from '../../contracts/cabinetLayout';
import type { ErrorParams } from '../../contracts/errors';
import type { RuleTarget } from '../../contracts/ruleCheck';
import type { CheckContext, Finding, RuleCheckFunction } from './context';

/**
 * Regeln `cabinet.*` (M8, ADR 0048): übernehmen die Befunde von `computeCabinetLayout`.
 * Parameter der Meldungstexte: `cabinetIssueParams`.
 */

function params(ctx: CheckContext, issue: CabinetIssue): ErrorParams {
  return cabinetIssueParams(ctx.state, issue, {
    device: (deviceId) => {
      const device = ctx.state.devices.get(deviceId);
      return device === undefined ? '' : ctx.deviceDesignation(device);
    },
    millimetres: (value) => String(value / 100),
  });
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
        // Größe der Überdeckung: Wächst sie, gilt eine Ausnahme nicht mehr.
        ...(issue.area === null
          ? {}
          : {
              facts: [issue.area.maxX - issue.area.minX, issue.area.maxY - issue.area.minY],
            }),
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
