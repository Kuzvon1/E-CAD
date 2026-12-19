import type { DeviceCommandFactories } from '../contracts/editing';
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
