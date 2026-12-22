import { computeCabinetWiring } from '../../cabinet/wiring';
import type { CheckContext, Finding, RuleCheckFunction } from './context';

/**
 * `cabinet.ductOverfilled` (M8, ADR 0049): the fill of a duct at its fullest place exceeds the limit of the
 * duct or of the project. The fill comes from `computeCabinetWiring`. Wires without a known diameter are not
 * part of the fill; a duct that is not overfilled but holds such wires gets an `info` hint.
 *
 * Message parameters: `name` (cabinet, surface), `code` (duct); `numbers` („fill / limit“ in %), or for the
 * hint (`ruleCheck.cabinet.ductUnknownDiameter`) `number` (wires without diameter).
 */
export const checkCabinetDuctOverfilled: RuleCheckFunction = (ctx: CheckContext): Finding[] => {
  const { state } = ctx;
  // Without a duct there is nothing to fill: do not derive connections and layout.
  if (state.cabinetDucts.size === 0) return [];
  const wiring = computeCabinetWiring(state, ctx.connections(), ctx.cabinetLayout());
  const findings: Finding[] = [];
  for (const [cabinetId, { ducts }] of wiring.cabinets) {
    const cabinet = state.cabinets.get(cabinetId)?.name ?? '';
    for (const fill of ducts) {
      const duct = state.cabinetDucts.get(fill.ductId);
      if (duct === undefined || (!fill.exceeded && fill.unknownDiameterCount === 0)) continue;
      const surface = state.cabinetSurfaces.get(duct.surfaceId)?.name ?? '';
      const where = { name: `${cabinet}, ${surface}`, code: duct.name };
      const targets: Finding['targets'] = [
        { type: 'cabinetPart', surfaceId: duct.surfaceId, part: { type: 'duct', id: duct.id } },
      ];
      findings.push(
        fill.exceeded
          ? {
              params: {
                ...where,
                numbers: `${(fill.fillPermille / 10).toFixed(1)} / ${String(fill.limitPercent)}`,
              },
              targets,
            }
          : {
              params: { ...where, number: String(fill.unknownDiameterCount) },
              targets,
              severity: 'info',
              messageKey: 'ruleCheck.cabinet.ductUnknownDiameter',
            },
      );
    }
  }
  return findings;
};
