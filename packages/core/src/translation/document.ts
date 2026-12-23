/** Anbindung des Wörterbuchs an das Dokumentmodell: Zeilen, Vorschau und Befehl (ADR 0063). */
import type { EntityChange } from '../contracts/changes';
import { ProjectSettingsId } from '../contracts/document';
import { TranslationLimits } from '../contracts/translation';
import type {
  CollectTranslationRows,
  CreateTranslationImportCommand,
  PlanTranslationImport,
  Translation,
  TranslationImportItem,
} from '../contracts/translation';
import { ecadError, err, ok } from '../result';
import { listTextUsages } from './fields';
import { planImport } from './plan';
import { buildTranslationRows } from './rows';

/** Contract `CollectTranslationRows`. */
export const collectTranslationRows: CollectTranslationRows = (state, projectInfo) =>
  buildTranslationRows(listTextUsages(state, projectInfo), state.translations.values());

/** Contract `PlanTranslationImport`. */
export const planTranslationImport: PlanTranslationImport = (state, table, projectInfo) =>
  planImport(
    {
      translations: state.translations.values(),
      languages: state.settings.languages,
      // Alle: Eine Datei mit neuer Sprache bringt auch die mitgelieferten Vorlagentexte mit.
      usages: listTextUsages(state, projectInfo, { builtinTexts: true }),
    },
    table,
  );

/**
 * Contract `CreateTranslationImportCommand`: ein Undo-Schritt. `add` und `update` immer, `conflict` und
 * `unusedSource` nur gewählt, `invalid` nie. Sprachen mit übernommenen Texten werden Zielsprachen.
 */
export const createTranslationImportCommand: CreateTranslationImportCommand = (table, options) => ({
  labelKey: 'commands.importTranslations',
  prepare({ state, generateId }) {
    const accepted = new Set(options.acceptKeys);
    const applied = planTranslationImport(state, table, options.projectInfo).items.filter(
      (item) =>
        item.action === 'add' ||
        item.action === 'update' ||
        (item.action !== 'invalid' && accepted.has(item.key)),
    );
    if (applied.length === 0) return ok({ changes: [] });

    const changes: EntityChange[] = [];
    const { languages } = state.settings;
    const targets = new Set(languages.targets);
    for (const item of applied) targets.add(item.language);
    if (targets.size > TranslationLimits.maxTargets) {
      return err(
        ecadError(
          'INVALID_DOCUMENT_CHANGE',
          { reason: 'tooManyLanguages', max: TranslationLimits.maxTargets },
          'too many target languages',
        ),
      );
    }
    if (targets.size > languages.targets.length) {
      changes.push({
        kind: 'settings',
        id: ProjectSettingsId,
        before: state.settings,
        after: { ...state.settings, languages: { ...languages, targets: [...targets] } },
      });
    }

    // Je Eintrag eine Änderung, auch wenn mehrere Sprachen kommen.
    const entries = new Map<string, TranslationImportItem[]>();
    for (const item of applied) {
      const key = JSON.stringify([item.scope, item.source]);
      const list = entries.get(key);
      if (list === undefined) entries.set(key, [item]);
      else list.push(item);
    }
    const existing = new Map(
      [...state.translations.values()].map((t) => [JSON.stringify([t.scope, t.source]), t]),
    );
    for (const [key, items] of entries) {
      const first = items[0];
      if (first === undefined) continue;
      const before = existing.get(key) ?? null;
      const texts: Record<string, string> = { ...before?.texts };
      for (const item of items) texts[item.language] = item.after;
      const after: Translation = {
        id: before?.id ?? generateId(),
        scope: first.scope,
        source: first.source,
        texts,
      };
      changes.push({ kind: 'translation', id: after.id, before, after });
    }
    return ok({ changes });
  },
});
