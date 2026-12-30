/**
 * Kanäle aus extensionIpc.ts (M11). Strikt wie alle Kanäle. Bei `macro:save` sichert der Prüfer die Hülle; den
 * Inhalt prüft die Ablage im Worker.
 */
import {
  MacroLimits,
  PageDisciplineKinds,
  PluginErrorNames,
  PluginLimits,
  PluginPermissions,
  type ExtensionIpcRequest,
  type ExtensionIpcRequestValidators,
  type Macro,
  type PluginHostMessage,
} from '@ecad/core/contracts';
import { macroIdPattern } from '../macros/readMacro';
import { isPluginId } from '../plugins/manifest';
import { scriptIdPattern } from '../plugins/scriptStore';
import {
  array,
  empty,
  fail,
  guard,
  integer,
  object,
  oneOf,
  strict,
  string,
} from './exchangeValidators';

const pluginId = (value: unknown): string => {
  const id = string(value, 'id', 200);
  return isPluginId(id) ? id : fail('id: invalid');
};
const scriptId = (value: unknown): string => {
  const id = string(value, 'id', 36);
  return scriptIdPattern.test(id) ? id : fail('id: invalid');
};
const instanceId = (value: unknown): string => string(value, 'instanceId', 36);

export const macroIdValue = (value: unknown): string => {
  const id = string(value, 'id', 36);
  return macroIdPattern.test(id) ? id : fail('id: invalid');
};

const macroId = guard<{ readonly id: string }>((payload) => ({
  id: macroIdValue(strict(payload, 'request', ['id'])['id']),
}));

/**
 * Hülle eines Makros aus der Oberfläche; den Inhalt prüft die Ablage im Worker. Auch der Zwischenstand der Werkstatt
 * (`macro-draft:save`) benutzt sie.
 */
export function macroEnvelope(value: unknown): Macro {
  const macro = strict(value, 'macro', [
    'id',
    'name',
    'description',
    'category',
    'keywords',
    'discipline',
    'placeholders',
    'valueSets',
    'content',
  ]);
  macroIdValue(macro['id']);
  string(macro['name'], 'macro.name', MacroLimits.nameMaxLength);
  string(macro['description'], 'macro.description', MacroLimits.descriptionMaxLength);
  string(macro['category'], 'macro.category', MacroLimits.categoryMaxLength);
  array(macro['keywords'], 'macro.keywords', MacroLimits.maxKeywords);
  oneOf(macro['discipline'], PageDisciplineKinds, 'macro.discipline');
  array(macro['placeholders'], 'macro.placeholders', MacroLimits.maxPlaceholders);
  array(macro['valueSets'], 'macro.valueSets', MacroLimits.maxValueSets);
  const content = object(macro['content'], 'macro.content');
  array(content['objects'], 'macro.content.objects', MacroLimits.maxObjects);
  return macro as unknown as Macro;
}

const macroSave = guard<{ readonly macro: Macro }>((payload) => ({
  macro: macroEnvelope(strict(payload, 'request', ['macro'])['macro']),
}));

const byPluginId = guard<{ readonly id: string }>((payload) => ({
  id: pluginId(strict(payload, 'request', ['id'])['id']),
}));

const byScriptId = guard<{ readonly id: string }>((payload) => ({
  id: scriptId(strict(payload, 'request', ['id'])['id']),
}));

function hostMessage(value: unknown): PluginHostMessage {
  const type = oneOf(object(value, 'message')['type'], ['run', 'response'], 'message.type');
  if (type === 'run') {
    const o = strict(value, 'message', ['type', 'runId', 'commandId']);
    return {
      type,
      runId: integer(o['runId'], 'runId', 1, Number.MAX_SAFE_INTEGER),
      commandId: string(o['commandId'], 'commandId', 100),
    };
  }
  const o = strict(value, 'message', ['type', 'id', 'result']);
  const id = integer(o['id'], 'id', 1, Number.MAX_SAFE_INTEGER);
  const result = object(o['result'], 'result');
  if (result['ok'] === true) {
    strict(result, 'result', ['ok', 'value']);
    return { type, id, result: { ok: true, value: result['value'] } };
  }
  strict(result, 'result', ['ok', 'name', 'message']);
  if (result['ok'] !== false) fail('result.ok: invalid');
  return {
    type,
    id,
    result: {
      ok: false,
      name: oneOf(result['name'], PluginErrorNames, 'result.name'),
      message: string(result['message'], 'result.message', 10_000),
    },
  };
}

const send = guard<ExtensionIpcRequest<'plugin:send'>>((payload) => {
  const o = strict(payload, 'request', ['instanceId', 'message']);
  // Größe prüft die Verwaltung beim einzigen Serialisieren.
  return { instanceId: instanceId(o['instanceId']), message: hostMessage(o['message']) };
});

export const extensionRequestValidators: ExtensionIpcRequestValidators = {
  'macro:list': empty,
  'macro:get': macroId,
  'macro:save': macroSave,
  'macro:delete': macroId,
  'macro:import': empty,
  'macro:export': macroId,
  'plugin:list': empty,
  'plugin:install': empty,
  'plugin:set-enabled': guard<ExtensionIpcRequest<'plugin:set-enabled'>>((payload) => {
    const o = strict(payload, 'request', ['id', 'enabled']);
    const enabled = o['enabled'];
    if (typeof enabled !== 'boolean') return fail('enabled: expected boolean');
    return { id: pluginId(o['id']), enabled };
  }),
  'plugin:remove': byPluginId,
  'plugin:start': guard<ExtensionIpcRequest<'plugin:start'>>((payload) => {
    const o = strict(payload, 'request', ['source', 'id']);
    const source = oneOf(o['source'], ['plugin', 'script'], 'source');
    return { source, id: source === 'plugin' ? pluginId(o['id']) : scriptId(o['id']) };
  }),
  'plugin:send': send,
  'plugin:stop': guard<ExtensionIpcRequest<'plugin:stop'>>((payload) => ({
    instanceId: instanceId(strict(payload, 'request', ['instanceId'])['instanceId']),
  })),
  'plugin:save-types': empty,
  'script:list': empty,
  'script:get': byScriptId,
  'script:save': guard<ExtensionIpcRequest<'script:save'>>((payload) => {
    const script = strict(strict(payload, 'request', ['script'])['script'], 'script', [
      'id',
      'name',
      'code',
      'permissions',
    ]);
    const code = string(script['code'], 'script.code', PluginLimits.codeMaxBytes);
    if (Buffer.byteLength(code, 'utf8') > PluginLimits.codeMaxBytes) fail('script.code: too large');
    const permissions = array(
      script['permissions'],
      'script.permissions',
      PluginPermissions.length,
    ).map((p) => oneOf(p, PluginPermissions, 'script.permissions'));
    return {
      script: {
        id: scriptId(script['id']),
        name: string(script['name'], 'script.name', PluginLimits.textMaxLength),
        code,
        permissions: [...new Set(permissions)],
      },
    };
  }),
  'script:delete': byScriptId,
};
