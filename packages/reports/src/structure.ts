import type { EntityId } from '@ecad/core';

/**
 * Strukturknoten einer Leiste/eines Kabels für das Schriftfeld der Berichtsseite (`ReportGroup`,
 * `ReportPageLayout`). Die Modelltypen (`TerminalPlanStrip`, `CablePlanCable`) haben dafür im Contract
 * (noch) kein Feld; die Builder in reports hängen die Knoten als zusätzliche Felder an, `formatReportTable`
 * übernimmt sie, wenn vorhanden (sonst `null`).
 */
export interface ReportGroupStructure {
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
}

/** Strukturknoten eines Modellteils, falls der Builder sie angehängt hat. */
export function groupStructureOf(item: object): ReportGroupStructure {
  const s = item as Partial<Record<keyof ReportGroupStructure, unknown>>;
  return {
    functionNodeId: typeof s.functionNodeId === 'string' ? s.functionNodeId : null,
    locationNodeId: typeof s.locationNodeId === 'string' ? s.locationNodeId : null,
  };
}
