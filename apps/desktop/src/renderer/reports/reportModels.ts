import type { BuildCablePlan, BuildConnectionList, BuildTerminalPlan } from '@ecad/core/contracts';

/**
 * Berichtsmodelle aus packages/reports (M5 T9b). Bis T9b gemergt ist, liefern die Platzhalter leere
 * Modelle (Bericht = eine Seite mit Hinweistext); danach werden hier die echten Funktionen eingesetzt.
 */
export interface ReportModelBuilders {
  readonly terminalPlan: BuildTerminalPlan;
  readonly cablePlan: BuildCablePlan;
  readonly connectionList: BuildConnectionList;
}

export const reportModelBuilders: ReportModelBuilders = {
  // M5: T9b – buildTerminalPlan
  terminalPlan: () => ({ kind: 'terminalPlan', strips: [] }),
  // M5: T9b – buildCablePlan
  cablePlan: () => ({ kind: 'cablePlan', cables: [] }),
  // M5: T9b – buildConnectionList
  connectionList: () => ({ kind: 'connectionList', rows: [], warnings: [] }),
};
