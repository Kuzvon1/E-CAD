import { describe, expect, it } from 'vitest';
import {
  createPluginEditCommand,
  pluginErrorName,
  PluginLimits,
  PluginMethodPermissions,
  validatePluginOperations,
  validatePluginParams,
  type EcadResult,
  type PluginMethod,
} from '../../src/index';
import { createRng, type Rng } from '../../src/test-support/index';
import { must } from '../helpers';
import { scene } from './helpers';

const failure = (result: EcadResult<unknown>): string => {
  if (result.ok) return 'ok';
  return `${String(result.error.params?.['reason'])} ${String(result.error.params?.['field'])}`;
};
const op = (value: object) => failure(validatePluginOperations([value]));
const text = (pageId: string) => ({
  type: 'createText',
  pageId,
  position: { x: 0, y: 0 },
  content: 'x',
});
const page = (ref: string | undefined, afterPageId = 'a') => ({
  type: 'createPage',
  ...(ref === undefined ? {} : { ref }),
  afterPageId,
  title: '',
});

describe('validatePluginOperations', () => {
  it('nimmt jede Operation an, auch insertMacro', () => {
    const raw = [
      { type: 'updateDevice', id: 'd', properties: { remark: '' } },
      { type: 'updateWire', id: 'w', crossSection: null },
      { type: 'updateText', id: 't', content: 'x' },
      { type: 'updatePage', id: 'p', title: '' },
      page('n'),
      text('$n'),
      { type: 'insertMacro', macroId: 'm', pageId: '$n', position: { x: 1, y: 1 }, values: {} },
      { type: 'deleteObjects', ids: ['a'] },
    ];
    expect(must(validatePluginOperations(raw))).toEqual(raw);
  });

  it('$ref unbekannt, doppelt, vorwärts oder auf sich selbst', () => {
    expect(op(text('$x'))).toBe('pluginArgument operations[0].pageId');
    expect(failure(validatePluginOperations([page('a'), page('a')]))).toBe(
      'pluginArgument operations[1].ref',
    );
    expect(failure(validatePluginOperations([text('$a'), page('a')]))).toContain('pageId');
    expect(op(page('a', '$a'))).toContain('afterPageId');
    expect(op(page('__proto__'))).toContain('ref');
  });

  it('lehnt unbekannte Felder, falsche Typen und Werte ab', () => {
    const cases: object[] = [
      { type: 'createDevice' },
      { type: 'updateDevice', id: 'd', extra: 1 },
      { type: 'updateDevice', id: 'd', productCode: 'k1' },
      { type: 'updateDevice', id: 'd', properties: { '1x': '' } },
      JSON.parse('{"type":"updateDevice","id":"d","__proto__":{}}') as object,
      JSON.parse('{"type":"updateDevice","id":"d","properties":{"__proto__":"a"}}') as object,
      { type: 'updateWire', id: 'w', crossSection: 0 },
      { type: 'updateWire', id: 'w', crossSection: 1_001 },
      { type: 'updateWire', id: 'w', color: 'rot' },
      { type: 'updateWire', id: 'w', number: 'a\nb' },
      { type: 'updateText', id: 't', content: '' },
      { type: 'updateText', id: 't' },
      { ...text('p'), height: 1 },
      { ...text('p'), position: { x: Number.NaN, y: 0 } },
      { ...text('p'), position: { x: 0, y: 1e9 } },
      { ...page(undefined), kind: 'other' },
      { type: 'deleteObjects', ids: [1] },
      { type: 'deleteObjects', ids: new Array(2) as unknown[] },
      new (class Operation {
        readonly type = 'updatePage';
      })(),
    ];
    for (const value of cases) expect(op(value)).toMatch(/^pluginArgument operations\[0\]/);
  });

  it('Obergrenzen: Operationen, zu löschende IDs, Textlängen, Gesamtgröße', () => {
    const max = PluginLimits.maxOperationsPerEdit;
    const many = Array.from({ length: max + 1 }, () => ({
      type: 'updatePage',
      id: 'p',
      title: '',
    }));
    expect(failure(validatePluginOperations(many))).toBe('pluginLimit operations');
    expect(validatePluginOperations(many.slice(1)).ok).toBe(true);
    const ids = Array.from({ length: max / 2 + 1 }, () => 'a');
    expect(
      failure(
        validatePluginOperations([
          { type: 'deleteObjects', ids },
          { type: 'deleteObjects', ids },
        ]),
      ),
    ).toContain('pluginLimit');
    expect(op({ type: 'updateText', id: 't', content: 'x'.repeat(2_001) })).toContain(
      'pluginLimit',
    );
    const big = Array.from({ length: 2_200 }, () => ({
      type: 'updateText',
      id: 't',
      content: 'x'.repeat(2_000),
    }));
    expect(failure(validatePluginOperations(big))).toContain('pluginLimit');
  });
});

describe('validatePluginParams', () => {
  const params = (method: PluginMethod, raw: unknown) => failure(validatePluginParams(method, raw));
  const table = (rows: unknown[], columns: unknown[] = ['A']) => ({
    table: { title: 't', columns, rows },
  });
  const form = (field: object) => ({ title: 't', fields: [field] });
  const field = { key: 'a', label: 'A', type: 'text' };

  it('gültige Aufrufe mit Vorgaben', () => {
    for (const method of ['project.get', 'document.selection', 'macros.list'] as const) {
      expect(must(validatePluginParams(method, null))).toBeNull();
      expect(params(method, {})).toMatch(/^pluginArgument/);
    }
    expect(must(validatePluginParams('document.query', { kind: 'wire' }))).toEqual({
      kind: 'wire',
      offset: 0,
      limit: PluginLimits.maxQueryRecords,
    });
    expect(must(validatePluginParams('document.edit', { label: 'x', operations: [] }))).toEqual({
      label: 'x',
      operations: [],
      expectedRevision: null,
    });
    expect(must(validatePluginParams('ui.showMessage', { text: 'a' }))).toEqual({ text: 'a' });
    const rows = table([{ cells: ['1'], targetId: 'x' }, { cells: [''] }]);
    expect(must(validatePluginParams('ui.showTable', rows))).toEqual(rows);
    const choice = form({ ...field, type: 'choice', choices: ['a'], defaultValue: 'a' });
    expect(must(validatePluginParams('ui.askForm', choice))).toEqual(choice);
  });

  it('lehnt falsche Werte ab', () => {
    const cases: [PluginMethod, unknown][] = [
      ['document.query', { kind: 'net' }],
      ['document.query', { kind: 'constructor' }],
      ['document.query', { kind: 'wire', offset: -1 }],
      ['document.query', { kind: 'wire', limit: 1.5 }],
      ['document.edit', { label: '', operations: [] }],
      ['document.edit', { label: 'a\nb', operations: [] }],
      ['document.edit', { label: 'x', operations: {} }],
      ['document.edit', { label: 'x', operations: [], expectedRevision: null }],
      ['ui.showMessage', { text: 1 }],
      ['ui.showTable', table([{ cells: [] }])],
      ['ui.showTable', table([], [])],
      ['ui.askForm', { title: 't', fields: [] }],
      ['ui.askForm', { title: 't', fields: [field, field] }],
      ['ui.askForm', form({ ...field, type: 'password' })],
      ['ui.askForm', form({ ...field, choices: ['a'] })],
      ['ui.askForm', form({ ...field, type: 'choice' })],
      ['ui.askForm', form({ ...field, type: 'number', defaultValue: 'x' })],
      ['ui.askForm', form({ ...field, type: 'checkbox', defaultValue: 'ja' })],
    ];
    for (const [method, raw] of cases) expect(params(method, raw)).toMatch(/^pluginArgument/);
  });

  it('Obergrenzen für Datensätze, Zeilen, Spalten, Felder und Texte', () => {
    const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value);
    const cases: [PluginMethod, unknown][] = [
      ['document.query', { kind: 'wire', limit: PluginLimits.maxQueryRecords + 1 }],
      ['ui.showTable', table(times(PluginLimits.maxTableRows + 1, { cells: [''] }))],
      ['ui.showTable', table([], times(PluginLimits.maxTableColumns + 1, 'a'))],
      ['ui.showTable', table([{ cells: ['x'.repeat(2_001)] }])],
      ['ui.askForm', { title: 't', fields: times(PluginLimits.maxFormFields + 1, field) }],
      ['ui.showMessage', { text: 'x'.repeat(2_001) }],
      ['document.edit', { label: 'x'.repeat(101), operations: [] }],
    ];
    for (const [method, raw] of cases) expect(params(method, raw)).toMatch(/^pluginLimit/);
  });

  it('Fehlernamen der Plugin-API', () => {
    const name = (result: EcadResult<unknown>) =>
      result.ok ? 'ok' : pluginErrorName(result.error);
    expect(name(validatePluginParams('ui.showMessage', 1))).toBe('InvalidArgument');
    expect(name(validatePluginParams('ui.showMessage', { text: 'x'.repeat(2_001) }))).toBe(
      'LimitExceeded',
    );
    const reason = (value: string) =>
      pluginErrorName({
        code: 'INVALID_DOCUMENT_CHANGE',
        messageKey: '',
        params: { reason: value },
      });
    expect(reason('revisionReleased')).toBe('Locked');
    expect(reason('unknownObject')).toBe('InvalidArgument');
    expect(reason('duplicateDesignation')).toBe('Rejected');
  });
});

/** Zufallswerte, die oft fast richtig sind: echte Feld- und Methodennamen mit falschem Inhalt. */
function junk(rng: Rng, ids: readonly string[], depth = 0): unknown {
  const words = [
    ...ids,
    '$a',
    'a',
    '',
    '__proto__',
    'constructor',
    'K9',
    'BK',
    'text',
    'choice',
    'wire',
    'schematic',
  ];
  const keys = [
    'type',
    'id',
    'ids',
    'ref',
    'pageId',
    'afterPageId',
    'position',
    'x',
    'y',
    'content',
    'title',
    'kind',
    'productCode',
    'description',
    'properties',
    'number',
    'crossSection',
    'color',
    'height',
    'label',
    'operations',
    'table',
    'columns',
    'rows',
    'cells',
    'fields',
    'key',
    'text',
    'offset',
    'limit',
    '__proto__',
  ];
  const types = [
    'updateDevice',
    'updateWire',
    'updateText',
    'updatePage',
    'createPage',
    'createText',
    'insertMacro',
    'deleteObjects',
    'x',
  ];
  switch (rng.int(0, depth > 3 ? 4 : 7)) {
    case 0:
      return rng.bool(0.1)
        ? undefined
        : rng.pick([null, true, Number.NaN, Infinity, -1, 0, 0.5, 1e300]);
    case 1:
    case 2:
      return rng.pick(words);
    case 3:
      return 'x'.repeat(rng.int(1, 3_000));
    case 4:
      return rng.int(-5, 5_000);
    case 5:
      return Array.from({ length: rng.int(0, 4) }, () => junk(rng, ids, depth + 1));
    default: {
      const o: Record<string, unknown> = {};
      if (rng.bool(0.7)) o['type'] = rng.pick(types);
      for (let i = rng.int(0, 5); i > 0; i--) o[rng.pick(keys)] = junk(rng, ids, depth + 1);
      return o;
    }
  }
}

describe('Zufällige und missgebildete Eingaben', () => {
  it('1 000 Eingaben: Fehlerwert oder Ergebnis, nie eine Ausnahme; Zustand bleibt gültig', () => {
    const s = scene();
    const ids = [s.page, s.coil, s.device, s.wire, s.text];
    const rng = createRng(9);
    const methods = Object.keys(PluginMethodPermissions) as PluginMethod[];
    const base = (): object =>
      rng.pick<object>([
        { type: 'updateDevice', id: rng.pick(ids), productCode: 'K9' },
        { type: 'updateWire', id: rng.pick(ids), number: '1' },
        { type: 'createPage', ref: 'a', afterPageId: rng.pick(ids), title: '' },
        { type: 'createText', pageId: rng.pick(ids), position: { x: 0, y: 0 }, content: 'x' },
        { type: 'deleteObjects', ids: [rng.pick(ids)] },
      ]);
    let executed = 0;
    for (let i = 0; i < 1_000; i++) {
      for (const method of methods) validatePluginParams(method, junk(rng, ids));
      const raw = rng.bool(0.3)
        ? junk(rng, ids)
        : Array.from({ length: rng.int(1, 2) }, () => (rng.bool(0.9) ? base() : junk(rng, ids)));
      const checked = validatePluginOperations(raw);
      if (!checked.ok) continue;
      const { command } = createPluginEditCommand({
        label: 'x',
        operations: checked.value,
        macros: new Map(),
        builtinLibraries: [],
      });
      if (s.editor.execute(command).ok) {
        executed++;
        must(s.editor.undo());
      }
    }
    expect(executed).toBeGreaterThan(20);
  });

  it('auch feindliche Objekte mit werfenden Zugriffen ergeben einen Fehlerwert', () => {
    const hostile = {
      get type(): string {
        throw new Error('boom');
      },
    };
    expect(validatePluginOperations([hostile]).ok).toBe(false);
  });
});
