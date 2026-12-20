import type { DocumentState } from '../contracts/commands';
import type { ConnectionEndpoint, ConnectionEndpointKey } from '../contracts/connections';
import type { DeviceDesignationFormatter } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { StripPinRef } from '../contracts/terminals';
import { stripEntryLabel } from '../connectivity/strip';
import { createDeviceDesignationFormatter } from '../rules/deviceDesignation';
import { formatPageDesignationForNetlist } from '../rules/netlistPage';

/**
 * Sortierschlüssel der Endpunkte (Contract `ConnectionEndpointKey`, ADR 0030): formatierter Text wie im
 * Bericht, natürlich sortiert.
 * - `pin`: vollständiges Kennzeichen + `:` + Anschlussbezeichnung; bei Leistenanschlüssen die
 *   Klemmenreferenz (`=A1+S1-X3:5.2`). Ohne Betriebsmittel `:` + Anschlussbezeichnung. Leere
 *   Bezeichnung → `#` + Anschluss-ID (wie die Netzliste).
 * - `stripPin`: Klemmenreferenz.
 * - `potential`: `~` + Potenzialname.
 * - `open`: `~~` + Seitenkennzeichnung der Seite des Objekts.
 */
export function createEndpointKeyer(
  state: DocumentState,
): (endpoint: ConnectionEndpoint) => string {
  const format: DeviceDesignationFormatter = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
    'full',
  );
  const devices = new Map<EntityId, string>();
  const device = (id: EntityId | null): string => {
    if (id === null) return '';
    let s = devices.get(id);
    if (s === undefined) {
      const d = state.devices.get(id);
      s = d === undefined ? '' : format(d, { mode: 'full' });
      devices.set(id, s);
    }
    return s;
  };
  const stripRef = (ref: StripPinRef): string | null => {
    const label = stripEntryLabel(state, ref);
    if (label === null) return null;
    const entry = state.stripEntries.get(ref.entryId);
    const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
    return `${device(strip?.deviceId ?? null)}:${label}`;
  };
  return (endpoint) => {
    switch (endpoint.type) {
      case 'pin': {
        const o = state.pageObjects.get(endpoint.pin.objectId);
        if (o?.kind !== 'symbol') return `:#${endpoint.pin.connectionId}`;
        const ref = o.stripAssignments?.[endpoint.pin.connectionId];
        if (ref !== undefined) {
          const s = stripRef(ref);
          if (s !== null) return s;
        }
        const def = state.projectSymbols.get(o.symbolId)?.definition;
        const c = def?.connections.find((x) => x.id === endpoint.pin.connectionId);
        const name = o.connectionNames[endpoint.pin.connectionId] ?? c?.defaultName ?? '';
        return `${device(o.deviceId)}:${name === '' ? `#${endpoint.pin.connectionId}` : name}`;
      }
      case 'stripPin':
        return stripRef({ entryId: endpoint.entryId, level: endpoint.level }) ?? '';
      case 'potential':
        return `~${state.potentials.get(endpoint.potentialId)?.name ?? ''}`;
      case 'open': {
        const o = state.pageObjects.get(endpoint.objectId);
        return `~~${o === undefined ? '' : formatPageDesignationForNetlist(state, o.pageId)}`;
      }
    }
  };
}

/** Contract `ConnectionEndpointKey`. */
export const connectionEndpointKey: ConnectionEndpointKey = (state, endpoint) =>
  createEndpointKeyer(state)(endpoint);
