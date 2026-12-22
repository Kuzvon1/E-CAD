import type {
  ConnectivityModel,
  CreatePlcImportCommand,
  DocumentState,
  EcadResult,
  PlanPlcImport,
  PlcExchangeInfoMap,
  PlcExchangeModel,
} from '@ecad/core/contracts';

/**
 * core-Funktionen der Austauschdialoge (ADR 0042), als Schnittstelle hereingereicht: `exportPlcExchange`,
 * `buildPlcExchangeInfo` (mit `computePlcAssignments`), `planPlcImport`, `createPlcImportCommand`.
 */
export interface PlcExchangeBackend {
  /** Fehler `VALIDATION_FAILED`, z. B. `params.reason = 'missingProductCode'` mit `count` und `device`. */
  readonly exportModel: (state: DocumentState) => EcadResult<PlcExchangeModel>;
  readonly exportInfo: (
    state: DocumentState,
    connectivity: ConnectivityModel,
  ) => PlcExchangeInfoMap;
  readonly planImport: PlanPlcImport;
  readonly importCommand: CreatePlcImportCommand;
}
