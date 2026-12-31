import { ImageLimits } from '@ecad/core';
import type { EcadError } from '@ecad/core/contracts';

type Translate = (key: string, params?: Record<string, string | number | boolean>) => string;
type Exists = (key: string) => boolean;

/** Für den Anwender verständliche Fassung technischer Gründe (`params.reason`). */
export const ReasonKeys: Readonly<Record<string, string>> = {
  layerLocked: 'errorReasons.layerLocked',
  reportWrite: 'errorReasons.reportWrite',
  duplicatePageNumber: 'errorReasons.duplicatePageNumber',
  duplicateCode: 'errorReasons.duplicateCode',
  inUse: 'errorReasons.inUse',
  usedByPages: 'errorReasons.inUse',
  hasChildren: 'errorReasons.inUse',
  builtinDelete: 'errorReasons.builtin',
  builtinModify: 'errorReasons.builtin',
  builtinKeyChange: 'errorReasons.builtin',
  cycle: 'errorReasons.cycle',
  netlist: 'errorReasons.netlist',
  netlistWrite: 'errorReasons.netlistWrite',
  // M9: Import und Export
  pageMissing: 'errorReasons.pageMissing',
  layerMissing: 'errorReasons.layerMissing',
  tooManyLayers: 'errorReasons.tooManyLayers',
  invalidOptions: 'errorReasons.invalidOptions',
  nothingToImport: 'errorReasons.nothingToImport',
  dxfBinary: 'errorReasons.dxfBinary',
  dxfDwg: 'errorReasons.dxfDwg',
  dxfUnreadable: 'errorReasons.dxfUnreadable',
  dxfTooLarge: 'errorReasons.dxfTooLarge',
  dxfTooManyEntities: 'errorReasons.dxfTooManyEntities',
  exportBusy: 'errorReasons.exportBusy',
  exportExpired: 'errorReasons.exportExpired',
  exportType: 'errorReasons.exportType',
  exportPageCount: 'errorReasons.exportPageCount',
  exportImage: 'errorReasons.exportImage',
  exportWrite: 'errorReasons.exportWrite',
  labelsTooLarge: 'errorReasons.labelsTooLarge',
  jsonForeignFolder: 'errorReasons.jsonForeignFolder',
  workerFailed: 'errorReasons.workerFailed',
  noPages: 'errorReasons.noPages',
  tooManyPages: 'errorReasons.tooManyPages',
  tooLarge: 'errorReasons.tooLarge',
  fontMissing: 'errorReasons.fontMissing',
  fontUnreadable: 'errorReasons.fontUnreadable',
  fontTooLarge: 'errorReasons.fontTooLarge',
  invalidDate: 'errorReasons.invalidDate',
  writerFinished: 'errorReasons.writerFinished',
  bookmarksTooDeep: 'errorReasons.bookmarksTooDeep',
  pageOrder: 'errorReasons.pageOrder',
  tooManyLinks: 'errorReasons.tooManyLinks',
  printFileUnreadable: 'errorReasons.printFileUnreadable',
  imageNotSupported: 'errorReasons.imageNotSupported',
  imageTooLarge: 'errorReasons.imageTooLarge',
  imageTooManyPixels: 'errorReasons.imageTooManyPixels',
  imageCorrupt: 'errorReasons.imageCorrupt',
  imageCmyk: 'errorReasons.imageCmyk',
  imageLimitReached: 'errorReasons.imageLimitReached',
  imageMissing: 'errorReasons.imageMissing',
  imageMissingOnPage: 'errorReasons.imageMissingOnPage',
  imageMissingInTemplate: 'errorReasons.imageMissingInTemplate',
  notAvailable: 'errorReasons.notAvailable',
  printerUnknown: 'errorReasons.printerUnknown',
  printFailed: 'errorReasons.printFailed',
  printFileFailed: 'errorReasons.printFileFailed',
  libraryChanged: 'errorReasons.libraryChanged',
  libraryUnknown: 'errorReasons.libraryUnknown',
  libraryTooMany: 'errorReasons.libraryTooMany',
  libraryTotalTooLarge: 'errorReasons.libraryTotalTooLarge',
  libraryFileLink: 'errorReasons.libraryFileLink',
  libraryUnreadable: 'errorReasons.libraryUnreadable',
  libraryDuplicate: 'errorReasons.libraryDuplicate',
  libraryInvalid: 'errorReasons.libraryInvalid',
  libraryDelete: 'errorReasons.libraryDelete',
  libraryWrite: 'errorReasons.libraryWrite',
  builtinId: 'errorReasons.builtinId',
  notJson: 'errorReasons.notJson',
  invalidScale: 'errorReasons.invalidScale',
  invalidLayerNames: 'errorReasons.invalidLayerNames',
  tooManyCells: 'errorReasons.tooManyCells',
  noSheets: 'errorReasons.noSheets',
  tooManySheets: 'errorReasons.tooManySheets',
  invalidSheetName: 'errorReasons.invalidSheetName',
  duplicateSheetName: 'errorReasons.duplicateSheetName',
  tooManyColumns: 'errorReasons.tooManyColumns',
  tooManyRows: 'errorReasons.tooManyRows',
  invalidColumnWidth: 'errorReasons.invalidColumnWidth',
  cellTooLong: 'errorReasons.cellTooLong',
  invalidNumber: 'errorReasons.invalidNumber',
  writeFailed: 'errorReasons.writeFailed',
  articleLibraryTooNew: 'errorReasons.articleLibraryTooNew',
  jsonNotAProject: 'errorReasons.jsonNotAProject',
  jsonTooNew: 'errorReasons.jsonTooNew',
  jsonTooOld: 'errorReasons.jsonTooOld',
  jsonMissingFile: 'errorReasons.jsonMissingFile',
  jsonUnknownFile: 'errorReasons.jsonUnknownFile',
  jsonInvalid: 'errorReasons.jsonInvalid',
  jsonMergeConflict: 'errorReasons.jsonMergeConflict',
  jsonTooLarge: 'errorReasons.jsonTooLarge',
  // M10: Stände, Regeldatei, Übersetzungen
  stateMissing: 'errorReasons.stateMissing',
  stateInvalid: 'errorReasons.stateInvalid',
  stateCorrupt: 'errorReasons.stateCorrupt',
  stateChecksum: 'errorReasons.stateChecksum',
  stateTooLarge: 'errorReasons.stateTooLarge',
  stateTooNew: 'errorReasons.stateTooNew',
  translationsTooLarge: 'errorReasons.translationsTooLarge',
  ruleFileTooLarge: 'errorReasons.ruleFileTooLarge',
  ruleFileUnreadable: 'errorReasons.ruleFileUnreadable',
  ruleFileFormat: 'errorReasons.ruleFileFormat',
  ruleFileVersion: 'errorReasons.ruleFileVersion',
  ruleFileSettings: 'errorReasons.ruleFileSettings',
  ruleFileRules: 'errorReasons.ruleFileRules',
  duplicateName: 'errorReasons.duplicateName',
  // M11: Makros
  macroInvalid: 'errorReasons.macroInvalid',
  macroTooNew: 'errorReasons.macroTooNew',
  macroUnknownPlaceholder: 'errorReasons.macroUnknownPlaceholder',
  macroTooLarge: 'errorReasons.macroTooLarge',
  macroUnknown: 'errorReasons.macroUnknown',
  macroTooMany: 'errorReasons.macroTooMany',
  macroFileLink: 'errorReasons.macroFileLink',
  macroFileUnreadable: 'errorReasons.macroFileUnreadable',
  macroDuplicateId: 'errorReasons.macroDuplicateId',
  macroSkipped: 'errorReasons.macroSkipped',
  macroWrite: 'errorReasons.macroWrite',
  macroDelete: 'errorReasons.macroDelete',
  // M11: Erweiterungen und Skripte
  pluginManifest: 'errorReasons.pluginManifest',
  pluginManifestFields: 'errorReasons.pluginManifestFields',
  pluginManifestText: 'errorReasons.pluginManifestText',
  pluginFormatVersion: 'errorReasons.pluginFormatVersion',
  pluginId: 'errorReasons.pluginId',
  pluginVersion: 'errorReasons.pluginVersion',
  pluginApiVersion: 'errorReasons.pluginApiVersion',
  pluginPermission: 'errorReasons.pluginPermission',
  pluginCommands: 'errorReasons.pluginCommands',
  pluginNotManifest: 'errorReasons.pluginNotManifest',
  pluginFileMissing: 'errorReasons.pluginFileMissing',
  pluginFileLink: 'errorReasons.pluginFileLink',
  pluginFileTooLarge: 'errorReasons.pluginFileTooLarge',
  pluginFileEncoding: 'errorReasons.pluginFileEncoding',
  pluginFileUnreadable: 'errorReasons.pluginFileUnreadable',
  pluginTooMany: 'errorReasons.pluginTooMany',
  pluginUnknown: 'errorReasons.pluginUnknown',
  pluginDisabled: 'errorReasons.pluginDisabled',
  pluginChanged: 'errorReasons.pluginChanged',
  pluginTooManyRunning: 'errorReasons.pluginTooManyRunning',
  pluginEnded: 'errorReasons.pluginEnded',
  pluginUnknownCommand: 'errorReasons.pluginUnknownCommand',
  pluginBusy: 'errorReasons.pluginBusy',
  pluginUnknownRequest: 'errorReasons.pluginUnknownRequest',
  pluginArgument: 'errorReasons.pluginArgument',
  pluginLimit: 'errorReasons.pluginLimit',
  scriptUnknown: 'errorReasons.scriptUnknown',
  scriptTooMany: 'errorReasons.scriptTooMany',
};

const megabytes = (bytes: number): number => bytes / 1024 / 1024;

/** Die Grenzen, die die Bildmeldungen nennen. */
const imageLimitParams = {
  sourceMb: megabytes(ImageLimits.maxSourceBytes),
  storedMb: megabytes(ImageLimits.maxStoredBytes),
  embeddedMb: megabytes(ImageLimits.maxEmbeddedBytes),
  totalMb: megabytes(ImageLimits.maxTotalBytes),
  megapixels: ImageLimits.maxPixels / 1_000_000,
  edge: ImageLimits.maxEdgePixels,
  maxImages: ImageLimits.maxImages,
};

function textParams(error: EcadError): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(error.params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      params[name] = value;
    }
  }
  return params;
}

/**
 * Meldungstext zu einem Fehler: Regelmeldung (`ruleMessageKey`, z. B. `rules.structure.lowercase`),
 * dann lesbarer Grund, sonst die allgemeine Meldung zum Fehlercode.
 */
export function describeError(t: Translate, exists: Exists, error: EcadError): string {
  const rule = error.params?.['ruleMessageKey'];
  if (typeof rule === 'string' && exists(rule)) return t(rule);
  const reason = error.params?.['reason'];
  if (typeof reason === 'string') {
    const key = ReasonKeys[reason];
    if (key !== undefined && exists(key)) {
      // Nennt Main die Zahl der schon geschriebenen Dateien, gehört sie in die Meldung.
      const counted = `${key}WithCount`;
      const hasCount = typeof error.params?.['count'] === 'number' && exists(counted);
      const limits = reason.startsWith('image') ? imageLimitParams : {};
      return t(hasCount ? counted : key, { ...limits, ...textParams(error) });
    }
    const commandKey = `commandErrors.${reason}`;
    // M15: Passt eine Vorlage nicht, nennt die Meldung das Blatt und was keinen Platz hat.
    const fit = error.params?.['fit'];
    if (reason === 'templateDoesNotFit' && typeof fit === 'string') {
      const sheet = `${String(error.params?.['format'])} ${t(
        `inspector.option.pageOrientation.${String(error.params?.['orientation'])}`,
      )}`;
      return `${t(commandKey)} ${t(`templateEditor.fit.${fit}`, { format: sheet })}`;
    }
    if (exists(commandKey)) return t(commandKey, textParams(error));
  }
  const key = exists(error.messageKey) ? error.messageKey : 'errors.INTERNAL';
  return t(key, error.params === undefined ? undefined : { ...error.params });
}
