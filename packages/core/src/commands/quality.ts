/**
 * Befehle für eigene Regeln, Ausnahmen, Regeldatei und Wörterbuch (Contract `QualityCommandFactories`).
 * Eindeutigkeit und Grenzen prüft das Modell beim Anwenden. Revisionen: `RevisionCommandFactories` (T4).
 */
import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import { ProjectSettingsId, type EntityId } from '../contracts/document';
import type { QualityCommandFactories } from '../contracts/qualityModel';
import type { CustomRule, RuleException, RuleFile } from '../contracts/ruleConfig';
import type { Translation } from '../contracts/translation';
import { canonicalEquals } from '../model/canonical';
import { ok } from '../result';
import { validateRuleFile } from '../rules/config/ruleFile';
import { validateCustomRuleBody } from '../rules/custom/validate';
import { failResult } from './helpers';

/** `before` → `after` als Änderung; gleicher Inhalt ergibt keine. */
function change<T extends { readonly id: EntityId }>(
  kind: EntityChange['kind'],
  before: T | null,
  after: T | null,
): EntityChange[] {
  if (canonicalEquals(before, after)) return [];
  return [{ kind, id: (after ?? before)?.id, before, after } as unknown as EntityChange];
}

export function createCustomRule(input: Omit<CustomRule, 'id'>): Command {
  return {
    labelKey: 'commands.createCustomRule',
    prepare({ generateId }) {
      const body = validateCustomRuleBody(input);
      if (!body.ok) return body;
      return ok({ changes: change('customRule', null, { id: generateId(), ...body.value }) });
    },
  };
}

export function updateCustomRule(id: EntityId, patch: Partial<Omit<CustomRule, 'id'>>): Command {
  return {
    labelKey: 'commands.updateCustomRule',
    prepare({ state }) {
      const before = state.customRules.get(id);
      if (before === undefined) return failResult('unknownCustomRule', { id });
      const body = validateCustomRuleBody({ ...before, ...patch });
      if (!body.ok) return body;
      return ok({ changes: change('customRule', before, { id, ...body.value }) });
    },
  };
}

export function deleteCustomRules(ids: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteCustomRules',
    prepare({ state }) {
      const changes: EntityChange[] = [];
      for (const id of new Set(ids)) {
        const before = state.customRules.get(id);
        if (before === undefined) return failResult('unknownCustomRule', { id });
        changes.push(...change('customRule', before, null));
      }
      return ok({ changes });
    },
  };
}

/** Je Befund (`key`) höchstens eine Ausnahme: Eine vorhandene wird ersetzt (Befund hatte sich geändert). */
export function addRuleExceptions(inputs: readonly Omit<RuleException, 'id'>[]): Command {
  return {
    labelKey: 'commands.addRuleExceptions',
    prepare({ state, generateId }) {
      const existing = new Map([...state.ruleExceptions.values()].map((e) => [e.key, e]));
      const changes: EntityChange[] = [];
      for (const input of new Map(inputs.map((e) => [e.key, e])).values()) {
        const before = existing.get(input.key) ?? null;
        const after: RuleException = { ...input, id: before?.id ?? generateId() };
        changes.push(...change('ruleException', before, after));
      }
      return ok({ changes });
    },
  };
}

export function deleteRuleExceptions(ids: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteRuleExceptions',
    prepare({ state }) {
      const changes: EntityChange[] = [];
      for (const id of new Set(ids)) {
        const before = state.ruleExceptions.get(id);
        if (before === undefined) return failResult('unknownRuleException', { id });
        changes.push(...change('ruleException', before, null));
      }
      return ok({ changes });
    },
  };
}

/** Einstellungen ersetzen, gleichnamige Regeln ersetzen, übrige anlegen; nichts löschen. */
export function importRuleFile(file: RuleFile): Command {
  return {
    labelKey: 'commands.importRuleFile',
    prepare({ state, generateId }) {
      const checked = validateRuleFile(file);
      if (!checked.ok) return checked;
      const { settings, customRules } = checked.value.file;
      const after = { ...state.settings, ruleCheck: settings };
      const changes: EntityChange[] = canonicalEquals(state.settings, after)
        ? []
        : [{ kind: 'settings', id: ProjectSettingsId, before: state.settings, after }];
      const existing = new Map([...state.customRules.values()].map((r) => [r.name, r]));
      for (const rule of customRules) {
        const before = existing.get(rule.name) ?? null;
        changes.push(...change('customRule', before, { ...rule, id: before?.id ?? generateId() }));
      }
      return ok({ changes });
    },
  };
}

type TranslationEntry = Parameters<QualityCommandFactories['setTranslations']>[0][number];

const translationKey = (t: Pick<Translation, 'scope' | 'source'>): string =>
  `${t.scope}\u0000${t.source}`;

/** Leerer Text entfernt die Sprache, ein Eintrag ohne Sprachen wird gelöscht. */
export function setTranslations(entries: readonly TranslationEntry[]): Command {
  return {
    labelKey: 'commands.setTranslations',
    prepare({ state, generateId }) {
      // Genau (Bereich, Quelltext): `findTranslation` würde auf `all` zurückfallen.
      const existing = new Map([...state.translations.values()].map((t) => [translationKey(t), t]));
      const drafts = new Map<
        string,
        { readonly first: TranslationEntry; readonly texts: Map<string, string> }
      >();
      for (const entry of entries) {
        const key = translationKey(entry);
        let draft = drafts.get(key);
        if (draft === undefined) {
          draft = { first: entry, texts: new Map(Object.entries(existing.get(key)?.texts ?? {})) };
          drafts.set(key, draft);
        }
        if (entry.text === '') draft.texts.delete(entry.language);
        else draft.texts.set(entry.language, entry.text);
      }
      const changes: EntityChange[] = [];
      for (const [key, { first, texts }] of drafts) {
        const before = existing.get(key) ?? null;
        const after: Translation | null =
          texts.size === 0
            ? null
            : {
                id: before?.id ?? generateId(),
                scope: first.scope,
                source: first.source,
                texts: Object.fromEntries(texts),
              };
        changes.push(...change('translation', before, after));
      }
      return ok({ changes });
    },
  };
}

export function deleteTranslations(ids: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteTranslations',
    prepare({ state }) {
      const changes: EntityChange[] = [];
      for (const id of new Set(ids)) {
        const before = state.translations.get(id);
        if (before === undefined) return failResult('unknownTranslation', { id });
        changes.push(...change('translation', before, null));
      }
      return ok({ changes });
    },
  };
}

export const qualityCommands: QualityCommandFactories = {
  createCustomRule,
  updateCustomRule,
  deleteCustomRules,
  addRuleExceptions,
  deleteRuleExceptions,
  importRuleFile,
  setTranslations,
  deleteTranslations,
};
