import type { CabinetCommandFactories } from '../contracts/cabinet';
import type { DeviceCommandFactories } from '../contracts/editing';
import type { PlacementWiringCommandFactories } from '../contracts/placementWiring';
import type { WiringCommandFactories } from '../contracts/wiringEditing';
import { placeContinuation, placePotentialConnector, updateConnector } from './connectors';
import { deleteAndCloseWires } from './closeWires';
import { numberWires, removeWireNumbers } from './numbering';
import { wirePlacedObjects } from './placementWiring';
import { sequenceCommands } from './sequence';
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
  addDuct,
  addRail,
  addSurface,
  createCabinet,
  createLayoutPage,
  deleteCabinet,
  deleteSurface,
  moveParts,
  placeCabinetView,
  placeDevices,
  placePlcRack,
  removeParts,
  setCabinetSettings,
  updateCabinet,
  updateCabinetView,
  updateDuct,
  updatePlacements,
  updateRail,
  updateSurface,
} from './cabinet';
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

/** M3-Fabrikfunktionen gemäß Contract `WiringCommandFactories` (wiringEditing.ts). */
export const wiringCommandFactories: WiringCommandFactories = {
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
  numberWires,
  removeWireNumbers,
};

/** M13-Fabrikfunktionen gemäß Contract `PlacementWiringCommandFactories` (placementWiring.ts). */
export const placementWiringCommandFactories: PlacementWiringCommandFactories = {
  wirePlacedObjects,
  deleteAndCloseWires,
  sequenceCommands,
};

/** M8-Fabrikfunktionen gemäß Contract `CabinetCommandFactories` (cabinet.ts). */
export const cabinetCommandFactories: CabinetCommandFactories = {
  createCabinet,
  updateCabinet,
  deleteCabinet,
  addSurface,
  updateSurface,
  deleteSurface,
  addRail,
  updateRail,
  addDuct,
  updateDuct,
  placeDevices,
  placePlcRack,
  updatePlacements,
  moveParts,
  removeParts,
  createLayoutPage,
  placeCabinetView,
  updateCabinetView,
  setCabinetSettings,
};
