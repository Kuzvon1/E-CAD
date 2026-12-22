import type { ResolveWireOuterDiameter } from '../contracts/cabinetLayout';

/** Smallest table entry that fits the cross section; `null` if unknown or larger than the table. */
export const wireOuterDiameter: ResolveWireOuterDiameter = (crossSection, table) => {
  if (crossSection === null) return null;
  let best: (typeof table)[number] | null = null;
  for (const entry of table) {
    if (entry.crossSection < crossSection) continue;
    if (best === null || entry.crossSection < best.crossSection) best = entry;
  }
  return best?.diameter ?? null;
};
