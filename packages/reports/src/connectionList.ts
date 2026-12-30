import type {
  BuildConnectionList,
  ConnectionListModel,
  ConnectionListRow,
  EntityId,
  ReportBuildContext,
  ReportWarning,
} from '@ecad/core';
import { coreLabel } from './cablePlan';
import { connectionText, createReportResolver, NoStructure, type Structure } from './resolve';
import { drain, type Steps } from './steps';

/**
 * Verbindungsliste (`BuildConnectionList`, ADR 0030/0032) in der Reihenfolge von
 * `DerivedConnectionModel.connections`. „Von“/„Nach“ und Pfadreferenzen relativ zur Struktur der Seite der
 * Verbindung (erste Seite der Pfadleitungen bzw. der Klemmendarstellungen), Kabel/Ader aus der Ader.
 * Warnzeilen: Aderkonflikt, offenes Ende, kreisschließende Leitung, Stichleitung ohne Ziel.
 */
export function* connectionListSteps(ctx: ReportBuildContext): Steps<ConnectionListModel> {
  const { state, connections } = ctx;
  const r = createReportResolver(ctx);
  const structureOfPage = (pageId: EntityId | undefined): Structure => {
    const page = pageId === undefined ? undefined : state.pages.get(pageId);
    return page === undefined
      ? NoStructure
      : { functionNodeId: page.functionNodeId, locationNodeId: page.locationNodeId };
  };
  const rows: ConnectionListRow[] = [];
  const warnings: ReportWarning[] = [];
  for (const c of connections.connections) {
    yield;
    const rel = structureOfPage(c.pageIds[0]);
    const owner = r.coreOwner(c.cableCoreId);
    const from = r.endpointText(c.from, rel);
    const to = r.endpointText(c.to, rel);
    const fromObjectId = ctx.links === true ? r.endpointObjectId(c.from) : undefined;
    const toObjectId = ctx.links === true ? r.endpointObjectId(c.to) : undefined;
    rows.push({
      position: c.index + 1,
      kind: c.kind,
      from,
      to,
      fromPath: r.endpointPath(c.from, rel),
      toPath: r.endpointPath(c.to, rel),
      ...(fromObjectId === undefined ? {} : { fromObjectId }),
      ...(toObjectId === undefined ? {} : { toObjectId }),
      number: c.number,
      color: c.color,
      crossSection: c.crossSection,
      cable: owner?.device === undefined ? null : r.deviceText(owner.device, rel),
      core: owner === null ? null : owner.core.designation,
    });
    if (c.from.type === 'open' || c.to.type === 'open') {
      warnings.push({
        messageKey: 'warnings.openEnd',
        params: { connection: connectionText(r, c, rel) },
      });
    }
  }
  for (const conflict of connections.coreConflicts) {
    const c = connections.connections[conflict.connectionIndex];
    if (c === undefined) continue;
    const rel = structureOfPage(c.pageIds[0]);
    warnings.push({
      messageKey: 'warnings.coreConflict',
      params: {
        connection: connectionText(r, c, rel),
        cores: conflict.coreIds.map((id) => coreLabel(r, id, rel)).join(', '),
      },
    });
  }
  const wirePage = (wireId: EntityId): string => {
    const o = state.pageObjects.get(wireId);
    return o === undefined ? '' : r.pageText(o.pageId);
  };
  for (const wireId of connections.meshWireIds) {
    warnings.push({ messageKey: 'warnings.meshWire', params: { page: wirePage(wireId) } });
  }
  for (const wireIds of connections.danglingComponents) {
    const first = wireIds[0];
    warnings.push({
      messageKey: 'warnings.danglingWire',
      params: { page: first === undefined ? '' : wirePage(first) },
    });
  }
  return { kind: 'connectionList', rows, warnings };
}

export const buildConnectionList: BuildConnectionList = (ctx) => drain(connectionListSteps(ctx));
