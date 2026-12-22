import {
  buildPlcApc,
  buildPlcExchangeInfo,
  computePlcAssignments,
  createPlcImportCommand,
  exportPlcExchange,
  planPlcImport,
  resolvePlcApc,
} from '@ecad/core';
import type {
  ConnectivityModel,
  CreatePlcImportCommand,
  DocumentState,
  EcadResult,
  PlanPlcImport,
  PlcApcExportNoticeCode,
  PlcApcImportNoticeCode,
  PlcApcModel,
  PlcApcNotice,
  PlcExchangeInfoMap,
  PlcExchangeModel,
} from '@ecad/core/contracts';

/**
 * core-Funktionen der Austauschdialoge (ADR 0042), als Schnittstelle hereingereicht: `exportPlcExchange`,
 * `buildPlcExchangeInfo` (mit `computePlcAssignments`), `planPlcImport`, `createPlcImportCommand`; für AR APC
 * `buildPlcApc` und `resolvePlcApc` (ADR 0057).
 */
export interface PlcExchangeBackend {
  /** Fehler `VALIDATION_FAILED`, z. B. `params.reason = 'missingProductCode'` mit `count` und `device`. */
  readonly exportModel: (state: DocumentState) => EcadResult<PlcExchangeModel>;
  readonly exportInfo: (
    state: DocumentState,
    connectivity: ConnectivityModel,
  ) => PlcExchangeInfoMap;
  /** Fehler wie `exportModel`, dazu `reason` `noStation`. */
  readonly exportApc: (
    state: DocumentState,
    connectivity: ConnectivityModel,
    projectName: string,
  ) => EcadResult<{
    readonly model: PlcApcModel;
    readonly notices: readonly PlcApcNotice<PlcApcExportNoticeCode>[];
  }>;
  /** Datei nach AR APC → Austauschmodell für dieses Projekt. */
  readonly resolveImport: (
    state: DocumentState,
    model: PlcApcModel,
    connectivity: ConnectivityModel,
  ) => EcadResult<{
    readonly model: PlcExchangeModel;
    readonly notices: readonly PlcApcNotice<PlcApcImportNoticeCode>[];
  }>;
  readonly planImport: PlanPlcImport;
  readonly importCommand: CreatePlcImportCommand;
}

export const plcExchangeBackend: PlcExchangeBackend = {
  exportModel: exportPlcExchange,
  exportInfo: (state, connectivity) =>
    buildPlcExchangeInfo(state, computePlcAssignments(state, connectivity)),
  exportApc: (state, connectivity, projectName) =>
    buildPlcApc({
      state,
      projectName,
      assignments: computePlcAssignments(state, connectivity),
    }),
  resolveImport: (state, model, connectivity) =>
    resolvePlcApc(state, model, computePlcAssignments(state, connectivity)),
  planImport: planPlcImport,
  importCommand: createPlcImportCommand,
};
