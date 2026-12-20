import type { DeviceCommandFactories } from '../contracts/editing';
import type { WiringCommandFactories } from '../contracts/wiringEditing';
import { placeContinuation, placePotentialConnector, updateConnector } from './connectors';
import { createPotential, deletePotentials, updatePotential } from './potentials';
import {
  drawWire,
  drawWires,
  moveWireSegment,
  reconnectWireEnd,
  rerouteWires,
  setWireVertices,
  updateJunction,
  updateWires,
} from './wires';
import { duplicateObjects, pasteObjects } from './clipboard';
import {
  assignDevice,
  createDevice,
  deleteDevices,
  placeSymbol,
  renumberDevices,
  setMainSymbol,
  updateDevice,
  updateSymbolInstance,
} from './devices';
import {
  deleteProjectSymbols,
  updateProjectSymbolsFromLibrary,
  upsertProjectSymbol,
} from './symbols';
import { transformObjects } from './transform';

/** Alle M2-Fabrikfunktionen als Objekt gemäß Contract `DeviceCommandFactories` (editing.ts). */
export const deviceCommandFactories: DeviceCommandFactories = {
  placeSymbol,
  createDevice,
  updateDevice,
  deleteDevices,
  assignDevice,
  setMainSymbol,
  updateSymbolInstance,
  renumberDevices,
  upsertProjectSymbol,
  deleteProjectSymbols,
  updateProjectSymbolsFromLibrary,
  transformObjects,
  pasteObjects,
  duplicateObjects,
};

/**
 * M3-Fabrikfunktionen gemäß Contract `WiringCommandFactories` (wiringEditing.ts), noch ohne
 * Nummerierung (`numberWires`, `removeWireNumbers` folgen in T1c).
 */
export const wiringCommandFactories: Omit<
  WiringCommandFactories,
  'numberWires' | 'removeWireNumbers'
> = {
  drawWire,
  drawWires,
  updateWires,
  moveWireSegment,
  setWireVertices,
  rerouteWires,
  reconnectWireEnd,
  updateJunction,
  placePotentialConnector,
  placeContinuation,
  updateConnector,
  createPotential,
  updatePotential,
  deletePotentials,
};
