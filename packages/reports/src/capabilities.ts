import type { AnyReportKind, ReportTemplateCapability } from '@ecad/core';
import { reportColumnKeysOf } from './templateTypes';

/**
 * Wertart einer Spalte (für Sortieren, Filtern, Summen in `applyReportTemplate`). Zahlen stehen in
 * `ReportRow.values` skaliert: `integer` ganzzahlig, `quantity` und `crossSection` in 1/1000, `money`
 * als `{ amount (1/10 000), currency }`.
 */
export const ReportValueKinds = ['text', 'integer', 'quantity', 'crossSection', 'money'] as const;
export type ReportValueKind = (typeof ReportValueKinds)[number];

/** Teiler (Zehnerpotenz) je Wertart. */
export const ReportValueScales: Readonly<Record<ReportValueKind, number>> = {
  text: 1,
  integer: 1,
  quantity: 1_000,
  crossSection: 1_000,
  money: 10_000,
};

/** Abweichungen vom Text; alle übrigen Spalten sind `text`. */
const nonTextColumns: Readonly<Record<AnyReportKind, Readonly<Record<string, ReportValueKind>>>> = {
  terminalPlan: { position: 'integer', level: 'integer' },
  cablePlan: { position: 'integer', crossSection: 'crossSection' },
  connectionList: { position: 'integer', crossSection: 'crossSection' },
  billOfMaterials: {
    position: 'integer',
    quantity: 'quantity',
    unitPrice: 'money',
    totalPrice: 'money',
  },
  deviceList: {},
  tableOfContents: { sheet: 'integer' },
  coverSheet: {},
  plcAssignmentList: {},
  plcAddressOverview: { channelCount: 'integer', usedCount: 'integer', freeCount: 'integer' },
  busNodeList: {},
  cabinetWiringList: {
    position: 'integer',
    crossSection: 'crossSection',
    estimatedLength: 'quantity',
  },
  cabinetLabelList: { position: 'integer', quantity: 'integer' },
  revisionList: {},
  revisionComparison: { position: 'integer' },
  cabinetDuctList: {
    position: 'integer',
    length: 'quantity',
    wireCount: 'integer',
    fill: 'quantity',
    limit: 'quantity',
  },
};

/** Wertart einer Spalte (unbekannte Schlüssel: `text`). */
export function reportValueKindOf(kind: AnyReportKind, column: string): ReportValueKind {
  return nonTextColumns[kind][column] ?? 'text';
}

/**
 * Schlüssel der Gruppenspalte je Art (steht in der Seitenansicht im Gruppenkopf statt in jeder Zeile);
 * `null` = Art ohne Gruppenspalte (Verbindungsliste, Inhaltsverzeichnis, Deckblatt).
 */
export const ReportGroupColumnKeys: Readonly<Record<AnyReportKind, string | null>> = {
  terminalPlan: 'strip',
  cablePlan: 'cable',
  connectionList: null,
  billOfMaterials: 'group',
  deviceList: 'location',
  tableOfContents: null,
  coverSheet: null,
  plcAssignmentList: 'module',
  plcAddressOverview: 'controller',
  busNodeList: 'network',
  cabinetWiringList: 'cabinet',
  cabinetLabelList: 'cabinet',
  cabinetDuctList: 'cabinet',
  revisionList: 'revision',
  revisionComparison: 'subject',
};

const without = (kind: AnyReportKind, ...excluded: string[]): readonly string[] =>
  reportColumnKeysOf(kind).filter((k) => !excluded.includes(k));

/**
 * Was eine Berichtsart in der Vorlage erlaubt (Gruppierung, Sortierung, Summen). Nur Spalten aus dem
 * festen Katalog, keine Formeln (ADR 0036).
 */
export const ReportTemplateCapabilities: Readonly<Record<AnyReportKind, ReportTemplateCapability>> =
  {
    terminalPlan: {
      groupable: ['strip', 'kind', 'type'],
      sortable: reportColumnKeysOf('terminalPlan'),
      summable: [],
    },
    cablePlan: {
      groupable: ['cable', 'cableType'],
      sortable: reportColumnKeysOf('cablePlan'),
      summable: [],
    },
    connectionList: {
      groupable: ['cable', 'color', 'crossSection', 'kind'],
      sortable: reportColumnKeysOf('connectionList'),
      summable: [],
    },
    billOfMaterials: {
      groupable: ['manufacturer', 'category'],
      sortable: without('billOfMaterials', 'devices'),
      summable: ['quantity', 'totalPrice'],
    },
    deviceList: {
      groupable: ['location', 'function', 'manufacturer'],
      sortable: reportColumnKeysOf('deviceList'),
      summable: [],
    },
    tableOfContents: {
      groupable: [],
      sortable: reportColumnKeysOf('tableOfContents'),
      summable: [],
    },
    coverSheet: { groupable: [], sortable: [], summable: [] },
    plcAssignmentList: {
      groupable: ['module', 'signalType'],
      sortable: reportColumnKeysOf('plcAssignmentList'),
      summable: [],
    },
    plcAddressOverview: {
      groupable: ['controller', 'area', 'station'],
      sortable: reportColumnKeysOf('plcAddressOverview'),
      summable: [],
    },
    busNodeList: {
      groupable: ['network', 'station'],
      sortable: reportColumnKeysOf('busNodeList'),
      summable: [],
    },
    cabinetWiringList: {
      groupable: ['cabinet', 'color', 'crossSection'],
      sortable: reportColumnKeysOf('cabinetWiringList'),
      summable: ['estimatedLength'],
    },
    cabinetLabelList: {
      groupable: ['cabinet', 'kind', 'place'],
      sortable: reportColumnKeysOf('cabinetLabelList'),
      summable: ['quantity'],
    },
    cabinetDuctList: {
      groupable: ['cabinet', 'surface'],
      sortable: reportColumnKeysOf('cabinetDuctList'),
      summable: [],
    },
    revisionList: {
      groupable: ['revision', 'change'],
      sortable: reportColumnKeysOf('revisionList'),
      summable: [],
    },
    revisionComparison: {
      groupable: ['subject', 'action', 'aspect'],
      sortable: reportColumnKeysOf('revisionComparison'),
      summable: [],
    },
  };
