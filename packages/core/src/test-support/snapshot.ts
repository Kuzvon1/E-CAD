import type { DocumentSnapshot, Layer, ProjectSettings } from '../contracts/document';
import { BuiltinIds, DefaultProjectSettings } from '../contracts/document';
import { defaultTitleBlockTemplate } from '../model/defaultTitleBlock';

export interface EmptySnapshotOptions {
  readonly sessionId?: string;
  readonly revision?: number;
  readonly settings?: ProjectSettings;
}

/** Die dreizehn mitgelieferten Layer in Zeichenreihenfolge (Grafik, Text, Bemaßung, Rahmen, Symbole, Gerätetexte, Anschlussnamen, Leitungen, Leitungsbeschriftung, Verbinder, Querverweise, Kabel, Schaltschrank). */
export function builtinLayers(): Layer[] {
  const base = {
    name: '',
    visible: true,
    locked: false,
    printable: true,
    lineType: 'solid',
  } as const;
  return [
    {
      ...base,
      id: BuiltinIds.layers.graphics,
      builtinKey: 'graphics',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 0,
    },
    {
      ...base,
      id: BuiltinIds.layers.text,
      builtinKey: 'text',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 1,
    },
    {
      ...base,
      id: BuiltinIds.layers.dimensions,
      builtinKey: 'dimensions',
      color: '#1f4e79',
      lineWidth: 18,
      sortOrder: 2,
    },
    {
      ...base,
      id: BuiltinIds.layers.frame,
      builtinKey: 'frame',
      color: '#000000',
      lineWidth: 50,
      sortOrder: 3,
    },
    {
      ...base,
      id: BuiltinIds.layers.symbols,
      builtinKey: 'symbols',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 4,
    },
    {
      ...base,
      id: BuiltinIds.layers.deviceTexts,
      builtinKey: 'deviceTexts',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 5,
    },
    {
      ...base,
      id: BuiltinIds.layers.connectionNames,
      builtinKey: 'connectionNames',
      color: '#555555',
      lineWidth: 25,
      sortOrder: 6,
    },
    {
      ...base,
      id: BuiltinIds.layers.wires,
      builtinKey: 'wires',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 7,
    },
    {
      ...base,
      id: BuiltinIds.layers.wireLabels,
      builtinKey: 'wireLabels',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 8,
    },
    {
      ...base,
      id: BuiltinIds.layers.connectors,
      builtinKey: 'connectors',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 9,
    },
    {
      ...base,
      id: BuiltinIds.layers.crossReferences,
      builtinKey: 'crossReferences',
      color: '#555555',
      lineWidth: 18,
      sortOrder: 10,
    },
    {
      ...base,
      id: BuiltinIds.layers.cables,
      builtinKey: 'cables',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 11,
    },
    {
      ...base,
      id: BuiltinIds.layers.cabinet,
      builtinKey: 'cabinet',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 12,
    },
  ];
}

/**
 * Leerer Schnappschuss wie ein frisches Projekt: mitgelieferte Layer, Standardvorlage, Standardeinstellungen,
 * keine Seiten, Objekte, Struktur oder Eigenschaften.
 */
export function buildEmptySnapshot(options: EmptySnapshotOptions = {}): DocumentSnapshot {
  return {
    sessionId: options.sessionId ?? 'test-session',
    revision: options.revision ?? 0,
    settings: options.settings ?? DefaultProjectSettings,
    properties: [],
    structureNodes: [],
    layers: builtinLayers().sort((a, b) => (a.id < b.id ? -1 : 1)),
    titleBlockTemplates: [defaultTitleBlockTemplate],
    pages: [],
    pageObjects: [],
    devices: [],
    projectSymbols: [],
    potentials: [],
    terminalTypes: [],
    terminalStrips: [],
    stripEntries: [],
    terminalBridges: [],
    cableTypes: [],
    cables: [],
    cableCores: [],
    articles: [],
    articleAssignments: [],
    reportTemplates: [],
    reportDefinitions: [],
    plcStations: [],
    plcModules: [],
    plcChannels: [],
    busNetworks: [],
    busNodes: [],
    cabinets: [],
    cabinetSurfaces: [],
    cabinetRails: [],
    cabinetDucts: [],
    cabinetPlacements: [],
    customRules: [],
    ruleExceptions: [],
    revisions: [],
    translations: [],
  };
}
