import type { Command } from '../contracts/commands';
import type { ProjectSettings } from '../contracts/document';
import { ProjectSettingsId } from '../contracts/document';
import { ok } from '../result';
import { failResult, roundDeep } from './helpers';

export function setProjectProperty(key: string, value: string): Command {
  return {
    labelKey: 'commands.setProjectProperty',
    prepare({ state }) {
      const before = state.properties.get(key) ?? null;
      if (before?.value === value) return ok({ changes: [] });
      return ok({ changes: [{ kind: 'property', id: key, before, after: { key, value } }] });
    },
  };
}

export function removeProjectProperty(key: string): Command {
  return {
    labelKey: 'commands.removeProjectProperty',
    prepare({ state }) {
      const before = state.properties.get(key);
      if (before === undefined) return failResult('unknownProperty', { key });
      return ok({ changes: [{ kind: 'property', id: key, before, after: null }] });
    },
  };
}

export function updateSettings(patch: Partial<ProjectSettings>): Command {
  return {
    labelKey: 'commands.updateSettings',
    prepare({ state }) {
      const after: ProjectSettings = { ...state.settings, ...roundDeep(patch) };
      return ok({
        changes: [{ kind: 'settings', id: ProjectSettingsId, before: state.settings, after }],
      });
    },
  };
}
