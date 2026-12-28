import { ok } from '@ecad/core';
import type {
  DocumentState,
  EcadExtensionApi,
  ExtensionIpcEventMap,
  Macro,
  EcadResult,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createPluginRunner } from './runner';

/** M11 T10: Nach Abbruch oder Projektwechsel ändert eine noch laufende Anfrage nichts mehr. */

function setup() {
  let deliver: (event: ExtensionIpcEventMap['plugin:message']) => void = () => undefined;
  let end: (event: ExtensionIpcEventMap['plugin:ended']) => void = () => undefined;
  const sendToPlugin = vi.fn(() => Promise.resolve(ok(null)));
  const api = {
    startPlugin: () =>
      Promise.resolve(ok({ instanceId: 'i1', permissions: ['document:read', 'document:write'] })),
    sendToPlugin,
    stopPlugin: () => Promise.resolve(ok(null)),
    onPluginMessage: (listener: typeof deliver) => {
      deliver = listener;
      return () => undefined;
    },
    onPluginEnded: (listener: typeof end) => {
      end = listener;
      return () => undefined;
    },
  } as unknown as EcadExtensionApi;
  const execute = vi.fn();
  let generation = 1;
  let loaded: (result: EcadResult<Macro>) => void = () => undefined;
  const runner = createPluginRunner(api, {
    getState: () => ({}) as DocumentState,
    getGeneration: () => generation,
    execute,
    getProject: () => ({ name: 'P', description: '' }),
    isBusy: () => false,
    getSelection: () => [],
    listMacros: () => Promise.resolve(ok([])),
    getMacro: () =>
      new Promise((resolve) => {
        loaded = resolve;
      }),
    describe: () => '',
  });
  runner.connect();
  const edit = async (): Promise<void> => {
    await runner.start({ source: 'script', id: 's', name: 'S' });
    deliver({
      instanceId: 'i1',
      message: {
        type: 'request',
        id: 1,
        method: 'document.edit',
        params: {
          label: 'x',
          operations: [
            { type: 'insertMacro', macroId: 'm', pageId: 'p', position: { x: 0, y: 0 } },
          ],
        },
      },
    });
  };
  const finish = async (): Promise<void> => {
    loaded(ok({} as Macro));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    runner,
    edit,
    finish,
    execute,
    sendToPlugin,
    end: () => {
      end({ instanceId: 'i1', reason: 'stopped' });
    },
    replaceProject: () => {
      generation += 1;
    },
  };
}

describe('PluginRunner', () => {
  it('ändert nach „Abbrechen“ nichts mehr', async () => {
    const { edit, finish, execute, sendToPlugin, end, runner } = setup();
    await edit();
    end();
    await finish();
    expect(execute).not.toHaveBeenCalled();
    expect(sendToPlugin).toHaveBeenCalledTimes(1); // nur der Start
    expect(runner.getState().output.map((o) => o.kind)).toEqual(['ended']);
  });

  it('trifft nie ein anderes Projekt', async () => {
    const { edit, finish, execute, replaceProject } = setup();
    await edit();
    replaceProject();
    await finish();
    expect(execute).not.toHaveBeenCalled();
  });
});
