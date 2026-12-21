import { type ArticleReportColumnKeys, ReportColumnKeys } from '@ecad/core';
import type {
  AnyReportKind,
  ArticleReportKind,
  CablePlanCable,
  CablePlanModel,
  CablePlanRow,
  ConnectionListModel,
  FormatReportTable,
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
  formatScaled,
  joinList,
  targetCables,
  targetCores,
  targetNumbers,
  targetTexts,
} from './format';
import { ReportGroupColumnKeys } from './capabilities';
import { groupStructureOf } from './structure';
import { reportColumnKeysOf } from './templateTypes';

/** Die drei M5-Berichtsarten (die M6-Arten stehen in `ArticleReportColumnDefaults`). */
type M5ReportKind = Exclude<ReportKind, ArticleReportKind>;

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

/**
 * Hat der Bericht eine Gruppenspalte (Spalte `ReportGroupColumnKeys`, steht in der Seitenansicht im
 * Gruppenkopf)? Verbindungsliste, Inhaltsverzeichnis und Deckblatt haben keine.
 */
export const ReportHasGroupColumn: Readonly<Record<AnyReportKind, boolean>> = Object.fromEntries(
  Object.entries(ReportGroupColumnKeys).map(([kind, key]) => [kind, key !== null]),
) as Record<AnyReportKind, boolean>;

/** Spalten eines Berichts (M5 und M6) in Berichtssprache, Standardreihenfolge. */
export function reportColumns(kind: AnyReportKind, language: Language): ReportColumn[] {
  const defaults = (
    kind in ReportColumnDefaults
      ? ReportColumnDefaults[kind as M5ReportKind]
      : ArticleReportColumnDefaults[kind as keyof typeof ArticleReportColumnDefaults]
  ) as Readonly<Record<string, { readonly align: TextHAlign; readonly width: number }>>;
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
 * Warnzeile: Text in der ersten Datenspalte nach der Gruppenspalte, Gruppenspalte mit dem Gruppenschlüssel
 * (CSV wiederholt die Gruppe in jeder Zeile), übrige Zellen ''.
 */
function warningRow(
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
  language: Language,
): ReportRow {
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
  return {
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
}

function terminalGroup(strip: TerminalPlanStrip, language: Language): ReportGroup {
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
      ...strip.rows.map((r) => terminalRow(strip, r, language)),
      ...strip.warnings.map((w) => warningRow('terminalPlan', strip.designation, w, language)),
    ],
  };
}

function formatTerminalPlan(model: TerminalPlanModel, options: ReportFormatOptions): ReportGroup[] {
  return model.strips.map((s) => terminalGroup(s, options.language));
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

function formatCablePlan(model: CablePlanModel, options: ReportFormatOptions): ReportGroup[] {
  return model.cables.map((c): ReportGroup => ({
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

function formatConnectionList(
  model: ConnectionListModel,
  options: ReportFormatOptions,
): ReportGroup[] {
  const { language } = options;
  const rows: ReportRow[] = model.rows.map((r): ReportRow => {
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
    return {
      kind: 'data',
      cells,
      values: [r.position, ...cells.slice(1, 4), r.crossSection, ...cells.slice(5)],
    };
  });
  for (const w of model.warnings) rows.push(warningRow('connectionList', '', w, language));
  // Eine Gruppe ohne Titel; ohne Zeilen keine Gruppe (leerer Bericht → Hinweisseite).
  return rows.length === 0 ? [] : [{ key: '', title: '', rows }];
}

/**
 * Berichtsmodell → formatierte Tabelle (`FormatReportTable`). Zellen in Spaltenreihenfolge der
 * `ReportColumnKeys`, Warnzeilen am Ende ihrer Gruppe, Zubehör als Zeilenart `accessory`.
 */
export const formatReportTable: FormatReportTable = (model, options): ReportTable => {
  let groups: ReportGroup[];
  switch (model.kind) {
    case 'terminalPlan':
      groups = formatTerminalPlan(model, options);
      break;
    case 'cablePlan':
      groups = formatCablePlan(model, options);
      break;
    case 'connectionList':
      groups = formatConnectionList(model, options);
      break;
  }
  return {
    kind: model.kind,
    language: options.language,
    title: reportText(options.language, `titles.${model.kind}`),
    columns: reportColumns(model.kind, options.language),
    groups,
  };
};
