import {
  type ArticleReportColumnKeys,
  type CabinetReportColumnKeys,
  type PlcReportColumnKeys,
  ReportColumnKeys,
  type RevisionReportColumnKeys,
} from '@ecad/core';
import { naturalCompareDesignation } from '@ecad/core';
import { drain, type Steps } from './steps';
import type {
  BillOfMaterialsModel,
  BomLine,
  CabinetDuctListModel,
  CabinetLabelListModel,
  CabinetReportKind,
  CabinetWiringListModel,
  BusNodeListModel,
  CabinetReportGroup,
  CabinetWiringRow,
  PlcAddressOverviewModel,
  PlcAssignmentListModel,
  PlcReportKind,
  CoverSheetModel,
  DeviceListModel,
  RevisionComparisonReportModel,
  RevisionListModel,
  RevisionReportKind,
  EntityId,
  ReportCellTarget,
  ReportCellValue,
  ReportModel,
  TableOfContentsModel,
  AnyReportKind,
  ArticleReportKind,
  CablePlanCable,
  CablePlanModel,
  CablePlanRow,
  ConnectionListModel,
  Language,
  ReportColumn,
  ReportFormatOptions,
  ReportGroup,
  ReportKind,
  ReportRow,
  ReportTable,
  ReportWarning,
  TerminalPlanModel,
  TerminalPlanRow,
  TerminalPlanStrip,
  TextHAlign,
} from '@ecad/core';
import { formatReportWarning, reportText } from './catalog';
import {
  formatCrossSection,
  formatMoney,
  formatScaled,
  formatScaledBig,
  joinList,
  targetCables,
  targetCores,
  targetNumbers,
  targetTexts,
} from './format';
import { ReportGroupColumnKeys } from './capabilities';
import { groupStructureOf } from './structure';
import { warningGroupKey } from './bom';
import { formatRevisionComparison, formatRevisionList } from './revisionReports';
import { reportColumnKeysOf } from './templateTypes';

/** Die drei M5-Berichtsarten (die M6-Arten stehen in `ArticleReportColumnDefaults`). */
type M5ReportKind = Exclude<
  ReportKind,
  ArticleReportKind | PlcReportKind | CabinetReportKind | RevisionReportKind
>;

/**
 * Spaltenvorgaben je Bericht: Ausrichtung und Breite (1/100 mm). Die Breiten ohne Gruppenspalte ergeben
 * zusammen 375 mm = Zeichenbereich A3 quer der Standardvorlage abzüglich Innenrand (`layoutReportPages`
 * skaliert auf den tatsächlichen Zeichenbereich). Die Gruppenspalte (Klemmen-/Kabelplan) steht in der
 * Seitenansicht im Gruppenkopf; ihre Breite gilt nur für Ansichten mit allen Spalten.
 */
export const ReportColumnDefaults: {
  readonly [K in M5ReportKind]: Readonly<
    Record<
      (typeof ReportColumnKeys)[K][number],
      { readonly align: TextHAlign; readonly width: number }
    >
  >;
} = {
  terminalPlan: {
    strip: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_100 },
    kind: { align: 'left', width: 4_400 },
    terminal: { align: 'center', width: 1_800 },
    level: { align: 'center', width: 1_200 },
    type: { align: 'left', width: 4_400 },
    externalCable: { align: 'left', width: 3_000 },
    externalCore: { align: 'center', width: 2_800 },
    externalTarget: { align: 'left', width: 4_800 },
    bridge: { align: 'center', width: 1_400 },
    internalTarget: { align: 'left', width: 5_400 },
    path: { align: 'left', width: 2_400 },
    remark: { align: 'left', width: 4_800 },
  },
  cablePlan: {
    cable: { align: 'left', width: 4_000 },
    cableType: { align: 'left', width: 6_000 },
    position: { align: 'center', width: 1_200 },
    core: { align: 'center', width: 2_000 },
    crossSection: { align: 'right', width: 2_800 },
    sideA: { align: 'left', width: 8_000 },
    sideB: { align: 'left', width: 8_000 },
    connectionNumber: { align: 'left', width: 3_000 },
    remark: { align: 'left', width: 6_500 },
  },
  connectionList: {
    position: { align: 'center', width: 1_200 },
    number: { align: 'left', width: 3_000 },
    from: { align: 'left', width: 6_000 },
    to: { align: 'left', width: 6_000 },
    crossSection: { align: 'right', width: 2_800 },
    color: { align: 'center', width: 1_800 },
    cable: { align: 'left', width: 3_000 },
    core: { align: 'center', width: 1_800 },
    kind: { align: 'left', width: 2_200 },
    fromPath: { align: 'left', width: 4_850 },
    toPath: { align: 'left', width: 4_850 },
  },
};

/**
 * Spaltenvorgaben der M6-Berichte (Ausrichtung, Breite in 1/100 mm). Die Breiten der standardmäßig
 * sichtbaren Spalten ohne Gruppenspalte ergeben wie bei M5 zusammen 375 mm.
 */
export const ArticleReportColumnDefaults: {
  readonly [K in keyof typeof ArticleReportColumnKeys]: Readonly<
    Record<
      (typeof ArticleReportColumnKeys)[K][number],
      { readonly align: TextHAlign; readonly width: number }
    >
  >;
} = {
  billOfMaterials: {
    group: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_200 },
    quantity: { align: 'right', width: 2_000 },
    unit: { align: 'center', width: 1_500 },
    manufacturer: { align: 'left', width: 3_600 },
    orderNumber: { align: 'left', width: 4_500 },
    typeDesignation: { align: 'left', width: 4_800 },
    description: { align: 'left', width: 7_000 },
    category: { align: 'left', width: 3_000 },
    eclass: { align: 'left', width: 3_000 },
    unitPrice: { align: 'right', width: 2_400 },
    totalPrice: { align: 'right', width: 2_600 },
    devices: { align: 'left', width: 7_900 },
  },
  deviceList: {
    location: { align: 'left', width: 4_000 },
    designation: { align: 'left', width: 4_200 },
    description: { align: 'left', width: 6_500 },
    function: { align: 'left', width: 3_000 },
    articles: { align: 'left', width: 5_500 },
    manufacturer: { align: 'left', width: 3_600 },
    path: { align: 'left', width: 2_400 },
    technicalData: { align: 'left', width: 6_500 },
    remark: { align: 'left', width: 5_800 },
  },
  tableOfContents: {
    sheet: { align: 'center', width: 1_600 },
    page: { align: 'left', width: 7_000 },
    title: { align: 'left', width: 15_000 },
    kind: { align: 'left', width: 3_500 },
    function: { align: 'left', width: 5_200 },
    location: { align: 'left', width: 5_200 },
  },
  coverSheet: {
    label: { align: 'left', width: 10_000 },
    value: { align: 'left', width: 27_500 },
  },
};

/** Spaltenvorgaben der M7-Berichte (wie oben: ohne Gruppenspalte zusammen 375 mm). */
export const PlcReportColumnDefaults: {
  readonly [K in PlcReportKind]: Readonly<
    Record<
      (typeof PlcReportColumnKeys)[K][number],
      { readonly align: TextHAlign; readonly width: number }
    >
  >;
} = {
  plcAssignmentList: {
    module: { align: 'left', width: 4_000 },
    channel: { align: 'center', width: 1_600 },
    address: { align: 'left', width: 2_600 },
    tagName: { align: 'left', width: 5_500 },
    signalType: { align: 'center', width: 1_700 },
    terminals: { align: 'center', width: 2_500 },
    signal: { align: 'left', width: 2_800 },
    device: { align: 'left', width: 5_000 },
    comment: { align: 'left', width: 9_500 },
    path: { align: 'left', width: 3_300 },
    remark: { align: 'left', width: 3_000 },
  },
  plcAddressOverview: {
    controller: { align: 'left', width: 5_000 },
    area: { align: 'left', width: 4_000 },
    from: { align: 'left', width: 4_000 },
    to: { align: 'left', width: 4_000 },
    module: { align: 'left', width: 9_000 },
    station: { align: 'left', width: 6_900 },
    channelCount: { align: 'right', width: 3_200 },
    usedCount: { align: 'right', width: 3_200 },
    freeCount: { align: 'right', width: 3_200 },
  },
  busNodeList: {
    network: { align: 'left', width: 5_000 },
    address: { align: 'left', width: 5_000 },
    nodeName: { align: 'left', width: 7_000 },
    device: { align: 'left', width: 8_000 },
    description: { align: 'left', width: 11_500 },
    station: { align: 'left', width: 6_000 },
  },
};

/** Spaltenvorgaben der M8-Berichte (wie oben: ohne Gruppenspalte zusammen 375 mm). */
export const CabinetReportColumnDefaults: {
  readonly [K in CabinetReportKind]: Readonly<
    Record<
      (typeof CabinetReportColumnKeys)[K][number],
      { readonly align: TextHAlign; readonly width: number }
    >
  >;
} = {
  cabinetWiringList: {
    cabinet: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_200 },
    from: { align: 'left', width: 4_400 },
    to: { align: 'left', width: 4_400 },
    number: { align: 'left', width: 2_800 },
    crossSection: { align: 'right', width: 2_600 },
    color: { align: 'center', width: 1_600 },
    estimatedLength: { align: 'right', width: 4_600 },
    ducts: { align: 'left', width: 4_900 },
    remark: { align: 'left', width: 11_000 },
  },
  cabinetLabelList: {
    cabinet: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_200 },
    kind: { align: 'left', width: 4_000 },
    text: { align: 'left', width: 6_000 },
    description: { align: 'left', width: 11_000 },
    place: { align: 'left', width: 12_000 },
    quantity: { align: 'right', width: 3_300 },
  },
  cabinetDuctList: {
    cabinet: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_200 },
    duct: { align: 'left', width: 4_000 },
    surface: { align: 'left', width: 6_000 },
    size: { align: 'center', width: 3_500 },
    length: { align: 'right', width: 3_500 },
    wireCount: { align: 'right', width: 3_000 },
    fill: { align: 'right', width: 3_300 },
    limit: { align: 'right', width: 3_300 },
    remark: { align: 'left', width: 9_700 },
  },
};

/**
 * Hat der Bericht eine Gruppenspalte (Spalte `ReportGroupColumnKeys`, steht in der Seitenansicht im
 * Gruppenkopf)? Verbindungsliste, Inhaltsverzeichnis und Deckblatt haben keine.
 */
export const ReportHasGroupColumn: Readonly<Record<AnyReportKind, boolean>> = Object.fromEntries(
  Object.entries(ReportGroupColumnKeys).map(([kind, key]) => [kind, key !== null]),
) as Record<AnyReportKind, boolean>;

/** Spaltenvorgaben der M10-Berichte (wie oben: ohne Gruppenspalte zusammen 375 mm). */
export const RevisionReportColumnDefaults: {
  readonly [K in RevisionReportKind]: Readonly<
    Record<
      (typeof RevisionReportColumnKeys)[K][number],
      { readonly align: TextHAlign; readonly width: number }
    >
  >;
} = {
  revisionList: {
    revision: { align: 'left', width: 4_000 },
    status: { align: 'left', width: 2_800 },
    date: { align: 'left', width: 2_600 },
    page: { align: 'left', width: 4_000 },
    title: { align: 'left', width: 6_500 },
    change: { align: 'left', width: 3_600 },
    text: { align: 'left', width: 11_000 },
    author: { align: 'left', width: 3_500 },
    releasedBy: { align: 'left', width: 3_500 },
  },
  revisionComparison: {
    subject: { align: 'left', width: 4_000 },
    position: { align: 'center', width: 1_200 },
    action: { align: 'left', width: 2_600 },
    designation: { align: 'left', width: 6_500 },
    field: { align: 'left', width: 5_000 },
    before: { align: 'left', width: 6_600 },
    after: { align: 'left', width: 6_600 },
    pages: { align: 'left', width: 4_700 },
    aspect: { align: 'left', width: 4_300 },
  },
};

/** Spalten eines Berichts (M5 und M6) in Berichtssprache, Standardreihenfolge. */
export function reportColumns(kind: AnyReportKind, language: Language): ReportColumn[] {
  const defaults = {
    ...ReportColumnDefaults,
    ...ArticleReportColumnDefaults,
    ...PlcReportColumnDefaults,
    ...CabinetReportColumnDefaults,
    ...RevisionReportColumnDefaults,
  }[kind] as Readonly<Record<string, { readonly align: TextHAlign; readonly width: number }>>;
  return reportColumnKeysOf(kind).map((key): ReportColumn => {
    const d = defaults[key];
    if (d === undefined) throw new Error(`reportColumns: keine Vorgabe für ${kind}.${key}`);
    return {
      key,
      header: reportText(language, `columns.${kind}.${key}`),
      align: d.align,
      width: d.width,
    };
  });
}

/**
 * M15 (ADR 0093): `ReportRow.targets` aus Zielen je Spaltenschlüssel. Ohne `options.links` und ohne Ziel
 * bleibt die Zeile unverändert.
 */
function withTargets(
  kind: AnyReportKind,
  row: ReportRow,
  options: ReportFormatOptions,
  targets: Readonly<Record<string, ReportCellTarget | undefined>>,
): ReportRow {
  if (options.links !== true || Object.values(targets).every((t) => t === undefined)) return row;
  return { ...row, targets: reportColumnKeysOf(kind).map((key) => targets[key] ?? null) };
}

const objectTarget = (objectId: EntityId | undefined): ReportCellTarget | undefined =>
  objectId === undefined ? undefined : { type: 'object', objectId };

/** Zeilen mit Text über die ganze Breite (Warnung, Hinweis): weder sortiert noch gefiltert oder summiert. */
export const isTextRow = (row: ReportRow): boolean => row.kind === 'warning' || row.kind === 'note';

/**
 * Warnzeile: Text in der ersten Datenspalte nach der Gruppenspalte, Gruppenspalte mit dem Gruppenschlüssel
 * (CSV wiederholt die Gruppe in jeder Zeile), übrige Zellen ''.
 */
export function warningRow(
  kind: ReportKind,
  groupKey: string,
  warning: ReportWarning,
  language: Language,
): ReportRow {
  const cells: string[] = ReportColumnKeys[kind].map(() => '');
  const textColumn = ReportHasGroupColumn[kind] ? 1 : 0;
  if (ReportHasGroupColumn[kind]) cells[0] = groupKey;
  cells[textColumn] = formatReportWarning(language, warning);
  return { kind: 'warning', cells };
}

function withDescription(language: Language, title: string, description: string): string {
  return description === ''
    ? title
    : reportText(language, 'groups.description', { title, description });
}

// ---------------------------------------------------------------------------
// Klemmenplan
// ---------------------------------------------------------------------------

function terminalKindText(row: TerminalPlanRow, language: Language): string {
  if (row.kind === 'accessory') {
    const accessory =
      row.accessory === null ? '' : reportText(language, `values.accessory.${row.accessory}`);
    return reportText(language, 'values.entryKind.accessory', { accessory });
  }
  return reportText(language, `values.entryKind.${row.kind}`);
}

function terminalRow(
  strip: TerminalPlanStrip,
  row: TerminalPlanRow,
  options: ReportFormatOptions,
): ReportRow {
  const { language } = options;
  const cells = [
    strip.designation,
    String(row.position),
    terminalKindText(row, language),
    row.name,
    row.level === null ? '' : String(row.level),
    row.typeName,
    targetCables(row.external),
    targetCores(row.external),
    targetTexts(row.external),
    row.bridge ?? '',
    targetTexts(row.internal),
    row.pathReference,
    row.label,
  ];
  const out: ReportRow = {
    kind: row.kind === 'accessory' ? 'accessory' : 'data',
    cells,
    values: [
      ...cells.slice(0, 1),
      row.position,
      ...cells.slice(2, 4),
      row.level,
      ...cells.slice(5),
    ],
  };
  return withTargets('terminalPlan', out, options, { path: objectTarget(row.pathObjectId) });
}

function terminalGroup(strip: TerminalPlanStrip, options: ReportFormatOptions): ReportGroup {
  const { language } = options;
  const title = withDescription(
    language,
    reportText(language, `groups.${strip.kind}`, { designation: strip.designation }),
    strip.description,
  );
  return {
    key: strip.designation,
    title,
    ...groupStructureOf(strip),
    rows: [
      ...strip.rows.map((r) => terminalRow(strip, r, options)),
      ...strip.warnings.map((w) => warningRow('terminalPlan', strip.designation, w, language)),
    ],
  };
}

/** Zeile für Zeile abbilden und dazwischen abgeben (ADR 0076). */
function* mapSteps<T, R>(items: readonly T[], map: (item: T, index: number) => R): Steps<R[]> {
  const out: R[] = [];
  for (const [i, item] of items.entries()) {
    yield;
    out.push(map(item, i));
  }
  return out;
}

function* formatTerminalPlan(
  model: TerminalPlanModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  return yield* mapSteps(model.strips, (s) => terminalGroup(s, options));
}

// ---------------------------------------------------------------------------
// Kabelplan
// ---------------------------------------------------------------------------

function cableRemark(row: CablePlanRow, language: Language): string {
  if (row.role === 'shield') {
    return reportText(language, row.reserve ? 'remarks.shieldNotConnected' : 'remarks.shield');
  }
  return row.reserve ? reportText(language, 'remarks.reserve') : '';
}

function cableRow(
  cable: CablePlanCable,
  row: CablePlanRow,
  options: ReportFormatOptions,
): ReportRow {
  const cells = [
    cable.designation,
    cable.typeName,
    String(row.position),
    row.designation,
    formatCrossSection(row.crossSection, options.decimalSeparator),
    targetTexts(row.sideA),
    targetTexts(row.sideB),
    targetNumbers([...row.sideA, ...row.sideB]),
    cableRemark(row, options.language),
  ];
  return {
    kind: 'data',
    cells,
    values: [
      cells[0] ?? '',
      cells[1] ?? '',
      row.position,
      cells[3] ?? '',
      row.crossSection,
      ...cells.slice(5),
    ],
  };
}

function cableTitle(cable: CablePlanCable, options: ReportFormatOptions): string {
  const { language } = options;
  const title = withDescription(
    language,
    reportText(language, 'groups.cable', { designation: cable.designation }),
    cable.description,
  );
  const details: string[] = [cable.typeName];
  if (cable.length !== null) {
    details.push(
      reportText(language, 'groups.length', {
        length: formatScaled(cable.length, 1000, options.decimalSeparator),
      }),
    );
  }
  if (cable.locationA !== '' || cable.locationB !== '') {
    details.push(
      reportText(language, 'groups.locations', { a: cable.locationA, b: cable.locationB }),
    );
  }
  const joined = joinList(details);
  return joined === '' ? title : reportText(language, 'groups.details', { title, details: joined });
}

function* formatCablePlan(
  model: CablePlanModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  return yield* mapSteps(model.cables, (c): ReportGroup => ({
    key: c.designation,
    title: cableTitle(c, options),
    ...groupStructureOf(c),
    rows: [
      ...c.rows.map((r) => cableRow(c, r, options)),
      ...c.warnings.map((w) => warningRow('cablePlan', c.designation, w, options.language)),
    ],
  }));
}

// ---------------------------------------------------------------------------
// Verbindungsliste
// ---------------------------------------------------------------------------

function* formatConnectionList(
  model: ConnectionListModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language } = options;
  const rows = yield* mapSteps(model.rows, (r): ReportRow => {
    const cells = [
      String(r.position),
      r.number,
      r.from,
      r.to,
      formatCrossSection(r.crossSection, options.decimalSeparator),
      r.color ?? '',
      r.cable ?? '',
      r.core ?? '',
      reportText(language, `values.connectionKind.${r.kind}`),
      r.fromPath,
      r.toPath,
    ];
    const out: ReportRow = {
      kind: 'data',
      cells,
      values: [r.position, ...cells.slice(1, 4), r.crossSection, ...cells.slice(5)],
    };
    return withTargets('connectionList', out, options, {
      fromPath: objectTarget(r.fromObjectId),
      toPath: objectTarget(r.toObjectId),
    });
  });
  for (const w of model.warnings) {
    yield;
    rows.push(warningRow('connectionList', '', w, language));
  }
  // Eine Gruppe ohne Titel; ohne Zeilen keine Gruppe (leerer Bericht → Hinweisseite).
  return rows.length === 0 ? [] : [{ key: '', title: '', rows }];
}

// ---------------------------------------------------------------------------
// M6: Stückliste, Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt
// ---------------------------------------------------------------------------

/** Alle Berichtsmodelle (M5 bis M8). */
export type AnyReportModel =
  | ReportModel
  | BillOfMaterialsModel
  | DeviceListModel
  | TableOfContentsModel
  | CoverSheetModel
  | PlcAssignmentListModel
  | PlcAddressOverviewModel
  | BusNodeListModel
  | CabinetWiringListModel
  | CabinetLabelListModel
  | CabinetDuctListModel
  | RevisionListModel
  | RevisionComparisonReportModel;

/** Einzelpreis: mindestens 2, höchstens 4 Nachkommastellen (nichts geht still verloren). */
function formatUnitPrice(amount: number, separator: ',' | '.'): string {
  if (amount % 100 === 0) return formatMoney(amount, separator);
  const whole = Math.floor(amount / 10_000);
  const frac = String(amount % 10_000)
    .padStart(4, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0');
  return `${String(whole)}${separator}${frac}`;
}

function bomRow(line: BomLine, key: string, options: ReportFormatOptions): ReportRow {
  const { language, decimalSeparator: sep } = options;
  const unit = reportText(language, `values.unit.${line.unit === 'meter' ? 'meter' : 'piece'}`);
  const price = line.unitPrice;
  const total: ReportCellValue =
    line.totalPrice === null || price === null
      ? null
      : { amount: line.totalPrice, currency: price.currency };
  const cells = [
    key,
    String(line.position),
    formatScaledBig(BigInt(line.quantity), 1000, sep),
    unit,
    line.manufacturer,
    line.orderNumber,
    line.typeDesignation,
    line.description,
    line.category,
    line.eclassCode,
    price === null ? '' : formatUnitPrice(price.amount, sep),
    line.totalPrice === null ? '' : formatMoney(line.totalPrice, sep),
    joinList(line.devices),
  ];
  const values: ReportCellValue[] = [
    key,
    line.position,
    line.quantity,
    unit,
    line.manufacturer,
    line.orderNumber,
    line.typeDesignation,
    line.description,
    line.category,
    line.eclassCode,
    price === null ? null : { amount: price.amount, currency: price.currency },
    total,
    joinList(line.devices),
  ];
  return { kind: 'data', cells, values };
}

function* formatBom(
  model: BillOfMaterialsModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language } = options;
  const out: (ReportGroup & { readonly rows: ReportRow[] })[] = [];
  const indexOfKey = new Map<string, number>();
  for (const g of model.groups) {
    const rows = yield* mapSteps(g.lines, (l) => bomRow(l, g.key, options));
    if (!indexOfKey.has(g.key)) indexOfKey.set(g.key, out.length);
    out.push({
      key: g.key,
      title:
        model.grouping === 'none'
          ? ''
          : g.key === ''
            ? reportText(language, 'groups.noGroup')
            : g.key,
      functionNodeId: g.functionNodeId,
      locationNodeId: g.locationNodeId,
      rows,
    });
  }
  const strays: ReportRow[] = [];
  for (const w of model.warnings) {
    yield;
    const key = warningGroupKey(w);
    const group = key === null ? undefined : out[indexOfKey.get(key) ?? -1];
    if (group === undefined) strays.push(warningRow('billOfMaterials', '', w, language));
    else group.rows.push(warningRow('billOfMaterials', key ?? '', w, language));
  }
  if (strays.length > 0) {
    const only = out[0];
    if (out.length === 1 && model.grouping === 'none' && only !== undefined) {
      for (const row of strays) only.rows.push(row);
    } else {
      const title = reportText(language, 'groups.hints');
      out.push({ key: title, title, rows: strays });
    }
  }
  return out;
}

function* formatDeviceList(
  model: DeviceListModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language } = options;
  const buckets = new Map<string, ReportRow[]>();
  for (const r of model.rows) {
    yield;
    const cells = [
      r.locationDesignation,
      r.designation,
      r.description,
      r.functionDesignation,
      joinList(r.articles),
      joinList(r.manufacturers),
      r.pathReference,
      r.technicalData,
      r.remark,
    ];
    const list = buckets.get(r.locationDesignation) ?? [];
    list.push(
      withTargets('deviceList', { kind: 'data', cells, values: cells }, options, {
        path: objectTarget(r.pathObjectId),
      }),
    );
    buckets.set(r.locationDesignation, list);
  }
  const strays: ReportRow[] = [];
  for (const w of model.warnings) {
    yield;
    const key = warningGroupKey(w);
    const list = key === null ? undefined : buckets.get(key);
    const row = warningRow('deviceList', key ?? '', w, language);
    if (list === undefined) strays.push(row);
    else list.push(row);
  }
  const keys = [...buckets.keys()].sort((a, b) =>
    a === b ? 0 : a === '' ? 1 : b === '' ? -1 : naturalCompareDesignation(a, b),
  );
  const out: ReportGroup[] = keys.map((key) => ({
    key,
    title: key === '' ? reportText(language, 'groups.noGroup') : key,
    rows: buckets.get(key) ?? [],
  }));
  if (strays.length > 0) {
    const title = reportText(language, 'groups.hints');
    out.push({ key: title, title, rows: strays });
  }
  return out;
}

function formatToc(model: TableOfContentsModel, options: ReportFormatOptions): ReportGroup[] {
  const { language } = options;
  const rows: ReportRow[] = model.rows.map((r): ReportRow => {
    const kind = reportText(language, `values.pageKind.${r.pageKind}`);
    const cells = [
      String(r.sheet),
      r.designation,
      r.title,
      kind,
      r.functionDesignation,
      r.locationDesignation,
    ];
    const target: ReportCellTarget | undefined =
      r.targetPageId === undefined ? undefined : { type: 'page', pageId: r.targetPageId };
    return withTargets(
      'tableOfContents',
      { kind: 'data', cells, values: [r.sheet, ...cells.slice(1)] },
      options,
      { sheet: target, page: target },
    );
  });
  for (const w of model.warnings) rows.push(warningRow('tableOfContents', '', w, language));
  return rows.length === 0 ? [] : [{ key: '', title: '', rows }];
}

function formatCover(model: CoverSheetModel): ReportGroup[] {
  const rows: ReportRow[] = model.fields.map((f) => {
    const cells = [f.label, f.value];
    return { kind: 'data', cells, values: cells };
  });
  return rows.length === 0 ? [] : [{ key: '', title: '', rows }];
}

// ---------------------------------------------------------------------------
// M7: SPS-Belegungsliste, Adressübersicht, Busteilnehmer
// ---------------------------------------------------------------------------

function formatPlcAssignmentList(
  model: PlcAssignmentListModel,
  options: ReportFormatOptions,
): ReportGroup[] {
  const { language } = options;
  return model.groups.map((g): ReportGroup => {
    const details = joinList([
      g.station,
      reportText(language, 'groups.plcSlot', { rack: g.rack, slot: g.slot }),
    ]);
    const title = withDescription(
      language,
      reportText(language, 'groups.plcModule', { designation: g.designation }),
      g.typeLabel,
    );
    return {
      key: g.designation,
      title: reportText(language, 'groups.details', { title, details }),
      functionNodeId: g.functionNodeId,
      locationNodeId: g.locationNodeId,
      rows: [
        ...g.rows.map((r): ReportRow => {
          const cells = [
            g.designation,
            r.channel,
            r.address,
            r.tagName,
            reportText(language, `values.plcSignalType.${r.signalType}`),
            joinList(r.terminals),
            r.signal,
            joinList(r.fieldDevices),
            r.comment,
            r.pathReference,
            r.reserve ? reportText(language, 'remarks.reserve') : '',
          ];
          return withTargets('plcAssignmentList', { kind: 'data', cells, values: cells }, options, {
            path: objectTarget(r.pathObjectId),
          });
        }),
        ...g.warnings.map((w) => warningRow('plcAssignmentList', g.designation, w, language)),
      ],
    };
  });
}

function formatPlcAddressOverview(
  model: PlcAddressOverviewModel,
  options: ReportFormatOptions,
): ReportGroup[] {
  const { language } = options;
  return model.controllers.map((c): ReportGroup => ({
    key: c.name,
    title: reportText(language, 'groups.plcController', { name: c.name }),
    rows: [
      ...c.rows.map((r): ReportRow => {
        const cells = [
          c.name,
          reportText(language, `values.plcArea.${r.area}`),
          r.from,
          r.to,
          r.designation,
          r.station,
          String(r.channelCount),
          String(r.usedCount),
          String(r.freeCount),
        ];
        return {
          kind: 'data',
          cells,
          values: [...cells.slice(0, 6), r.channelCount, r.usedCount, r.freeCount],
        };
      }),
      ...c.warnings.map((w) => warningRow('plcAddressOverview', c.name, w, language)),
    ],
  }));
}

function formatBusNodeList(model: BusNodeListModel, options: ReportFormatOptions): ReportGroup[] {
  const { language } = options;
  return model.networks.map((n): ReportGroup => ({
    key: n.name,
    title: withDescription(
      language,
      reportText(language, 'groups.busNetwork', { name: n.name }),
      n.protocol,
    ),
    rows: [
      ...n.rows.map((r): ReportRow => {
        const cells = [n.name, r.address, r.nodeName, r.designation, r.description, r.station];
        return { kind: 'data', cells, values: cells };
      }),
      ...n.warnings.map((w) => warningRow('busNodeList', n.name, w, language)),
    ],
  }));
}

// ---------------------------------------------------------------------------
// M8: Verdrahtungsliste, Beschriftungsliste, Kanalbelegung
// ---------------------------------------------------------------------------

/** Gruppe je Schrank; Zeilen erhalten `Pos.` = Index + 1. */
function* cabinetGroup<Row>(
  kind: CabinetReportKind,
  cabinet: CabinetReportGroup<Row>,
  title: string,
  row: (r: Row, position: number) => ReportRow,
  language: Language,
): Steps<ReportGroup> {
  const rows = yield* mapSteps(cabinet.rows, (r, i) => row(r, i + 1));
  for (const w of cabinet.warnings) {
    yield;
    rows.push(warningRow(kind, cabinet.name, w, language));
  }
  return {
    key: cabinet.name,
    title,
    functionNodeId: cabinet.functionNodeId,
    locationNodeId: cabinet.locationNodeId,
    rows,
  };
}

function wiringRemark(row: CabinetWiringRow & { readonly surface?: string }, language: Language) {
  const parts: string[] = [];
  if (row.kind === 'potentialLink') {
    parts.push(reportText(language, 'remarks.cabinetPotentialLink', { potential: row.potential }));
  }
  if (row.kind === 'external') parts.push(reportText(language, 'remarks.cabinetExternal'));
  if (row.kind === 'potential') parts.push(reportText(language, 'remarks.cabinetFeed'));
  if (row.otherNumbers.length > 0) {
    parts.push(
      reportText(language, 'remarks.cabinetOtherNumbers', {
        numbers: row.otherNumbers.join(', '),
      }),
    );
  }
  if (row.crossesSurface) {
    parts.push(
      reportText(language, 'remarks.cabinetCrossesSurface', { surface: row.surface ?? '' }),
    );
  }
  return parts.join('; ');
}

function* formatCabinetWiringList(
  model: CabinetWiringListModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language, decimalSeparator: sep } = options;
  const groups: ReportGroup[] = [];
  for (const c of model.cabinets) {
    groups.push(
      yield* cabinetGroup(
        'cabinetWiringList',
        c,
        // The wiring list does not say where a potential chain is fed; the heading does (ADR 0049).
        reportText(
          language,
          c.rows.some((r) => r.kind === 'potentialLink')
            ? 'groups.cabinetWiringChains'
            : 'groups.cabinet',
          { name: c.name },
        ),
        (r, position): ReportRow => {
          const cells = [
            c.name,
            String(position),
            r.from,
            r.to,
            r.number,
            formatCrossSection(r.crossSection, sep),
            r.color ?? '',
            r.estimatedLength === null ? '' : formatScaled(r.estimatedLength, 100, sep),
            r.ductNames.join(', '),
            wiringRemark(r, language),
          ];
          // Rohwerte: mm in 1/1000.
          const length = r.estimatedLength === null ? null : r.estimatedLength * 10;
          return {
            kind: 'data',
            cells,
            values: [
              c.name,
              position,
              ...cells.slice(2, 5),
              r.crossSection,
              cells[6] ?? '',
              length,
              ...cells.slice(8),
            ],
          };
        },
        language,
      ),
    );
  }
  return groups;
}

function* formatCabinetLabelList(
  model: CabinetLabelListModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language } = options;
  const groups: ReportGroup[] = [];
  for (const c of model.cabinets) {
    groups.push(
      yield* cabinetGroup(
        'cabinetLabelList',
        c,
        reportText(language, 'groups.cabinet', { name: c.name }),
        (r, position): ReportRow => {
          const cells = [
            c.name,
            String(position),
            reportText(language, `values.cabinetLabelKind.${r.kind}`),
            r.text,
            r.description,
            r.place,
            String(r.quantity),
          ];
          return {
            kind: 'data',
            cells,
            values: [c.name, position, ...cells.slice(2, 6), r.quantity],
          };
        },
        language,
      ),
    );
  }
  return groups;
}

function* formatCabinetDuctList(
  model: CabinetDuctListModel,
  options: ReportFormatOptions,
): Steps<ReportGroup[]> {
  const { language, decimalSeparator: sep } = options;
  const mm = (value: number): string => formatScaled(value, 100, sep);
  const groups: ReportGroup[] = [];
  for (const c of model.cabinets) {
    groups.push(
      yield* cabinetGroup(
        'cabinetDuctList',
        c,
        // Kabel zählen im Füllgrad nicht mit (ADR 0049): Hinweis im Seitenkopf.
        reportText(language, 'groups.cabinetDucts', { name: c.name }),
        (r, position): ReportRow => {
          const remarks: string[] = [];
          if (r.exceeded) remarks.push(reportText(language, 'remarks.cabinetOverfilled'));
          if (r.unknownDiameterCount > 0) {
            remarks.push(
              reportText(language, 'remarks.cabinetUnknownDiameter', {
                count: r.unknownDiameterCount,
              }),
            );
          }
          const cells = [
            c.name,
            String(position),
            r.name,
            r.surface,
            `${mm(r.faceWidth)} × ${mm(r.depth)}`,
            mm(r.length),
            String(r.wireCount),
            `${String(Math.floor(r.fillPermille / 10))}${sep}${String(r.fillPermille % 10)}`,
            String(r.limitPercent),
            remarks.join('; '),
          ];
          return {
            kind: 'data',
            cells,
            values: [
              c.name,
              position,
              ...cells.slice(2, 5),
              r.length * 10,
              r.wireCount,
              r.fillPermille * 100,
              r.limitPercent * 1000,
              cells[9] ?? '',
            ],
          };
        },
        language,
      ),
    );
  }
  return groups;
}

/**
 * Berichtsmodell → formatierte Tabelle (`FormatReportTable`). Zellen in Spaltenreihenfolge der
 * `ReportColumnKeys`, Warnzeilen am Ende ihrer Gruppe, Zubehör als Zeilenart `accessory`.
 */
export const formatReportTable = (
  model: AnyReportModel,
  options: ReportFormatOptions,
): ReportTable => drain(formatReportTableSteps(model, options));

/** `formatReportTable` in Schritten (ADR 0076), mit demselben Ergebnis. */
export function* formatReportTableSteps(
  model: AnyReportModel,
  options: ReportFormatOptions,
): Steps<ReportTable> {
  let groups: ReportGroup[];
  switch (model.kind) {
    case 'billOfMaterials':
      groups = yield* formatBom(model, options);
      break;
    case 'deviceList':
      groups = yield* formatDeviceList(model, options);
      break;
    case 'tableOfContents':
      groups = formatToc(model, options);
      break;
    case 'coverSheet':
      groups = formatCover(model);
      break;
    case 'terminalPlan':
      groups = yield* formatTerminalPlan(model, options);
      break;
    case 'cablePlan':
      groups = yield* formatCablePlan(model, options);
      break;
    case 'connectionList':
      groups = yield* formatConnectionList(model, options);
      break;
    case 'plcAssignmentList':
      groups = formatPlcAssignmentList(model, options);
      break;
    case 'plcAddressOverview':
      groups = formatPlcAddressOverview(model, options);
      break;
    case 'busNodeList':
      groups = formatBusNodeList(model, options);
      break;
    case 'cabinetWiringList':
      groups = yield* formatCabinetWiringList(model, options);
      break;
    case 'cabinetLabelList':
      groups = yield* formatCabinetLabelList(model, options);
      break;
    case 'cabinetDuctList':
      groups = yield* formatCabinetDuctList(model, options);
      break;
    case 'revisionList':
      groups = formatRevisionList(model, options.language);
      break;
    case 'revisionComparison':
      groups = formatRevisionComparison(model, options);
      break;
  }
  return {
    kind: model.kind,
    language: options.language,
    title:
      model.kind === 'revisionComparison'
        ? reportText(options.language, 'titles.revisionComparisonOf', {
            before: model.beforeLabel,
            after: model.afterLabel,
          })
        : reportText(options.language, `titles.${model.kind}`),
    columns: reportColumns(model.kind, options.language),
    groups,
  };
}
