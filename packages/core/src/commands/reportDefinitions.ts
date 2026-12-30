import type { DocumentState } from '../contracts/commands';
import type { ChangeBuilder as Builder } from './builder';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type {
  AnyReportKind,
  ReportDefinition,
  ReportDefinitionCommandFactories,
  ReportSection,
  ReportTemplate,
} from '../contracts/reportTemplates';
import {
  ReportDefinitionLimits,
  ReportSections,
  ReportTemplateLimits,
} from '../contracts/reportTemplates';
import { ok } from '../result';
import { findDefinitionFitProblem } from '../titleblock/templateUsage';
import { ChangeBuilder } from './builder';
import { failResult } from './helpers';

/** Befehle für Berichtsdefinitionen und -vorlagen (ADR 0036). Fehler → `params.reason`. */

const PrefixPattern = new RegExp(ReportDefinitionLimits.designationPrefixPattern);
const NamePattern = new RegExp(ReportTemplateLimits.namePattern);

function section(b: Builder, s: ReportSection): ReportDefinition[] {
  return b
    .allDefinitions()
    .filter((d) => d.section === s)
    .sort((x, y) => x.sortIndex - y.sortIndex || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

function nextIndex(b: Builder, s: ReportSection): number {
  const list = section(b, s);
  return (list[list.length - 1]?.sortIndex ?? 0) + 10;
}

/** Felder einer Definition prüfen (Titel, Kürzel, Vorlage, Rahmenvorlage). */
function checkDefinition(b: Builder, d: ReportDefinition): EcadResult<void> {
  if (!ReportSections.includes(d.section)) return failResult('invalidSection');
  if (d.title.length > ReportDefinitionLimits.titleMaxLength) {
    return failResult('titleTooLong');
  }
  if (d.designationPrefix !== '' && !PrefixPattern.test(d.designationPrefix)) {
    return failResult('invalidPrefix', { prefix: d.designationPrefix });
  }
  if (d.templateId !== null) {
    const t = b.template(d.templateId);
    if (t === undefined) return failResult('unknownTemplate', { id: d.templateId });
    if (t.reportKind !== d.reportKind) return failResult('templateKindMismatch', { id: t.id });
  }
  if (d.frameTemplateId !== null && b.titleBlockTemplate(d.frameTemplateId) === undefined) {
    return failResult('unknownFrameTemplate', { id: d.frameTemplateId });
  }
  return ok(undefined);
}

/** Eigene Vorlage oder eigenes Blatt muss Platz für Schriftfeld und Bericht lassen (ADR 0096). */
function checkDefinitionFit(state: DocumentState, d: ReportDefinition): EcadResult<void> {
  const problem = findDefinitionFitProblem(state, d);
  if (problem === null) return ok(undefined);
  const { templateId, format, orientation, reason } = problem;
  return failResult('templateDoesNotFit', { id: templateId, format, orientation, fit: reason });
}

/** Reihenfolge eines Abschnitts neu nummerieren (10, 20 …), nur Änderungen schreiben. */
function renumber(b: Builder, s: ReportSection, order: readonly ReportDefinition[]): void {
  order.forEach((d, i) => {
    const sortIndex = (i + 1) * 10;
    const cur = b.definition(d.id) ?? d;
    if (cur.sortIndex !== sortIndex || cur.section !== s) {
      b.putDefinition({ ...cur, section: s, sortIndex });
    }
  });
}

/** „Standardberichte anlegen“: Reihenfolge laut Contract. */
export const DefaultReportDefinitions: readonly {
  readonly reportKind: AnyReportKind;
  readonly section: ReportSection;
}[] = [
  { reportKind: 'coverSheet', section: 'front' },
  { reportKind: 'tableOfContents', section: 'front' },
  { reportKind: 'deviceList', section: 'back' },
  { reportKind: 'billOfMaterials', section: 'back' },
  { reportKind: 'terminalPlan', section: 'back' },
  { reportKind: 'cablePlan', section: 'back' },
  { reportKind: 'connectionList', section: 'back' },
];

/** M7: nur anlegen, wenn das Projekt Baugruppen bzw. ein Netzwerk hat (sonst bleibt die Reihe wie in M6). */
const PlcDefaultReportDefinitions: readonly {
  readonly reportKind: AnyReportKind;
  readonly section: ReportSection;
  readonly needs: 'modules' | 'networks';
}[] = [
  { reportKind: 'plcAssignmentList', section: 'back', needs: 'modules' },
  { reportKind: 'plcAddressOverview', section: 'back', needs: 'modules' },
  { reportKind: 'busNodeList', section: 'back', needs: 'networks' },
];

/** M8: Verdrahtungs- und Beschriftungsliste nur anlegen, wenn es einen Schrank gibt. */
const CabinetDefaultReportDefinitions: readonly {
  readonly reportKind: AnyReportKind;
  readonly section: ReportSection;
}[] = [
  { reportKind: 'cabinetWiringList', section: 'back' },
  { reportKind: 'cabinetLabelList', section: 'back' },
];

function checkTemplate(
  b: Builder,
  t: Omit<ReportTemplate, 'id'>,
  exceptId: EntityId | null,
): EcadResult<void> {
  if (!NamePattern.test(t.name)) return failResult('invalidName');
  if (t.description.length > ReportTemplateLimits.descriptionMaxLength) {
    return failResult('descriptionTooLong');
  }
  const clash = b.allTemplates().find((x) => x.name === t.name && x.id !== exceptId);
  if (clash !== undefined) return failResult('duplicateName', { name: t.name });
  if (b.allTemplates().length >= ReportTemplateLimits.maxTemplates && exceptId === null) {
    return failResult('tooManyTemplates');
  }
  return ok(undefined);
}

export const createDefinition: ReportDefinitionCommandFactories['createDefinition'] = (input) => ({
  labelKey: 'commands.createReportDefinition',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    if (b.allDefinitions().length >= ReportDefinitionLimits.maxDefinitions) {
      return failResult('tooManyDefinitions');
    }
    const def: ReportDefinition = {
      ...input,
      id: generateId(),
      sortIndex: nextIndex(b, input.section),
    };
    const r = checkDefinition(b, def);
    if (!r.ok) return r;
    if (def.frameTemplateId !== null || def.pageFormat !== null || def.orientation !== null) {
      const fit = checkDefinitionFit(state, def);
      if (!fit.ok) return fit;
    }
    b.putDefinition(def);
    return ok(b.build());
  },
});

export const updateDefinition: ReportDefinitionCommandFactories['updateDefinition'] = (
  id,
  patch,
) => ({
  labelKey: 'commands.updateReportDefinition',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const cur = b.definition(id);
    if (cur === undefined) return failResult('unknownDefinition', { id });
    let next: ReportDefinition = { ...cur, ...patch, id };
    if (next.section !== cur.section) next = { ...next, sortIndex: nextIndex(b, next.section) };
    const r = checkDefinition(b, next);
    if (!r.ok) return r;
    if (
      next.frameTemplateId !== cur.frameTemplateId ||
      next.pageFormat !== cur.pageFormat ||
      next.orientation !== cur.orientation
    ) {
      const fit = checkDefinitionFit(state, next);
      if (!fit.ok) return fit;
    }
    b.putDefinition(next);
    return ok(b.build());
  },
});

export const moveDefinitions: ReportDefinitionCommandFactories['moveDefinitions'] = (
  ids,
  target,
  beforeId,
) => ({
  labelKey: 'commands.moveReportDefinitions',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const moved: ReportDefinition[] = [];
    for (const id of new Set(ids)) {
      const d = b.definition(id);
      if (d === undefined) return failResult('unknownDefinition', { id });
      moved.push(d);
    }
    if (!ReportSections.includes(target)) return failResult('invalidSection');
    const movedIds = new Set(moved.map((d) => d.id));
    if (beforeId !== null) {
      const before = b.definition(beforeId);
      if (before?.section !== target || movedIds.has(beforeId)) {
        return failResult('invalidPosition', { id: beforeId });
      }
    }
    // Reihenfolge der verschobenen: nach bisheriger Lage (Abschnitt, Index)
    const block = moved.sort(
      (x, y) =>
        ReportSections.indexOf(x.section) - ReportSections.indexOf(y.section) ||
        x.sortIndex - y.sortIndex ||
        (x.id < y.id ? -1 : 1),
    );
    const rest = section(b, target).filter((d) => !movedIds.has(d.id));
    const at = beforeId === null ? rest.length : rest.findIndex((d) => d.id === beforeId);
    renumber(b, target, [...rest.slice(0, at), ...block, ...rest.slice(at)]);
    // Quellabschnitte lückenlos halten
    for (const s of ReportSections) {
      if (s !== target) renumber(b, s, section(b, s));
    }
    return ok(b.build());
  },
});

export const deleteDefinitions: ReportDefinitionCommandFactories['deleteDefinitions'] = (ids) => ({
  labelKey: 'commands.deleteReportDefinitions',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    for (const id of new Set(ids)) {
      if (b.definition(id) === undefined) return failResult('unknownDefinition', { id });
      b.removeDefinition(id);
    }
    return ok(b.build());
  },
});

export const createDefaultDefinitions: ReportDefinitionCommandFactories['createDefaultDefinitions'] =
  () => ({
    labelKey: 'commands.createDefaultReports',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const have = new Set(b.allDefinitions().map((d) => d.reportKind));
      const specs = [
        ...DefaultReportDefinitions,
        ...PlcDefaultReportDefinitions.filter((s) =>
          s.needs === 'modules' ? state.plcModules.size > 0 : state.busNetworks.size > 0,
        ),
        ...(state.cabinets.size > 0 ? CabinetDefaultReportDefinitions : []),
      ];
      for (const spec of specs) {
        if (have.has(spec.reportKind)) continue;
        if (b.allDefinitions().length >= ReportDefinitionLimits.maxDefinitions) {
          return failResult('tooManyDefinitions');
        }
        b.putDefinition({
          id: generateId(),
          reportKind: spec.reportKind,
          section: spec.section,
          sortIndex: nextIndex(b, spec.section),
          title: '',
          templateId: null,
          filter: {},
          pageFormat: null,
          orientation: null,
          frameTemplateId: null,
          designationPrefix: '',
        });
      }
      return ok(b.build());
    },
  });

export const createTemplate: ReportDefinitionCommandFactories['createTemplate'] = (input) => ({
  labelKey: 'commands.createReportTemplate',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const r = checkTemplate(b, input, null);
    if (!r.ok) return r;
    b.putTemplate({ ...input, id: generateId() });
    return ok(b.build());
  },
});

export const updateTemplate: ReportDefinitionCommandFactories['updateTemplate'] = (id, patch) => ({
  labelKey: 'commands.updateReportTemplate',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const cur = b.template(id);
    if (cur === undefined) return failResult('unknownTemplate', { id });
    const next: ReportTemplate = { ...cur, ...patch, id };
    const r = checkTemplate(b, next, id);
    if (!r.ok) return r;
    b.putTemplate(next);
    if (next.reportKind !== cur.reportKind) {
      // Art geändert: Definitionen, die die Vorlage nutzen, fallen auf die Standardvorlage zurück
      for (const d of b.allDefinitions()) {
        if (d.templateId === id) b.putDefinition({ ...d, templateId: null });
      }
    }
    return ok(b.build());
  },
});

export const deleteTemplate: ReportDefinitionCommandFactories['deleteTemplate'] = (id) => ({
  labelKey: 'commands.deleteReportTemplate',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    if (b.template(id) === undefined) return failResult('unknownTemplate', { id });
    for (const d of b.allDefinitions()) {
      if (d.templateId === id) b.putDefinition({ ...d, templateId: null });
    }
    b.removeTemplate(id);
    return ok(b.build());
  },
});

export const reportDefinitionCommandFactories: ReportDefinitionCommandFactories = {
  createDefinition,
  updateDefinition,
  moveDefinitions,
  deleteDefinitions,
  createDefaultDefinitions,
  createTemplate,
  updateTemplate,
  deleteTemplate,
};
