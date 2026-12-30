/** Handler der Kanäle `macro:*` (extensionIpc.ts). */
import { ok } from '@ecad/core';
import type { ExtensionIpcHandlers } from '../ipc/register';
import type { MacroExchange } from './macroExchange';
import type { MacroStore } from './macroStore';

export type MacroHandlers = Pick<
  ExtensionIpcHandlers,
  'macro:list' | 'macro:get' | 'macro:save' | 'macro:delete' | 'macro:import' | 'macro:export'
>;

export function createMacroHandlers(store: MacroStore, exchange: MacroExchange): MacroHandlers {
  return {
    'macro:list': () => store.list(),
    'macro:get': ({ id }) => store.get(id),
    'macro:save': async ({ macro }) => {
      // Die ersetzte Fassung bleibt im Papierkorb erreichbar (ADR 0098).
      const saved = await store.save(macro, { trashPrevious: true });
      return saved.ok ? ok(null) : saved;
    },
    'macro:delete': ({ id }) => store.remove(id),
    'macro:import': () => exchange.importFiles(),
    'macro:export': ({ id }) => exchange.exportFile(id),
  };
}
