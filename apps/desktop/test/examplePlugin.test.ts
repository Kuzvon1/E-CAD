/** Das Beispiel-Plugin: Manifest gültig, `main.js` entspricht `main.ts`, Typdatei aktuell, Aufrufe gültig. */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { validatePluginParams } from '@ecad/core';
import type { PluginMethod } from '@ecad/core/contracts';
import { format } from 'prettier';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import config from '../../../.prettierrc.json';
import { validatePluginManifest } from '../src/main/plugins/manifest';
import { ScriptExamples } from '../src/renderer/plugins/examples';

const root = join(import.meta.dirname, '../../..');
const dir = join(root, 'examples/plugins/funktionstexte');
const read = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const options = config as Parameters<typeof format>[1];

interface Call {
  readonly method: PluginMethod;
  readonly params: unknown;
}

/** Ein `ecad`, das jeden Aufruf mitschreibt und wie die App antwortet. */
function fakeEcad(records: Record<string, readonly unknown[]>, form: Record<string, string>) {
  const calls: Call[] = [];
  const commands = new Map<string, () => Promise<void>>();
  const call = <T>(method: PluginMethod, params: unknown, value: T): Promise<T> => {
    calls.push({ method, params });
    return Promise.resolve(value);
  };
  const ecad = {
    language: 'de',
    commands: { register: (id: string, run: () => Promise<void>) => commands.set(id, run) },
    document: {
      query: (kind: string) =>
        call('document.query', { kind }, { revision: 7, records: records[kind] ?? [], total: 0 }),
      edit: (label: string, operations: unknown, extra?: object) =>
        call('document.edit', { label, operations, ...extra }, { revision: 8, created: {} }),
    },
    macros: {
      list: () =>
        call('macros.list', null, [
          { id: 'm1', name: 'Abgang', category: '', valueSets: ['2,2 kW', '4 kW'] },
        ]),
    },
    ui: {
      showMessage: (text: string) => call('ui.showMessage', { text }, undefined),
      showTable: (table: unknown) => call('ui.showTable', { table }, undefined),
      askForm: (title: string, fields: readonly { key: string; defaultValue?: string }[]) =>
        call(
          'ui.askForm',
          { title, fields },
          {
            ...Object.fromEntries(fields.map((f) => [f.key, f.defaultValue ?? ''])),
            ...form,
          },
        ),
    },
    log: () => undefined,
  };
  return { ecad, calls, commands };
}

/** Alle Aufrufe müssen die Prüfung bestehen, die auch die App macht. */
function expectValid(calls: readonly Call[]): void {
  for (const { method, params } of calls) {
    const checked = validatePluginParams(method, params);
    expect(checked.ok ? method : checked.error.params).toBe(method);
  }
}

const device = {
  id: 'd1',
  designation: '-M1',
  productCode: 'M1',
  description: '',
  functionKind: 'motor',
  pageIds: ['p1'],
};
const page = { id: 'p1', designation: '/1', title: 'Antriebe', kind: 'schematic' };

type AsyncScript = new (...args: string[]) => (ecad: unknown) => Promise<void>;
const AsyncFunction = (
  Object.getPrototypeOf(async () => {
    await Promise.resolve();
  }) as { readonly constructor: AsyncScript }
).constructor;

describe('Beispiel-Plugin funktionstexte', () => {
  it('hat ein gültiges Manifest', () => {
    const checked = validatePluginManifest(JSON.parse(read(join(dir, 'plugin.json'))));
    expect(checked.ok).toBe(true);
  });

  it('main.js ist das übersetzte main.ts', async () => {
    const { outputText } = ts.transpileModule(read(join(dir, 'main.ts')), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    });
    expect(read(join(dir, 'main.js'))).toBe(
      await format(outputText, { ...options, parser: 'babel' }),
    );
  });

  it('legt die aktuelle Typdatei bei', async () => {
    const generated = read(join(root, 'apps/desktop/src/main/plugins/ecad-plugin.d.ts.txt'));
    expect(read(join(dir, 'ecad-plugin.d.ts'))).toBe(
      await format(generated, { ...options, parser: 'typescript' }),
    );
  });

  it('listet und trägt mit gültigen Aufrufen ein', async () => {
    const fake = fakeEcad({ device: [device], page: [page] }, { pattern: 'Pumpe {bmk} {seite}' });
    await new AsyncFunction('ecad', read(join(dir, 'main.js')))(fake.ecad);
    await fake.commands.get('list')?.();
    await fake.commands.get('fill')?.();
    expectValid(fake.calls);
    expect(fake.calls.find((c) => c.method === 'document.edit')?.params).toMatchObject({
      expectedRevision: 7,
      operations: [{ type: 'updateDevice', id: 'd1', description: 'Pumpe -M1 Antriebe' }],
    });
  });
});

describe('Beispielskripte', () => {
  it.each(ScriptExamples.map((e) => [e.key, e] as const))(
    '%s ruft nur gültige Methoden mit den angegebenen Rechten auf',
    async (_key, example) => {
      const fake = fakeEcad({ device: [device], page: [page] }, {});
      await new AsyncFunction('ecad', example.code)(fake.ecad);
      expectValid(fake.calls);
      const writes = fake.calls.some((c) => c.method === 'document.edit');
      expect(writes).toBe(example.needs.includes('document:write'));
    },
  );
});

describe('Anleitung (Review M11 N11)', () => {
  it('der Übersetzungsbefehl läuft ohne Fehler, auch im Projektordner', () => {
    const guide = read(join(dir, 'ANLEITUNG.md'));
    const command = /```\ntsc ([^\n]*)\n```/.exec(guide)?.[1];
    expect(command).toBeDefined();
    // Kopie INNERHALB des Projekts: Dort liegt weiter oben eine tsconfig.json.
    const copy = mkdtempSync(join(root, 'examples/.anleitung-'));
    try {
      cpSync(dir, copy, { recursive: true });
      const tsc = join(root, 'node_modules/typescript/bin/tsc');
      const result = spawnSync(process.execPath, [tsc, ...(command ?? '').split(' ')], {
        cwd: copy,
        encoding: 'utf8',
      });
      expect(result.stdout + result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(read(join(copy, 'main.js'))).toContain("ecad.commands.register('fill'");
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('Beispielskript „Motorabgänge“ (Review M11 N12)', () => {
  it('kürzt lange Auswahllisten und rundet die Anzahl', async () => {
    const example = ScriptExamples.find((e) => e.key === 'motorFeeders');
    const pages = Array.from({ length: 250 }, (_, i) => ({
      ...page,
      id: `p${String(i)}`,
      designation: `/${String(i + 1)}`,
    }));
    const fake = fakeEcad({ page: pages }, { liste: '', anzahl: '2.5' });
    fake.ecad.macros.list = () =>
      Promise.resolve(
        Array.from({ length: 250 }, (_, i) => ({
          id: `m${String(i)}`,
          name: `Makro ${String(i)}`,
          category: '',
          valueSets: [],
        })),
      );
    await new AsyncFunction('ecad', example?.code ?? '')(fake.ecad);
    expectValid(fake.calls);
    const edit = fake.calls.find((c) => c.method === 'document.edit')?.params as {
      operations: { type: string }[];
    };
    expect(edit.operations.filter((o) => o.type === 'insertMacro')).toHaveLength(3);
  });
});
