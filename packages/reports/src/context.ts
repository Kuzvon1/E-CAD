import {
  computeConnections,
  computeConnectivity,
  createDeviceDesignationFormatter,
} from '@ecad/core';
import type { ConnectivityModel, DocumentState, ReportBuildContext } from '@ecad/core';

/**
 * Baut den `ReportBuildContext` aus einem Zustand: Netze (`computeConnectivity`, falls nicht übergeben),
 * Verbindungen (`computeConnections`) und Kennzeichen-Formatierer. Für Aufrufer ohne eigene Engine
 * (Berichtsfenster, Export, Tests).
 */
export function createReportBuildContext(
  state: DocumentState,
  connectivity: ConnectivityModel = computeConnectivity(state),
): ReportBuildContext {
  return {
    state,
    connectivity,
    connections: computeConnections(state, connectivity),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  };
}
