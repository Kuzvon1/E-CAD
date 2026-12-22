import { computeCabinetWiring } from '../../cabinet/wiring';
import type { CheckContext, Finding, RuleCheckFunction } from './context';

/**
 * `cabinet.ductOverfilled` (M8, ADR 0049): the fill of a duct at its fullest place exceeds the limit of the
 * duct or of the project. The fill comes from `computeCabinetWiring`.
 *
 * Message parameters: `name` (cabinet, surface), `code` (duct), `numbers` („fill / limit“ in %).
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
      if (!fill.exceeded || duct === undefined) continue;
      const surface = state.cabinetSurfaces.get(duct.surfaceId)?.name ?? '';
      findings.push({
        params: {
          name: `${cabinet}, ${surface}`,
          code: duct.name,
          numbers: `${(fill.fillPermille / 10).toFixed(1)} / ${String(fill.limitPercent)}`,
        },
        targets: [
          {
            type: 'cabinetPart',
            surfaceId: duct.surfaceId,
            part: { type: 'duct', id: duct.id },
          },
        ],
      });
    }
  }
  return findings;
};
