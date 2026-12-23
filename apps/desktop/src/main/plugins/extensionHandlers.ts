/** Handler der Kanäle aus extensionIpc.ts. Die `macro:*`-Kanäle füllt T7. */
import { ecadError, err, ok } from '@ecad/core';
import type { EcadResult, Language, Logger } from '@ecad/core/contracts';
import { pathExists, pickSaveTarget } from '../exchange/saveTarget';
import type { ExtensionIpcHandlers } from '../ipc/register';
import { writeTextAtomic } from '../symbolLibraryFiles';
import type { PluginStore } from './pluginStore';
import type { SandboxManager } from './sandboxManager';
import type { ScriptStore } from './scriptStore';

export interface ExtensionHandlerDeps {
  readonly plugins: PluginStore;
  readonly scripts: ScriptStore;
  readonly sandboxes: SandboxManager;
  /** Inhalt von `ecad-plugin.d.ts`. */
  readonly pluginTypes: string;
  readonly pickTypesPath: (suggestedFileName: string) => Promise<string | null>;
  readonly language: () => Language;
  readonly logger: Logger;
}

export const PluginTypesFileName = 'ecad-plugin';

export function createExtensionHandlers(deps: ExtensionHandlerDeps): ExtensionIpcHandlers {
  const { plugins, scripts, sandboxes } = deps;
  // M11: T7
  const notYet = (): Promise<EcadResult<never>> =>
    Promise.resolve(err(ecadError('INTERNAL', undefined, 'macros not available yet')));

  return {
    'macro:list': notYet,
    'macro:get': notYet,
    'macro:save': notYet,
    'macro:delete': notYet,
    'macro:import': notYet,
    'macro:export': notYet,

    'plugin:list': () => plugins.list(),
    'plugin:install': () =>
      plugins.install((id) => {
        sandboxes.stopSource('plugin', id);
      }),
    'plugin:set-enabled': async ({ id, enabled }) => {
      const result = await plugins.setEnabled(id, enabled);
      if (result.ok && !enabled) sandboxes.stopSource('plugin', id);
      return result;
    },
    'plugin:remove': ({ id }) => {
      sandboxes.stopSource('plugin', id);
      return plugins.remove(id);
    },
    'plugin:start': async ({ source, id }) => {
      if (source === 'plugin') {
        const loaded = await plugins.load(id);
        if (!loaded.ok) return loaded;
        return sandboxes.start({
          source,
          id,
          permissions: loaded.value.permissions,
          commands: loaded.value.manifest.commands.map((command) => command.id),
          code: loaded.value.code,
          language: deps.language(),
        });
      }
      // Skripte laufen mit dem GESPEICHERTEN Inhalt.
      const script = await scripts.get(id);
      if (!script.ok) return script;
      return sandboxes.start({
        source,
        id,
        permissions: script.value.permissions,
        commands: null,
        code: script.value.code,
        language: deps.language(),
      });
    },
    'plugin:send': ({ instanceId, message }) =>
      Promise.resolve(sandboxes.send(instanceId, message)),
    'plugin:stop': ({ instanceId }) => {
      sandboxes.stop(instanceId);
      return Promise.resolve(ok(null));
    },
    'plugin:save-types': async () => {
      const path = await pickSaveTarget(
        deps.pickTypesPath,
        pathExists,
        PluginTypesFileName,
        'd.ts',
      );
      if (path === null) return err(ecadError('CANCELLED'));
      try {
        await writeTextAtomic(path, deps.pluginTypes);
      } catch (cause) {
        deps.logger.warn('plugin types export failed', { cause });
        return err(ecadError('SAVE_FAILED', { reason: 'exportWrite' }, 'write failed'));
      }
      return ok(null);
    },

    'script:list': () => scripts.list(),
    'script:get': ({ id }) => scripts.get(id),
    'script:save': ({ script }) => scripts.save(script),
    'script:delete': ({ id }) => {
      sandboxes.stopSource('script', id);
      return scripts.remove(id);
    },
  };
}
