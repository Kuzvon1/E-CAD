import type { BuildCablePlan, BuildConnectionList, BuildTerminalPlan } from '@ecad/core/contracts';
import { buildCablePlan, buildConnectionList, buildTerminalPlan } from '@ecad/reports';

/** Berichtsmodelle aus packages/reports (ADR 0032); austauschbar für Tests. */
export interface ReportModelBuilders {
  readonly terminalPlan: BuildTerminalPlan;
  readonly cablePlan: BuildCablePlan;
  readonly connectionList: BuildConnectionList;
}

export const reportModelBuilders: ReportModelBuilders = {
  terminalPlan: buildTerminalPlan,
  cablePlan: buildCablePlan,
  connectionList: buildConnectionList,
};
