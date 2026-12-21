import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import { BuiltinIds, ProjectSettingsId } from '../contracts/document';
import type { TitleBlockDefinition, TitleBlockTemplate } from '../contracts/titleBlock';
import { ok } from '../result';
import { failResult } from './helpers';

/** Fügt eine Vorlage hinzu (z. B. aus einer importierten Datei; Definition wird beim Anwenden geprüft). */
export function addTitleBlockTemplate(name: string, definition: TitleBlockDefinition): Command {
  return {
    labelKey: 'commands.addTitleBlockTemplate',
    prepare({ generateId }) {
      const t: TitleBlockTemplate = { id: generateId(), name, builtinKey: null, definition };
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
