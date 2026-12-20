import { builtinLibrary } from '../../../symbols/src/index';
import type { CircuitSchematicFixture, DocumentState, NetlistFile } from '../../src/index';
import {
  buildNetlist,
  computeConnectivity,
  createDeviceDesignationFormatter,
  serializeNetlist,
} from '../../src/index';
import { buildCircuitDocument } from '../../src/test-support/index';
import motorStarterDevices from '../fixtures/circuits/motor-starter.devices.json';
import motorStarterNetlistText from '../fixtures/circuits/motor-starter.netlist.json?raw';
import motorStarterSchematic from '../fixtures/circuits/motor-starter.schematic.json';
import reversingStarterDevices from '../fixtures/circuits/reversing-starter.devices.json';
import reversingStarterNetlistText from '../fixtures/circuits/reversing-starter.netlist.json?raw';
import reversingStarterSchematic from '../fixtures/circuits/reversing-starter.schematic.json';
import starDeltaDevices from '../fixtures/circuits/star-delta.devices.json';
import starDeltaNetlistText from '../fixtures/circuits/star-delta.netlist.json?raw';
import starDeltaSchematic from '../fixtures/circuits/star-delta.schematic.json';

export interface CircuitCase {
  readonly name: string;
  readonly devices: {
    readonly devices: readonly {
      readonly productCode: string;
      readonly symbols: readonly { readonly ref: string }[];
    }[];
    readonly nets: readonly { readonly nodes: readonly string[] }[];
  };
  readonly schematic: CircuitSchematicFixture;
  readonly netlistText: string;
}

export const CIRCUITS: readonly CircuitCase[] = [
  {
    name: 'motor-starter',
    devices: motorStarterDevices,
    schematic: motorStarterSchematic as unknown as CircuitSchematicFixture,
    netlistText: motorStarterNetlistText,
  },
  {
    name: 'reversing-starter',
    devices: reversingStarterDevices,
    schematic: reversingStarterSchematic as unknown as CircuitSchematicFixture,
    netlistText: reversingStarterNetlistText,
  },
  {
    name: 'star-delta',
    devices: starDeltaDevices,
    schematic: starDeltaSchematic as unknown as CircuitSchematicFixture,
    netlistText: starDeltaNetlistText,
  },
];

export function symbolByKey(key: string) {
  return builtinLibrary.symbols.find((s) => s.key === key);
}

/** Zustand einer Testschaltung (wirft bei Fehlern). */
export function circuitState(c: CircuitCase): DocumentState {
  const r = buildCircuitDocument({
    devices: c.devices,
    schematic: c.schematic,
    symbolByKey,
    libraryId: builtinLibrary.libraryId,
    libraryVersion: builtinLibrary.version,
    connectionGrid: builtinLibrary.connectionGrid,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Netzliste eines Zustands über die vollständige Berechnung. */
export function netlistOf(state: DocumentState): NetlistFile {
  return buildNetlist({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
}

export const netlistTextOf = (state: DocumentState): string => serializeNetlist(netlistOf(state));
