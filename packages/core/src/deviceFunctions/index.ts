/**
 * Vorrat eines Betriebsmittels, Belegung, Vergabe, Vorschlag und Tausch (contracts/deviceFunctions.ts, ADR 0086, 0087,
 * 0089). Alles rein; nichts davon wird gespeichert.
 */
export { createDeviceFunctionLookup, getDeviceStock, resolveDeviceStock } from './stock';
export { drawnPolesOfDevice } from './drawn';
export { computeAllOccupancies, computeDeviceOccupancy, freeNamesForUnknown } from './occupancy';
export { nameFromStock, previewFunctionNames, type FunctionNamesPreview } from './naming';
export { changeoverByDigits } from './connectionPlaces';
export { getRequiredPoles, suggestArticles } from './coverage';
export { planArticleSwap } from './swap';
export { previewApplyFunctions } from './applyFunctions';
