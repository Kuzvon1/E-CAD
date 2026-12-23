/**
 * `params` aller Methoden der Sandbox prüfen. Main reicht sie ungeprüft durch; diese Prüfung ist die einzige.
 */
import { PluginLimits, type PluginMethod } from '../contracts/plugin';
import type {
  PluginFormField,
  PluginOperation,
  PluginRecordKind,
  PluginTable,
} from '../contracts/pluginApi';
import type { EcadResult } from '../contracts/errors';
import { PluginInputLimits as Limits } from './limits';
import { readOperations } from './operations';
import { integer, parsePluginInput, reject, type InputReader } from './read';

export interface PluginParams {
  'project.get': null;
  'document.selection': null;
  'macros.list': null;
  'document.query': {
    readonly kind: PluginRecordKind;
    readonly offset: number;
    readonly limit: number;
  };
  'document.edit': {
    readonly label: string;
    readonly operations: readonly PluginOperation[];
    readonly expectedRevision: number | null;
  };
  'ui.showMessage': { readonly text: string };
  'ui.showTable': { readonly table: PluginTable };
  'ui.askForm': { readonly title: string; readonly fields: readonly PluginFormField[] };
}

const RecordKinds: Readonly<Record<PluginRecordKind, true>> = {
  page: true,
  device: true,
  wire: true,
  text: true,
  connection: true,
};
const FieldTypes: readonly string[] = ['text', 'number', 'checkbox', 'choice'];
// Keine Steuerzeichen: Die Beschriftung steht im Menü.
// eslint-disable-next-line no-control-regex
const controlCharacters = /[\u0000-\u001f\u007f]/;

const none = (raw: unknown): null => (raw === null || raw === undefined ? null : reject('params'));

function readTable(r: InputReader, raw: unknown): PluginTable {
  const o = r.object(raw, 'table', ['title', 'columns', 'rows']);
  const columns = r
    .array(o['columns'], 'table.columns', PluginLimits.maxTableColumns)
    .map((c, i) => r.text(c, `table.columns[${String(i)}]`, PluginLimits.textMaxLength));
  if (columns.length === 0) reject('table.columns');
  const rows = r.array(o['rows'], 'table.rows', PluginLimits.maxTableRows).map((raw, i) => {
    const field = `table.rows[${String(i)}]`;
    const row = r.object(raw, field, ['cells'], ['targetId']);
    const cells = r
      .array(row['cells'], `${field}.cells`, columns.length)
      .map((c) => r.text(c, `${field}.cells`, Limits.textMaxLength));
    if (cells.length !== columns.length) reject(`${field}.cells`);
    return row['targetId'] === undefined
      ? { cells }
      : {
          cells,
          targetId: r.text(row['targetId'], `${field}.targetId`, Limits.idMaxLength, 1),
        };
  });
  return { title: r.text(o['title'], 'table.title', PluginLimits.textMaxLength), columns, rows };
}

function readFields(r: InputReader, raw: unknown): PluginFormField[] {
  const keys = new Set<string>();
  const list = r.array(raw, 'fields', PluginLimits.maxFormFields);
  if (list.length === 0) reject('fields');
  return list.map((raw, i) => {
    const field = `fields[${String(i)}]`;
    const o = r.object(raw, field, ['key', 'label', 'type'], ['defaultValue', 'choices']);
    const key = r.text(o['key'], `${field}.key`, 40, 1);
    if (!Limits.formKeyPattern.test(key) || keys.has(key)) reject(`${field}.key`);
    keys.add(key);
    const type = o['type'] as PluginFormField['type'];
    if (!FieldTypes.includes(type)) reject(`${field}.type`);
    const label = r.text(o['label'], `${field}.label`, PluginLimits.textMaxLength);

    let choices: string[] | undefined;
    if (type === 'choice') {
      choices = r
        .array(o['choices'], `${field}.choices`, Limits.maxChoices)
        .map((c) => r.text(c, `${field}.choices`, PluginLimits.textMaxLength));
      if (choices.length === 0) reject(`${field}.choices`);
    } else if (o['choices'] !== undefined) reject(`${field}.choices`);

    if (o['defaultValue'] === undefined) {
      return { key, label, type, ...(choices === undefined ? {} : { choices }) };
    }
    const defaultValue = r.text(o['defaultValue'], `${field}.defaultValue`, Limits.textMaxLength);
    const valid =
      type === 'text' ||
      (type === 'number' && (defaultValue === '' || Number.isFinite(Number(defaultValue)))) ||
      (type === 'checkbox' && (defaultValue === 'true' || defaultValue === 'false')) ||
      (choices?.includes(defaultValue) ?? false);
    if (!valid) reject(`${field}.defaultValue`);
    return { key, label, type, defaultValue, ...(choices === undefined ? {} : { choices }) };
  });
}

const readers: {
  readonly [M in PluginMethod]: (r: InputReader, raw: unknown) => PluginParams[M];
} = {
  'project.get': (_, raw) => none(raw),
  'document.selection': (_, raw) => none(raw),
  'macros.list': (_, raw) => none(raw),
  'document.query': (r, raw) => {
    const o = r.object(raw, 'params', ['kind'], ['offset', 'limit']);
    const kind = r.text(o['kind'], 'kind', 40) as PluginRecordKind;
    if (!Object.hasOwn(RecordKinds, kind)) reject('kind');
    const limit =
      o['limit'] === undefined
        ? PluginLimits.maxQueryRecords
        : integer(o['limit'], 'limit', 0, Number.MAX_SAFE_INTEGER);
    if (limit > PluginLimits.maxQueryRecords) reject('limit', 'pluginLimit');
    return {
      kind,
      offset:
        o['offset'] === undefined ? 0 : integer(o['offset'], 'offset', 0, Number.MAX_SAFE_INTEGER),
      limit,
    };
  },
  'document.edit': (r, raw) => {
    const o = r.object(raw, 'params', ['label', 'operations'], ['expectedRevision']);
    const label = r.text(o['label'], 'label', Limits.labelMaxLength, 1);
    if (controlCharacters.test(label)) reject('label');
    return {
      label,
      operations: readOperations(r, o['operations']),
      expectedRevision:
        o['expectedRevision'] === undefined
          ? null
          : integer(o['expectedRevision'], 'expectedRevision', 0, Number.MAX_SAFE_INTEGER),
    };
  },
  'ui.showMessage': (r, raw) => {
    const o = r.object(raw, 'params', ['text']);
    return { text: r.text(o['text'], 'text', Limits.textMaxLength) };
  },
  'ui.showTable': (r, raw) => {
    const o = r.object(raw, 'params', ['table']);
    return { table: readTable(r, o['table']) };
  },
  'ui.askForm': (r, raw) => {
    const o = r.object(raw, 'params', ['title', 'fields']);
    return {
      title: r.text(o['title'], 'title', PluginLimits.textMaxLength),
      fields: readFields(r, o['fields']),
    };
  },
};

export function validatePluginParams<M extends PluginMethod>(
  method: M,
  raw: unknown,
): EcadResult<PluginParams[M]> {
  return parsePluginInput((r) => readers[method](r, raw));
}
