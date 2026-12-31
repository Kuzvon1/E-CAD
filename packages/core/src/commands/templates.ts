import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type { TemplateEditorFunctions } from '../contracts/templateEditor';
import type { EntityId } from '../contracts/document';
import { BuiltinIds, ProjectSettingsId } from '../contracts/document';
import type { TitleBlockDefinition, TitleBlockTemplate } from '../contracts/titleBlock';
import { canonicalEquals } from '../model/canonical';
import { validateTitleBlockDefinition } from '../model/validate';
import { ok } from '../result';
import { checkTemplateFit } from '../titleblock/templateUsage';
import { failResult } from './helpers';

/** Fügt eine Vorlage hinzu (z. B. aus einer importierten Datei; Definition wird beim Anwenden geprüft). */
export function addTitleBlockTemplate(name: string, definition: TitleBlockDefinition): Command {
  return {
    labelKey: 'commands.addTitleBlockTemplate',
    prepare({ state, generateId }) {
      const t: TitleBlockTemplate = { id: generateId(), name, builtinKey: null, definition };
      // Import: eine Vorlage, die auf keines der benutzten Blätter passt, kommt nicht ins Projekt.
      if (validateTitleBlockDefinition(definition).ok) {
        const [problem] = checkTemplateFit(state, t.id, definition);
        if (problem !== undefined) {
          const { format, orientation, reason } = problem;
          return failResult('templateDoesNotFit', { id: t.id, format, orientation, fit: reason });
        }
      }
      return ok({ changes: [{ kind: 'titleBlockTemplate', id: t.id, before: null, after: t }] });
    },
  };
}

/** Kopiert eine (auch mitgelieferte) Vorlage als eigene. */
export function copyTitleBlockTemplate(sourceId: EntityId, name?: string): Command {
  return {
    labelKey: 'commands.copyTitleBlockTemplate',
    prepare({ state, generateId }) {
      const src = state.titleBlockTemplates.get(sourceId);
      if (src === undefined) return failResult('unknownTemplate', { id: sourceId });
      const t: TitleBlockTemplate = {
        id: generateId(),
        name: name ?? `${src.name} (Kopie)`,
        builtinKey: null,
        definition: src.definition,
      };
      return ok({ changes: [{ kind: 'titleBlockTemplate', id: t.id, before: null, after: t }] });
    },
  };
}

export function renameTitleBlockTemplate(id: EntityId, name: string): Command {
  return {
    labelKey: 'commands.renameTitleBlockTemplate',
    prepare({ state }) {
      const t = state.titleBlockTemplates.get(id);
      if (t === undefined) return failResult('unknownTemplate', { id });
      if (t.builtinKey !== null) return failResult('builtinModify', { id });
      return ok({
        changes: [{ kind: 'titleBlockTemplate', id, before: t, after: { ...t, name } }],
      });
    },
  };
}

/**
 * Speichert den Entwurf des Schriftfeld-Editors (ADR 0096): ein ChangeSet. `expected` ist die Fassung, von der die
 * Bearbeitung ausging. Passt der Entwurf auf eine benutzte Blattgröße nicht, nennen die Parameter die erste
 * (`format`, `orientation`, `fit`).
 */
export const updateTitleBlockTemplate: TemplateEditorFunctions['updateTemplate'] = (
  id,
  expected,
  next,
) => ({
  labelKey: 'commands.updateTitleBlockTemplate',
  prepare({ state }) {
    const t = state.titleBlockTemplates.get(id);
    if (t === undefined) return failResult('unknownTemplate', { id });
    if (t.builtinKey !== null) return failResult('builtinModify', { id });
    if (!canonicalEquals(t.definition, expected)) return failResult('templateChanged', { id });
    if (t.name === next.name && canonicalEquals(t.definition, next.definition)) {
      return ok({ changes: [] });
    }
    const valid = validateTitleBlockDefinition(next.definition);
    if (!valid.ok) return valid;
    const [problem] = checkTemplateFit(state, id, next.definition);
    if (problem !== undefined) {
      const { format, orientation, reason } = problem;
      return failResult('templateDoesNotFit', { id, format, orientation, fit: reason });
    }
    const after = { ...t, name: next.name, definition: next.definition };
    return ok({ changes: [{ kind: 'titleBlockTemplate', id, before: t, after }] });
  },
});

/**
 * Weist die Vorlage allen Seiten zu, die sie noch nicht benutzen (ein ChangeSet). `asDefault`: auch Vorgabe für
 * neue Seiten; eine abweichende Berichtsvorlage entfällt, damit die Berichtsseiten der Vorgabe folgen. Passt die
 * Vorlage auf ein benutztes Blatt nicht, ändert sich nichts.
 */
export function assignTitleBlockTemplate(
  id: EntityId,
  { asDefault }: { readonly asDefault: boolean },
): Command {
  return {
    labelKey: 'commands.assignTitleBlockTemplate',
    prepare({ state }) {
      const t = state.titleBlockTemplates.get(id);
      if (t === undefined) return failResult('unknownTemplate', { id });
      const changes: EntityChange[] = [];
      for (const p of state.pages.values()) {
        // „Ohne Rahmen“ ist eine bewusste Wahl und bleibt.
        if (p.templateId !== null && p.templateId !== id) {
          changes.push({ kind: 'page', id: p.id, before: p, after: { ...p, templateId: id } });
        }
      }
      const { settings } = state;
      const otherReports =
        settings.reports.templateId !== null && settings.reports.templateId !== id;
      if (asDefault && (settings.defaultTemplateId !== id || otherReports)) {
        changes.push({
          kind: 'settings',
          id: ProjectSettingsId,
          before: settings,
          after: {
            ...settings,
            defaultTemplateId: id,
            ...(otherReports ? { reports: { ...settings.reports, templateId: null } } : {}),
          },
        });
      }
      if (changes.length === 0) return ok({ changes });
      const [problem] = checkTemplateFit(state, id, t.definition);
      if (problem !== undefined) {
        const { format, orientation, reason } = problem;
        return failResult('templateDoesNotFit', { id, format, orientation, fit: reason });
      }
      return ok({ changes });
    },
  };
}

/**
 * Löscht eine eigene Vorlage. Seiten (und die Projekteinstellung), die sie verwenden, wechseln im selben
 * ChangeSet auf die mitgelieferte Standardvorlage; zeigt die Berichtsvorlage (`settings.reports.templateId`)
 * auf sie, wird diese `null` (= Standardvorlage, wie beim ladetoleranten Laden; M5 Review B2).
 */
export function deleteTitleBlockTemplate(id: EntityId): Command {
  return {
    labelKey: 'commands.deleteTitleBlockTemplate',
    prepare({ state }) {
      const t = state.titleBlockTemplates.get(id);
      if (t === undefined) return failResult('unknownTemplate', { id });
      if (t.builtinKey !== null) return failResult('builtinDelete', { id });
      const fallback = state.titleBlockTemplates.has(BuiltinIds.defaultTitleBlockTemplate)
        ? BuiltinIds.defaultTitleBlockTemplate
        : null;
      const changes: EntityChange[] = [];
      for (const p of state.pages.values()) {
        if (p.templateId === id) {
          changes.push({
            kind: 'page',
            id: p.id,
            before: p,
            after: { ...p, templateId: fallback },
          });
        }
      }
      // M6: Berichtsdefinitionen mit dieser Rahmenvorlage fallen auf die Projektvorgabe zurück
      for (const d of state.reportDefinitions.values()) {
        if (d.frameTemplateId === id) {
          changes.push({
            kind: 'reportDefinition',
            id: d.id,
            before: d,
            after: { ...d, frameTemplateId: null },
          });
        }
      }
      const usesDefault = state.settings.defaultTemplateId === id;
      const usesReports = state.settings.reports.templateId === id;
      if (usesDefault || usesReports) {
        changes.push({
          kind: 'settings',
          id: ProjectSettingsId,
          before: state.settings,
          after: {
            ...state.settings,
            ...(usesDefault ? { defaultTemplateId: fallback } : {}),
            ...(usesReports ? { reports: { ...state.settings.reports, templateId: null } } : {}),
          },
        });
      }
      changes.push({ kind: 'titleBlockTemplate', id, before: t, after: null });
      return ok({ changes });
    },
  };
}
