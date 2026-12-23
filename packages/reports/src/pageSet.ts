import { BomGroupings } from '@ecad/core';
import type {
  AnyReportKind,
  ArticleReportBuildContext,
  BomGrouping,
  BomOptions,
  BuildReportPageSet,
  BuildReportPages,
  CoverSheetLayout,
  EntityId,
  EntityKind,
  Language,
  ReportDefinition,
  ReportFormatOptions,
  ReportKindDependencyMap,
  ReportPageLayout,
  ReportPageSet,
  ReportPageSetContext,
  ReportSettings,
  ReportTable,
  ReportTemplateBody,
  ReportTemplateColumn,
} from '@ecad/core';
import { applyReportTemplate } from './applyTemplate';
import { buildBillOfMaterials } from './bom';
import {
  buildCabinetDuctList,
  buildCabinetLabelList,
  buildCabinetWiringList,
} from './cabinetReports';
import { buildCablePlan } from './cablePlan';
import { getBuiltinReportTemplate } from './builtinTemplates';
import { buildConnectionList } from './connectionList';
import { extendBuildContext, withCabinetModels, withPlcAssignments } from './context';
import { buildDeviceList } from './deviceList';
import { layoutCoverSheet, layoutTemplateTable } from './layout';
import { buildProjectPageOrder, definitionPrefix, definitionTitle } from './pageOrder';
import { buildBusNodeList, buildPlcAddressOverview, buildPlcAssignmentList } from './plcReports';
import { buildRevisionList, revisionComparisonWithoutStates } from './revisionReports';
import { formatReportTable } from './table';
import { buildCoverSheet, buildTableOfContents } from './tableOfContents';
import { buildTerminalPlan } from './terminalPlan';

/**
 * Berichtsseiten (ADR 0036): Definition → Modell → Tabelle → `applyReportTemplate` → Seitenlayout.
 * `buildReportPageSet` rechnet alle Definitionen, das Inhaltsverzeichnis zuletzt mit Fixpunkt, und übernimmt
 * unveränderte Definitionen aus dem letzten Ergebnis.
 */

/**
 * Abhängigkeiten je Berichtsart: Entitätsarten, deren Änderung eine Neuberechnung auslöst. Zusätzlich
 * lösen immer aus: `settings`, `titleBlockTemplate`; Änderungen an Definition bzw. Vorlage selbst erkennt
 * `buildReportPageSet` am Vergleich. `'*'` = jede Änderung.
 */
const structural: readonly EntityKind[] = [
  'device',
  'structureNode',
  'terminalStrip',
  'stripEntry',
  'terminalBridge',
  'terminalType',
  'cable',
  'cableCore',
  'cableType',
  'potential',
  'projectSymbol',
  'page',
  'pageObject',
];
/** M8: Verdrahtung und Aufbau hängen an Schaltplan, Schrank und Artikelmaßen (Einstellungen: immer). */
const cabinetKinds: readonly EntityKind[] = [
  ...structural,
  'article',
  'articleAssignment',
  'cabinet',
  'cabinetSurface',
  'cabinetRail',
  'cabinetDuct',
  'cabinetPlacement',
];
export const ReportKindDependencies: ReportKindDependencyMap = {
  terminalPlan: structural,
  cablePlan: structural,
  connectionList: structural,
  billOfMaterials: [
    'device',
    'structureNode',
    'terminalStrip',
    'stripEntry',
    'terminalBridge',
    'terminalType',
    'cable',
    'cableType',
    'article',
    'articleAssignment',
  ],
  deviceList: [...structural, 'article', 'articleAssignment'],
  // Zeilen aus der Blattreihenfolge (Seitenzahlen anderer Berichte vergleicht `buildReportPageSet`),
  // Funktion/Ort aus der Struktur, Berichtsart und Titel aus den Definitionen.
  tableOfContents: ['page', 'structureNode', 'reportDefinition', 'reportTemplate'],
  coverSheet: ['property'],
  plcAssignmentList: [...structural, 'plcStation', 'plcModule', 'plcChannel'],
  plcAddressOverview: [...structural, 'plcStation', 'plcModule', 'plcChannel'],
  // Ohne Leitungen: nur Teilnehmer, Betriebsmittel und ihre Station.
  busNodeList: ['device', 'structureNode', 'busNetwork', 'busNode', 'plcStation', 'plcModule'],
  cabinetWiringList: cabinetKinds,
  cabinetLabelList: cabinetKinds,
  cabinetDuctList: cabinetKinds,
  // Nur die Entitäten: Seitentitel sind in der Revision eingefroren.
  revisionList: ['revision'],
  revisionComparison: '*',
};

// ---------------------------------------------------------------------------
// Vorlage und Optionen
// ---------------------------------------------------------------------------

/** Vorlage einer Definition: Projektvorlage der Art, sonst Standardvorlage. */
export function resolveDefinitionTemplate(
  definition: ReportDefinition,
  ctx: Pick<ReportPageSetContext, 'language'> & {
    readonly state: ArticleReportBuildContext['state'];
  },
): ReportTemplateBody {
  const own =
    definition.templateId === null
      ? undefined
      : ctx.state.reportTemplates.get(definition.templateId);
  return own?.reportKind === definition.reportKind
    ? own
    : getBuiltinReportTemplate(definition.reportKind, ctx.language);
}

/** Stücklistenoptionen aus der Vorlage (`options.grouping`, `options.includeAccessories`, `options.variant`, sonst `groupBy`). */
export function bomOptionsOfTemplate(template: ReportTemplateBody): BomOptions {
  const g = template.options['grouping'];
  const fromOptions = (BomGroupings as readonly string[]).includes(String(g))
    ? (g as BomGrouping)
    : null;
  const fromGroupBy =
    template.groupBy === 'manufacturer' || template.groupBy === 'category'
      ? template.groupBy
      : null;
  const v = template.options['variant'];
  return {
    grouping: fromOptions ?? fromGroupBy ?? 'none',
    includeAccessories: template.options['includeAccessories'] !== false,
    variant: typeof v === 'string' ? v : undefined,
  };
}

/**
 * Vorlage für die Tabellenstufe der Stückliste: ist gruppiert, wird die Spalte `group` sichtbar (steht in
 * der Seitenansicht im Gruppenkopf, in der CSV in jeder Zeile) und `groupBy` entfällt, weil das Modell
 * schon gruppiert ist.
 */
export function prepareBomTemplate(template: ReportTemplateBody): ReportTemplateBody {
  const { grouping } = bomOptionsOfTemplate(template);
  if (grouping === 'none') return { ...template, groupBy: null };
  const hasGroup = template.columns.some((c) => c.key === 'group');
  const columns: ReportTemplateColumn[] = hasGroup
    ? template.columns.map((c) => (c.key === 'group' ? { ...c, visible: true } : c))
    : [{ key: 'group', visible: true, width: null, header: '' }, ...template.columns];
  return { ...template, columns, groupBy: null };
}

export interface DefinitionTable {
  /** `null` beim Deckblatt (keine Tabelle). */
  readonly table: ReportTable | null;
  readonly template: ReportTemplateBody;
  readonly cover: CoverSheetLayout | null;
}

/**
 * Tabelle einer Definition nach Vorlage (Modell → `formatReportTable` → `applyReportTemplate`), auch für
 * CSV-Export und Vorschau. Beim Deckblatt ist `table` `null` und `cover` das Layout.
 */
export function buildDefinitionTable(
  definition: ReportDefinition,
  build: ArticleReportBuildContext,
  language: Language,
  decimalSeparator: ',' | '.',
  templateOverride?: ReportTemplateBody,
): DefinitionTable {
  const template =
    templateOverride ?? resolveDefinitionTemplate(definition, { state: build.state, language });
  const fmt: ReportFormatOptions = { language, decimalSeparator };
  const filter = definition.filter;
  const kind: AnyReportKind = definition.reportKind;
  let table: ReportTable;
  let effective = template;
  switch (kind) {
    case 'terminalPlan':
      table = formatReportTable(buildTerminalPlan(build, filter), fmt);
      break;
    case 'cablePlan':
      table = formatReportTable(buildCablePlan(build, filter), fmt);
      break;
    case 'connectionList':
      table = formatReportTable(buildConnectionList(build), fmt);
      break;
    case 'plcAssignmentList':
      table = formatReportTable(buildPlcAssignmentList(withPlcAssignments(build), filter), fmt);
      break;
    case 'plcAddressOverview':
      table = formatReportTable(buildPlcAddressOverview(withPlcAssignments(build)), fmt);
      break;
    case 'busNodeList':
      table = formatReportTable(buildBusNodeList(withPlcAssignments(build)), fmt);
      break;
    case 'cabinetWiringList':
      table = formatReportTable(buildCabinetWiringList(withCabinetModels(build)), fmt);
      break;
    case 'cabinetLabelList':
      table = formatReportTable(buildCabinetLabelList(withCabinetModels(build)), fmt);
      break;
    case 'cabinetDuctList':
      table = formatReportTable(buildCabinetDuctList(withCabinetModels(build)), fmt);
      break;
    case 'billOfMaterials':
      table = formatReportTable(
        buildBillOfMaterials(build, { ...bomOptionsOfTemplate(template), filter }),
        fmt,
      );
      effective = prepareBomTemplate(template);
      break;
    case 'deviceList':
      table = formatReportTable(buildDeviceList(build, filter), fmt);
      break;
    case 'tableOfContents':
      table = formatReportTable(buildTableOfContents(build), fmt);
      break;
    case 'revisionList':
      table = formatReportTable(buildRevisionList(build), fmt);
      break;
    case 'revisionComparison':
      // Braucht zwei Stände (`buildRevisionComparison`), als Definition abgelehnt.
      table = revisionComparisonWithoutStates(language);
      break;
    case 'coverSheet': {
      const layout =
        template.coverSheet ?? getBuiltinReportTemplate('coverSheet', language).coverSheet;
      return { table: null, template, cover: layout };
    }
  }
  const out = applyReportTemplate(table, effective, { decimalSeparator });
  return {
    table: definition.title === '' ? out : { ...out, title: definition.title },
    template: effective,
    cover: null,
  };
}

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------

function layoutSettings(definition: ReportDefinition, base: ReportSettings): ReportSettings {
  return {
    pageFormat: definition.pageFormat ?? base.pageFormat,
    orientation: definition.orientation ?? base.orientation,
    templateId: definition.frameTemplateId ?? base.templateId,
  };
}

/** Seiten einer Definition ohne `pageNumbering` (das setzt der Aufrufer aus der Blattreihenfolge). */
function buildRawPages(
  definition: ReportDefinition,
  ctx: ReportPageSetContext,
): readonly ReportPageLayout[] {
  const { language } = ctx;
  const layout = { ...ctx.layout, settings: layoutSettings(definition, ctx.layout.settings) };
  const built = buildDefinitionTable(definition, ctx.build, language, ctx.decimalSeparator);
  const prefix = definitionPrefix(definition, language);
  const pages =
    built.table === null
      ? layoutCoverSheet(
          buildCoverSheet(ctx.build, built.cover ?? { fields: [], topPermille: 250 }),
          layout,
          {
            language,
            topPermille: built.cover?.topPermille ?? 250,
            title: definitionTitle(definition, language),
            designationPrefix: prefix,
          },
        )
      : layoutTemplateTable(built.table, layout, {
          newPagePerGroup: built.template.newPagePerGroup,
        });
  return pages.map((p) => ({
    ...p,
    designation: `${prefix}/${String(p.index)}`,
    definitionId: definition.id,
  }));
}

function numbered(
  definition: ReportDefinition,
  pages: readonly ReportPageLayout[],
  order: ArticleReportBuildContext['pageOrder'],
): ReportPageLayout[] {
  const count = order.entries.length;
  const sheets = new Map<number, number>();
  for (const e of order.entries) {
    if (e.ref.type === 'report' && e.ref.definitionId === definition.id)
      sheets.set(e.ref.index, e.sheet);
  }
  return pages.map((p) => {
    const sheet = sheets.get(p.index);
    return sheet === undefined ? p : { ...p, pageNumbering: { index: sheet, count } };
  });
}

/**
 * `BuildReportPages`: eine Definition → Seiten (Kennung `<Kürzel>/<i>`, `definitionId`, `pageNumbering`
 * aus `ctx.build.pageOrder`, soweit die Seite dort vorkommt).
 */
export const buildReportPages: BuildReportPages = (definition, ctx) =>
  numbered(definition, buildRawPages(definition, ctx), ctx.build.pageOrder);

// ---------------------------------------------------------------------------
// Seitensatz
// ---------------------------------------------------------------------------

/** Ergebnis von `buildReportPageSet` mit Angaben zur Übernahme (für Tests und die Aktualisierungslogik). */
export interface ReportPageSetResult extends ReportPageSet {
  /** Definitionen, deren Seiten aus dem letzten Ergebnis übernommen wurden. */
  readonly reused: ReadonlySet<EntityId>;
  /** Läufe der Fixpunktrechnung des Inhaltsverzeichnisses (0 ohne Inhaltsverzeichnis). */
  readonly tocRuns: number;
  /** Interna für die nächste Übernahme. */
  readonly internal: {
    readonly raw: ReadonlyMap<EntityId, readonly ReportPageLayout[]>;
    readonly inputs: ReadonlyMap<EntityId, DefinitionInput>;
    readonly contextKey: string;
  };
}

interface DefinitionInput {
  readonly definition: ReportDefinition;
  readonly template: ReportTemplateBody | undefined;
}

const MaxTocRuns = 3;

function isResult(set: ReportPageSet): set is ReportPageSetResult {
  return (set as Partial<ReportPageSetResult>).internal !== undefined;
}

export function buildReportPageSet(
  state: Parameters<BuildReportPageSet>[0],
  ctx: Parameters<BuildReportPageSet>[1],
  previous?: Parameters<BuildReportPageSet>[2],
): ReportPageSetResult {
  const { language } = ctx;
  const ids = [...state.getReportDefinitionIds('front'), ...state.getReportDefinitionIds('back')];
  const definitions = ids.flatMap((id) => {
    const d = state.reportDefinitions.get(id);
    return d === undefined ? [] : [d];
  });
  const contextKey = JSON.stringify([
    language,
    ctx.decimalSeparator,
    ctx.layout.settings,
    ctx.build.usages.variant,
    ctx.build.projectInfo.name,
    ctx.build.projectInfo.description,
  ]);
  const prev = previous !== undefined && isResult(previous.set) ? previous.set : undefined;
  const changed = previous?.changedKinds ?? new Set<EntityKind>();
  const alwaysChanged = changed.has('settings') || changed.has('titleBlockTemplate');

  const raw = new Map<EntityId, readonly ReportPageLayout[]>();
  const inputs = new Map<EntityId, DefinitionInput>();
  const reused = new Set<EntityId>();
  const placeholderOrder = buildProjectPageOrder(state, new Map(), language);
  // Belegung, Aufbau und Verdrahtung höchstens einmal je Seitensatz berechnen (verzögert).
  const base = withCabinetModels(withPlcAssignments(ctx.build));
  const buildCtx = (order: ArticleReportBuildContext['pageOrder']): ReportPageSetContext => ({
    ...ctx,
    build: extendBuildContext(base, { pageOrder: order }),
  });

  const canReuse = (def: ReportDefinition, input: DefinitionInput): boolean => {
    if (prev === undefined || alwaysChanged || prev.internal.contextKey !== contextKey)
      return false;
    const old = prev.internal.inputs.get(def.id);
    if (old === undefined || old.template !== input.template) return false;
    if (old.definition !== def && JSON.stringify(old.definition) !== JSON.stringify(def))
      return false;
    const deps = ReportKindDependencies[def.reportKind];
    if (deps === '*') return changed.size === 0;
    return !deps.some((k) => changed.has(k));
  };

  for (const def of definitions) {
    const template =
      def.templateId === null ? undefined : state.reportTemplates.get(def.templateId);
    const input = { definition: def, template };
    inputs.set(def.id, input);
    if (def.reportKind === 'tableOfContents') continue;
    const old = prev?.internal.raw.get(def.id);
    if (old !== undefined && canReuse(def, input)) {
      raw.set(def.id, old);
      reused.add(def.id);
    } else {
      raw.set(def.id, buildRawPages(def, buildCtx(placeholderOrder)));
    }
  }

  // Titel der Berichtsseiten aus den berechneten Seiten in die Blattreihenfolge übernehmen.
  const withTitles = (
    order: ArticleReportBuildContext['pageOrder'],
  ): ArticleReportBuildContext['pageOrder'] => ({
    entries: order.entries.map((e) => {
      if (e.ref.type !== 'report') return e;
      const title = raw.get(e.ref.definitionId)?.[e.ref.index - 1]?.title;
      return title === undefined ? e : { ...e, title };
    }),
  });
  const counts = new Map<EntityId, number>();
  const tocDefs = definitions.filter((d) => d.reportKind === 'tableOfContents');
  for (const def of definitions) {
    if (def.reportKind !== 'tableOfContents') counts.set(def.id, raw.get(def.id)?.length ?? 0);
  }
  for (const def of tocDefs) {
    counts.set(def.id, Math.max(1, prev?.internal.raw.get(def.id)?.length ?? 1));
  }

  // Fixpunkt: die Seitenzahl des Inhaltsverzeichnisses verschiebt die Blattnummern.
  // Unverändertes Inhaltsverzeichnis übernehmen, wenn auch die Blattreihenfolge gleich geblieben ist.
  const candidates = tocDefs.flatMap((def) => {
    const old = prev?.internal.raw.get(def.id);
    const input = inputs.get(def.id);
    if (old === undefined || input === undefined || !canReuse(def, input)) return [];
    raw.set(def.id, old);
    return [def.id];
  });
  let order = withTitles(buildProjectPageOrder(state, counts, language));
  const reuseToc =
    candidates.length === tocDefs.length &&
    prev !== undefined &&
    JSON.stringify(prev.order.entries) === JSON.stringify(order.entries);
  if (reuseToc) for (const id of candidates) reused.add(id);
  let tocRuns = 0;
  let stable = reuseToc;
  while (!stable && tocDefs.length > 0 && tocRuns < MaxTocRuns) {
    tocRuns++;
    stable = true;
    for (const def of tocDefs) {
      const pages = buildRawPages(def, buildCtx(order));
      raw.set(def.id, pages);
      if (pages.length !== counts.get(def.id)) {
        counts.set(def.id, pages.length);
        stable = false;
      }
    }
    if (!stable) order = withTitles(buildProjectPageOrder(state, counts, language));
  }
  // Nach dem letzten Lauf noch nicht stabil (N10): Inhalt mit der endgültigen Reihenfolge bauen.
  if (!stable) for (const def of tocDefs) raw.set(def.id, buildRawPages(def, buildCtx(order)));

  const pages = new Map<EntityId, readonly ReportPageLayout[]>();
  for (const def of definitions) pages.set(def.id, numbered(def, raw.get(def.id) ?? [], order));
  return { pages, order, reused, tocRuns, internal: { raw, inputs, contextKey } };
}

export const _contract: BuildReportPageSet = buildReportPageSet;
