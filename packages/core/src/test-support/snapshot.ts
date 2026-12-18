import type { DocumentSnapshot, Layer, ProjectSettings } from '../contracts/document';
import { BuiltinIds, DefaultProjectSettings } from '../contracts/document';
import { defaultTitleBlockTemplate } from '../model/defaultTitleBlock';

export interface EmptySnapshotOptions {
  readonly sessionId?: string;
  readonly revision?: number;
  readonly settings?: ProjectSettings;
}

/** Die vier mitgelieferten Layer in Zeichenreihenfolge (Grafik, Text, Bemaßung, Rahmen). */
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
  };
}
