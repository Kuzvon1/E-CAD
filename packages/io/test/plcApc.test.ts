import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  DocumentSnapshot,
  DocumentState,
  PlcApcModel,
  PlcApcModule,
  PlcChannel,
  PlcImportProblem,
} from '@ecad/core';
import {
  PlcApcProblemCodes,
  buildPlcApc,
  computeConnectivity,
  computePlcAssignments,
  createDocumentEditor,
  createDocumentState,
  createPlcImportCommand,
  planPlcImport,
  resolvePlcApc,
} from '@ecad/core';
import { buildGoldenPlc, createSequentialIdGenerator } from '@ecad/core/test-support';
import { readPlcAml, readPlcAmlAny, writePlcAml, writePlcApc } from '../src/index';
import { checkCaex } from './caexCheck';
import { foerderband } from './plcFixture';

/** M9 T9a: AR APC lesen und schreiben (ADR 0057). Alle fremden Dateien hier sind selbst geschrieben. */

declare const performance: { now(): number };
declare const console: { log(message: string): void };

const options = {
  fileName: 'foerderband.aml',
  appVersion: '0.9.0',
  writtenAt: '2026-12-22T12:00:00+01:00',
};

const fixture = JSON.parse(
  readFileSync(
    new URL('../../core/test/fixtures/m9/apc/foerderband.plc-apc.expected.json', import.meta.url),
    'utf-8',
  ),
) as PlcApcModel;

function write(model: PlcApcModel): Uint8Array {
  const result = writePlcApc(model, options);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const bytesOf = (xml: string): Uint8Array => new TextEncoder().encode(xml);

function readApc(bytes: Uint8Array): { model: PlcApcModel; warnings: readonly PlcImportProblem[] } {
  const result = readPlcAmlAny(bytes);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  if (result.value.profile !== 'arApc') throw new Error(result.value.profile);
  return result.value.result;
}

function problemsOf(xml: string): string[] {
  const result = readPlcAmlAny(bytesOf(xml));
  if (result.ok) throw new Error('unexpectedly readable');
  return result.problems.map((p) => p.code);
}

const warningsOf = (xml: string): [string, unknown][] =>
  readApc(bytesOf(xml)).warnings.map((w) => [w.code, w.params['count'] ?? w.params['element']]);

// ---------------------------------------------------------------------------
// Zufallsmodelle
// ---------------------------------------------------------------------------

function random(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  return { int, pick, maybe: <T extends object>(value: T): T | object => (int(2) ? value : {}) };
}

const Pieces = [
  'a',
  'Ä',
  '€',
  '.',
  ':',
  '/',
  '@',
  '[',
  ']',
  '"',
  "'",
  '&',
  '<',
  '>',
  ' ',
  '😀',
  '\n',
];

function randomModel(seed: number): PlcApcModel {
  const { int, pick, maybe } = random(seed);
  const text = (): string => Array.from({ length: int(6) }, () => pick(Pieces)).join('');
  const name = (suffix: number): string => `${text()}n${String(suffix)}`;
  let modules = 0;
  let ioCounter = 0;
  const keys: string[][] = [];
  const devices = Array.from({ length: 1 + int(4) }, (_, d) => {
    const own: string[] = [];
    keys.push(own);
    let rack = 0;
    const list = Array.from({ length: int(4) + (d === 0 ? 1 : 0) }, (_, m): PlcApcModule => {
      rack += int(2);
      const key = name(modules++);
      own.push(key);
      const counts = new Map<string, number>();
      return {
        key,
        name: key,
        rack,
        slot: int(5) === 0 ? null : int(300),
        // Die erste Baugruppe je Gerät ist Zentralbaugruppe, damit jedes Symbol eine Tabelle findet.
        itemType: m === 0 ? 'cpu' : pick(['cpu', 'headModule', 'other'] as const),
        typeIdentifier: pick([null, '*', `OrderNumber:${text()}`]),
        ...maybe({ typeName: text() }),
        ...maybe({ manufacturer: text() }),
        ...maybe({ comment: text() }),
        ...maybe({ plantDesignation: text() }),
        ...maybe({ locationDesignation: text() }),
        ...maybe({ productDesignation: text() }),
        addresses: Array.from({ length: int(3) }, () => ({
          ioType: pick(['input', 'output'] as const),
          startAddress: int(70_000),
          bitOffset: int(8),
          length: int(3) === 0 ? null : int(64),
        })),
        channels: Array.from({ length: int(5) }, (_, c) => {
          const type = pick(['digital', 'analog'] as const);
          const ioType = pick(['input', 'output'] as const);
          const number = counts.get(type + ioType) ?? 0;
          counts.set(type + ioType, number + 1);
          return {
            name: name(c),
            type,
            ioType,
            number,
            length: int(4) === 0 ? null : pick([1, 8, 16]),
            tag:
              int(2) === 0
                ? null
                : {
                    name: name(ioCounter++),
                    dataType: pick(['BOOL', 'WORD']),
                    ioType: pick([null, 'input', 'output'] as const),
                    logicalAddress: pick(['', '0.3', 'W64']),
                    ...maybe({ comment: text() }),
                  },
          };
        }),
      };
    });
    return {
      name: name(d),
      ...maybe({ comment: text() }),
      controller: null as string | null,
      modules: list,
    };
  });
  const subnets = Array.from({ length: int(3) }, (_, s) => ({
    name: name(s),
    type: pick(['Ethernet', 'Profibus', '']),
    nodes: keys
      .flat()
      .filter(() => int(3) === 0)
      .map((moduleKey) => ({
        moduleKey,
        address: text(),
        ...maybe({ deviceName: text() }),
      })),
  }));
  // Dezentrale Stationen nur dort, wo ein gemeinsames Netz mit der ersten Station besteht.
  const [first] = devices;
  devices.forEach((device, i) => {
    const shared = subnets.some(
      (s) =>
        s.nodes.some((n) => keys[0]?.includes(n.moduleKey)) &&
        s.nodes.some((n) => keys[i]?.includes(n.moduleKey)),
    );
    if (i > 0 && shared && int(2) === 0) device.controller = first?.name ?? null;
  });
  return { projectName: name(0), devices, subnets };
}

// ---------------------------------------------------------------------------
// Handgeschriebene fremde Dateien
// ---------------------------------------------------------------------------

const Role = 'AutomationProjectConfigurationRoleClassLib/';
const Iface = 'AutomationProjectConfigurationInterfaceClassLib/';

const attr = (name: string, value: string | number): string =>
  `<Attribute Name="${name}"><Value>${String(value)}</Value></Attribute>`;
const el = (role: string, name: string, id: string, ...content: string[]): string =>
  `<InternalElement Name="${name}" ID="${id}">${content.join('')}` +
  `<RoleRequirements RefBaseRoleClassPath="${Role}${role}"/></InternalElement>`;
const item = (name: string, id: string, ...content: string[]): string =>
  el('DeviceItem', name, id, ...content);
let channelIds = 0;
const channel = (
  name: string,
  number: number,
  extra: { type?: string; io?: string; length?: number } = {},
): string =>
  `<ExternalInterface Name="${name}" ID="c${String(++channelIds)}" RefBaseClassPath="${Iface}Channel">` +
  attr('Type', extra.type ?? 'Digital') +
  attr('IoType', extra.io ?? 'Input') +
  attr('Number', number) +
  attr('Length', extra.length ?? 1) +
  '</ExternalInterface>';
const tag = (name: string, address: string, extra = ''): string =>
  `<ExternalInterface Name="${name}" ID="t-${name}" RefBaseClassPath="${Iface}Tag">` +
  attr('DataType', 'BOOL') +
  attr('LogicalAddress', address) +
  `${extra}</ExternalInterface>`;
const end = (id: string): string =>
  `<ExternalInterface Name="LogicalEndPoint" ID="${id}" RefBaseClassPath="CommunicationInterfaceClassLib/LogicalEndPoint"/>`;
const link = (a: string, b: string): string =>
  `<InternalLink Name="l" RefPartnerSideA="${a}" RefPartnerSideB="${b}"/>`;
const file = (project: string, version = '2.15', namespace = ''): string =>
  `<?xml version="1.0" encoding="UTF-8"?><CAEXFile FileName="x.aml" SchemaVersion="${version}"${namespace}>` +
  `<InstanceHierarchy Name="h">${project}</InstanceHierarchy></CAEXFile>`;
const project = (...content: string[]): string => el('AutomationProject', 'Fremd', 'p', ...content);
const device = (name: string, ...content: string[]): string =>
  el('Device', name, `d-${name}`, ...content);
const table = (...tags: string[]): string => el('TagTable', 'T', 'tt', ...tags);

/** Gerät ohne Baugruppenträger, in einem Ordner, mit eingebauter Unterbaugruppe und Symbol. */
const builtIn = file(
  project(
    el(
      'DeviceUserFolder',
      'Ordner',
      'f',
      device(
        'PLC_1',
        item(
          'CPU',
          'm1',
          attr('DeviceItemType', 'cpu'),
          attr('PositionNumber', 1),
          table(tag('Start Taster', '%I0.0'), tag('Ohne', '0.7')),
          item(
            'DI onboard',
            's1',
            attr('BuiltIn', 'true'),
            `<Attribute Name="Address"><Attribute Name="1">${attr('StartAddress', 0)}${attr('Length', 2)}${attr('IoType', 'INPUT')}</Attribute></Attribute>`,
            channel('DI', 0),
            channel('DI_b', 1),
          ),
        ),
      ),
    ),
    link('{S1}:DI', '[tt]:[Start Taster]'),
  ),
);

describe('writePlcApc und readPlcAmlAny', () => {
  it('Förderband: Golden-Datei, bytegleich und wieder gelesen gleich', () => {
    const bytes = write(fixture);
    const golden = readFileSync(new URL('./golden/plc-foerderband-arapc.aml', import.meta.url));
    expect(text(bytes)).toBe(text(golden));
    expect(write(fixture)).toEqual(bytes);
    const read = readApc(bytes);
    expect(read.model).toEqual(fixture);
    expect(read.warnings).toEqual([]);
  });

  it('Kopf, Kanal, Symbol und Verweis wie von Hand erwartet', () => {
    const xml = text(write(fixture));
    expect(xml).toContain('SchemaVersion="2.15"');
    expect(xml).toContain('<Document DocumentIdentifier="AR APC" Version="1.4.0"/>');
    expect(xml).toContain(
      '<ExternalReference Path="AutomationML_ARAPC_Libraries_AMLEd1_1.4.0.aml" Alias="ARAPC"/>',
    );
    expect(xml).not.toContain('ARAPC@');
    expect(xml).toMatch(
      /<ExternalInterface Name="Teil_erkannt" ID="[0-9a-f-]{36}" RefBaseClassPath="AutomationProjectConfigurationInterfaceClassLib\/Tag">/,
    );
    // `0.0`-Namen mit Sonderzeichen werden geklammert, gewöhnliche nicht.
    expect(xml).toMatch(
      /RefPartnerSideA="[0-9a-f-]{36}:0" RefPartnerSideB="[0-9a-f-]{36}:Teil_erkannt"/,
    );
  });

  it('ein geänderter Symbolname behält seine ID', () => {
    const idOf = (xml: string, name: string): string | undefined =>
      new RegExp(`Name="${name}" ID="([^"]+)"`).exec(xml)?.[1];
    const renamed = JSON.parse(
      JSON.stringify(fixture).replace('"Teil_erkannt"', '"Anders"'),
    ) as PlcApcModel;
    expect(idOf(text(write(renamed)), 'Anders')).toBe(idOf(text(write(fixture)), 'Teil_erkannt'));
  });

  it('100 Zufallsmodelle: read(write(m)) = m, bytegleich, Struktur gültig', () => {
    let controllers = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const model = randomModel(seed);
      const bytes = write(model);
      expect(write(model)).toEqual(bytes);
      const read = readApc(bytes);
      expect(read.model, `seed ${String(seed)}`).toStrictEqual(model);
      expect(read.warnings.filter((w) => w.code !== 'apcTagWithoutChannel')).toEqual([]);
      expect(checkCaex(text(bytes)), `seed ${String(seed)}`).toEqual([]);
      controllers += model.devices.filter((d) => d.controller !== null).length;
    }
    expect(controllers).toBeGreaterThan(10);
  });

  it('lehnt ab, was die Empfehlung nicht ausdrücken kann', () => {
    const reason = (model: PlcApcModel): unknown => {
      const r = writePlcApc(model, options);
      return r.ok ? null : r.error.params?.['reason'];
    };
    const map = (change: (m: PlcApcModule, i: number) => PlcApcModule): PlcApcModel => ({
      ...fixture,
      devices: fixture.devices.map((d) => ({ ...d, modules: d.modules.map(change) })),
    });
    expect(reason({ ...fixture, subnets: [] })).toBe('controllerWithoutSubnet');
    expect(reason(map((m) => ({ ...m, itemType: 'other' })))).toBe('tagWithoutCpu');
    expect(
      reason(
        map((m) => ({
          ...m,
          channels: m.channels.map((c) =>
            c.tag === null ? c : { ...c, tag: { ...c.tag, name: 'gleich' } },
          ),
        })),
      ),
    ).toBe('duplicateTag');
    expect(reason(map((m, i) => ({ ...m, rack: i === 0 ? 1 : 0 })))).toBe(
      'modulesNotGroupedByRack',
    );
    expect(reason({ ...fixture, projectName: 'a\u0001' })).toBe('invalidXmlChar');
    expect(reason({ ...fixture, projectName: '' })).toBe('tooShort');
    const bad = writePlcApc(fixture, { ...options, writtenAt: 'gestern' });
    expect(bad.ok ? null : bad.error.params?.['reason']).toBe('invalidDateTime');
  });
});

describe('readPlcAmlAny: Profile', () => {
  it('eigenes Profil unverändert, AR APC erkannt, anderes fremd', () => {
    const own = writePlcAml(foerderband, options);
    if (!own.ok) throw new Error('write failed');
    const any = readPlcAmlAny(own.value);
    const direct = readPlcAml(own.value);
    expect(any.ok && any.value.profile).toBe('ecadStudio');
    expect(any.ok && any.value.result).toEqual(direct.ok && direct.value);
    const apc = readPlcAml(write(fixture));
    expect(apc.ok ? null : apc.problems[0]?.code).toBeDefined();
    expect(problemsOf(file('<InternalElement Name="x" ID="1"/>'))).toEqual(['foreignLibrary']);
    expect(problemsOf('<Anders/>')).toEqual(['notCaex']);
    expect(problemsOf(file(project(), '3.0'))).toEqual(['unsupportedVersion']);
    expect(problemsOf(file(project(), '2.15', ' xmlns="http://www.dke.de/CAEX"'))).toEqual([
      'unsupportedVersion',
    ]);
  });
});

describe('fremde Dateien', () => {
  it('Geräteordner, ohne Rack und Kennzeichen, eingebaute Unterbaugruppe, Schreibweisen, Leerzeichen', () => {
    const { model, warnings } = readApc(bytesOf(builtIn));
    const module = model.devices[0]?.modules[0];
    expect(model.projectName).toBe('Fremd');
    expect(module).toMatchObject({
      key: 'CPU',
      rack: 0,
      slot: 1,
      itemType: 'cpu',
      typeIdentifier: null,
      addresses: [{ ioType: 'input', startAddress: 0, bitOffset: 0, length: 2 }],
    });
    expect(module?.channels.map((c) => [c.name, c.number, c.tag?.name, c.tag?.ioType])).toEqual([
      ['DI', 0, 'Start Taster', null],
      ['DI_b', 1, undefined, undefined],
    ]);
    expect(warnings.map((w) => [w.code, w.params['count']])).toEqual([['apcTagWithoutChannel', 1]]);

    // Import: Leerzeichen im Symbolnamen, neues Kennzeichen, AR APC 1.0 ohne IoType am Symbol.
    const state = must(createDocumentState(emptySnapshot));
    const resolved = must(resolvePlcApc(state, model, assignmentsOf(state)));
    const channels = resolved.model.stations[0]?.modules[0]?.channels;
    expect(channels?.map((c) => [c.tagName, c.address])).toEqual([
      ['Start_Taster', { byte: 0, bit: 0 }],
      ['', { byte: 0, bit: 1 }],
    ]);
    expect(resolved.notices.map((n) => n.code)).toEqual(['designationAssigned', 'textAdjusted']);
  });

  it('CAEX 3.0 mit direkter Schnittstellen-ID und Rolle über SupportedRoleClass mit Alias', () => {
    const xml = file(
      project(
        device(
          'S',
          item(
            'CPU',
            'm1',
            attr('DeviceItemType', 'CPU'),
            table(tag('Ein', 'I0.0')),
            `<InternalElement Name="K" ID="m2">${channel('DI', 0).replace(/ID="c\d+"/, 'ID="cdirekt"')}<SupportedRoleClass RefRoleClassPath="X@[${Role.slice(0, -1)}]/[DEVICEITEM]"/></InternalElement>`,
          ),
        ),
        link('cdirekt', 't-Ein'),
      ),
    ).replace('SchemaVersion="2.15"', 'SchemaVersion="3.0" xmlns="http://www.dke.de/CAEX"');
    const { model, warnings } = readApc(bytesOf(xml));
    expect(model.devices[0]?.modules[0]?.channels.map((c) => c.tag?.name)).toEqual(['Ein']);
    expect(warnings.map((w) => [w.code, w.params['element']])).toEqual([
      ['apcSubmoduleMerged', 'K'],
    ]);
  });

  it('Baugruppenträger ohne Typkennung, Kanalbreite 8, Kanäle der Unterbaugruppen fortlaufend', () => {
    const sub = (name: string): string =>
      item(name, name, attr('PositionNumber', 1), channel('DI', 0));
    const xml = file(
      project(
        device(
          'S',
          item(
            'Schiene',
            'r',
            attr('PositionNumber', 2),
            item('A', 'a', attr('PositionNumber', 4), sub('s1'), sub('s2')),
            item('B', 'b', attr('PositionNumber', 5), channel('W', 0, { length: 8 })),
          ),
        ),
      ),
    );
    const { model } = readApc(bytesOf(xml));
    expect(model.devices[0]?.modules.map((m) => [m.name, m.rack, m.slot])).toEqual([
      ['A', 2, 4],
      ['B', 2, 5],
    ]);
    expect(model.devices[0]?.modules[0]?.channels.map((c) => [c.name, c.number])).toEqual([
      ['DI', 0],
      ['DI_2', 1],
    ]);
    const state = must(createDocumentState(emptySnapshot));
    const resolved = must(resolvePlcApc(state, model, assignmentsOf(state)));
    expect(resolved.notices.map((n) => n.code)).toContain('channelWidthUnsupported');
  });

  it('Unterbaugruppen ab 0: fortlaufend nach Nummer, nicht nach Reihenfolge in der Datei', () => {
    const sub = (name: string, ...numbers: number[]): string =>
      item(
        name,
        name,
        attr('BuiltIn', 'true'),
        ...numbers.map((n) => channel(`${name}_${String(n)}`, n)),
      );
    const xml = file(project(device('S', item('A', 'a', sub('x', 1, 0), sub('y', 2, 1, 0)))));
    const { model } = readApc(bytesOf(xml));
    expect(model.devices[0]?.modules[0]?.channels.map((c) => [c.name, c.number])).toEqual([
      ['x_1', 1],
      ['x_0', 0],
      ['y_2', 4],
      ['y_1', 3],
      ['y_0', 2],
    ]);
    const twice = file(
      project(device('S', item('A', 'a', attr('BuiltIn', 'false'), sub('x', 0, 0)))),
    );
    expect(problemsOf(twice)).toContain('duplicateChannel');
  });

  it('fehlt Nennsignal und Anschlüsse, leert der Import im Projekt nichts', () => {
    const exported = readApc(write(fixture)).model;
    const state = golden();
    const resolved = must(resolvePlcApc(state, exported, assignmentsOf(state)));
    expect(planPlcImport(state, resolved.model, 'addAndUpdate').items).toEqual([]);
  });

  it('jeder Problemcode', () => {
    const second = project().replace('ID="p"', 'ID="p2"');
    const found = new Set<string>();
    const note = (codes: readonly (string | [string, unknown])[]): void => {
      for (const c of codes) found.add(typeof c === 'string' ? c : c[0]);
    };
    note(problemsOf(file(el('Device', 'D', 'd'))));
    expect(problemsOf(file(project()))).toEqual(['apcNoProject']);
    expect(warningsOf(file(project(device('S')) + second))).toEqual([['apcFurtherProjects', 1]]);
    note(['apcFurtherProjects']);
    const broken = file(project(device('S'), link('nix:a', 'nix:b')));
    expect(warningsOf(broken)).toEqual([['apcBrokenLink', 1]]);
    note(warningsOf(broken));
    const port = file(
      project(
        device(
          'S',
          item(
            'M',
            'm',
            el('CommunicationPort', 'P', 'port'),
            el('TagTable', 'T', 'tt', el('ComplexTag', 'K', 'k', tag('x', '0.0'))),
          ),
        ),
      ),
    );
    expect(warningsOf(port)).toEqual([['apcElementIgnored', 2]]);
    note(warningsOf(port));
    note(warningsOf(builtIn));
    note(['apcSubmoduleMerged']);
    expect([...found].sort()).toEqual([...PlcApcProblemCodes].sort());
  });
});

describe('feindliche Dateien: Fehlerwert, nie Ausnahme', () => {
  const good = text(write(fixture));

  it('abgeschnitten, DTD, Entitäten, kein UTF-8, zu groß', () => {
    for (let cut = 0; cut < good.length; cut += 997) {
      expect(readPlcAmlAny(bytesOf(good.slice(0, cut))).ok).toBe(false);
    }
    expect(problemsOf(`<!DOCTYPE x [<!ENTITY a "b">]>${good}`)).toEqual(['xmlDoctype']);
    expect(problemsOf(good.replace('Förderband', '&nix;'))).toEqual(['xmlEntity']);
    const latin = readPlcAmlAny(new Uint8Array([0x3c, 0xff]));
    expect(latin.ok ? null : latin.problems[0]?.code).toBe('notUtf8');
    const huge = readPlcAmlAny(new Uint8Array(21 * 1024 * 1024));
    expect(huge.ok ? null : huge.problems[0]?.code).toBe('fileTooLarge');
  });

  it('doppelte IDs, doppelte Kanalnummern, falsche Werte', () => {
    expect(problemsOf(file(project(device('S'), device('S'))))).toContain('invalidValue');
    const twice = file(project(device('S', item('M', 'm', channel('a', 0), channel('b', 0)))));
    expect(problemsOf(twice)).toEqual(['duplicateChannel']);
    const bad = file(project(device('S', item('M', 'm', channel('a', 0, { type: 'Luft' })))));
    expect(problemsOf(bad)).toEqual(['invalidValue']);
    const names = file(project(device('S'), device('S').replace('ID="d-S"', 'ID="other"')));
    expect(problemsOf(names)).toEqual(['invalidModel']);
  });

  it('tiefe Verschachtelung', () => {
    const nest = (depth: number, wrap: (inner: string, i: number) => string): string =>
      Array.from({ length: depth }, (_, i) => i).reduce(wrap, '');
    const folders = nest(40, (inner, i) => el('DeviceUserFolder', 'f', `f${String(i)}`, inner));
    expect(problemsOf(file(project(folders)))).toEqual(['xmlTooDeep']);
    const items = nest(40, (inner, i) => item('m', `m${String(i)}`, inner));
    expect(problemsOf(file(project(device('S', items))))).toEqual(['xmlTooDeep']);
    const deep = nest(5_000, (inner) => `<a>${inner}</a>`);
    expect(problemsOf(file(project(deep)))).toEqual(['xmlTooDeep']);
  });

  it('viele gleichnamige Baugruppen und zu große Mengen', () => {
    const items = Array.from({ length: 10_001 }, (_, i) => item('m', `m${String(i)}`)).join('');
    expect(problemsOf(file(project(device('S', items))))).toEqual(['invalidModel']);
    const channels = Array.from({ length: 257 }, (_, i) => channel(`k${String(i)}`, i)).join('');
    expect(problemsOf(file(project(device('S', item('M', 'm', channels)))))).toEqual([
      'invalidModel',
    ]);
  });

  it('Verbindungen im Kreis und auf sich selbst', () => {
    const station = (name: string): string =>
      device(
        name,
        item(
          `M${name}`,
          `m${name}`,
          el(
            'CommunicationInterface',
            'i',
            `i${name}`,
            end(`ei${name}`),
            el('IoSystem', 's', `s${name}`, end(`es${name}`)),
          ),
        ),
      );
    const xml = file(
      project(
        station('A'),
        station('B'),
        link('iA:LogicalEndPoint', 'sB:LogicalEndPoint'),
        link('iB:LogicalEndPoint', 'sA:LogicalEndPoint'),
        link('iA:LogicalEndPoint', 'sA:LogicalEndPoint'),
        link('eiA', 'eiA'),
      ),
    );
    const { model, warnings } = readApc(bytesOf(xml));
    expect(model.devices.map((d) => d.controller)).toEqual(['B', null]);
    expect(warnings.map((w) => w.code)).toEqual(['apcElementIgnored']);
  });
});

// ---------------------------------------------------------------------------
// Adressbereiche bei Unterbaugruppen (Review M9 W6)
// ---------------------------------------------------------------------------

/** `[Richtung, Start, Länge]`; Länge `null` = nicht angegeben. */
type Range = readonly [io: 'Input' | 'Output', start: number, length: number | null];
interface Part {
  /** Kanäle `<name><Nummer>`. */
  readonly name?: string;
  readonly numbers?: readonly number[];
  readonly io?: 'Input' | 'Output';
  readonly analog?: boolean;
  readonly ranges?: readonly Range[];
  readonly position?: number;
  readonly parts?: readonly Part[];
  /** Adresse am Symbol je Nummer. */
  readonly symbols?: Readonly<Record<number, string>>;
}

function moduleFile(module: Part): string {
  const tags: string[] = [];
  const links: string[] = [];
  let id = 0;
  const content = (part: Part): string => {
    const ranges = (part.ranges ?? []).map(
      ([io, start, length], i) =>
        `<Attribute Name="${String(i + 1)}">${attr('StartAddress', start)}${attr('IoType', io)}` +
        `${length === null ? '' : attr('Length', length)}</Attribute>`,
    );
    const channels = (part.numbers ?? []).map((n) => {
      const name = `${part.name ?? ''}${String(n)}`;
      const xml = channel(name, n, {
        io: part.io ?? 'Input',
        type: part.analog === true ? 'Analog' : 'Digital',
        length: part.analog === true ? 16 : 1,
      });
      const symbol = part.symbols?.[n];
      if (symbol !== undefined) {
        tags.push(tag(`t_${name}`, symbol));
        links.push(link(/ID="([^"]+)"/.exec(xml)?.[1] ?? '', `t-t_${name}`));
      }
      return xml;
    });
    const children = (part.parts ?? []).map((child) => {
      const inner = content(child);
      return item(
        `u${String(++id)}`,
        `u${String(id)}`,
        attr('BuiltIn', 'true'),
        child.position === undefined ? '' : attr('PositionNumber', child.position),
        inner,
      );
    });
    const address =
      ranges.length === 0 ? '' : `<Attribute Name="Address">${ranges.join('')}</Attribute>`;
    return `${address}${channels.join('')}${children.join('')}`;
  };
  const body = content(module);
  return file(
    project(
      device(
        'S',
        item(
          '-A1',
          'm',
          attr('DeviceItemType', 'CPU'),
          attr('PositionNumber', 1),
          body,
          table(...tags),
        ),
      ),
      ...links,
    ),
  );
}

/** Import in ein leeres Projekt: Kanalname → Adresse (`20.1`, Wort `64`, `-` = keine). */
function addressesOf(module: Part): { addresses: Record<string, string>; unreadable: number } {
  const state = must(createDocumentState(emptySnapshot));
  const { model } = readApc(bytesOf(moduleFile(module)));
  const resolved = must(resolvePlcApc(state, model, assignmentsOf(state)));
  expect(resolved.notices.map((n) => n.code)).not.toContain('addressMismatch');
  const channels = resolved.model.stations[0]?.modules[0]?.channels ?? [];
  return {
    addresses: Object.fromEntries(
      channels.map((c) => [
        c.name,
        c.address === null
          ? '-'
          : c.address.bit === null
            ? String(c.address.byte)
            : `${String(c.address.byte)}.${String(c.address.bit)}`,
      ]),
    ),
    unreadable: resolved.notices.find((n) => n.code === 'addressUnreadable')?.count ?? 0,
  };
}

const four = [0, 1, 2, 3];
const next4 = [4, 5, 6, 7];
/** `a0`…`a3` auf `byte.0`…`byte.3` (bzw. ab `bit`), oder alle ohne Adresse. */
const at = (name: string, byte: number | null, numbers = four, bit = 0): Record<string, string> =>
  Object.fromEntries(
    numbers.map((n, i) => [
      `${name}${String(n)}`,
      byte === null ? '-' : `${String(byte)}.${String(bit + i)}`,
    ]),
  );
const a = (extra: Part = {}): Part => ({ name: 'a', numbers: four, ...extra });
const b = (extra: Part = {}): Part => ({ name: 'b', numbers: four, ...extra });
const c = (extra: Part = {}): Part => ({ name: 'c', numbers: four, ...extra });
const inputs = (start: number, length: number | null = 4): Range => ['Input', start, length];
const none = { ...at('a', null), ...at('b', null) };

describe('Unterbaugruppen und Adressbereiche (Review M9 W6)', () => {
  it.each<[string, Part, Record<string, string>, number]>([
    ['nur die zweite, Länge 8', { parts: [a(), b({ ranges: [inputs(20, 8)] })] }, none, 8],
    ['nur die zweite, Länge 4', { parts: [a(), b({ ranges: [inputs(20)] })] }, none, 8],
    ['nur die zweite, ohne Länge', { parts: [a(), b({ ranges: [inputs(20, null)] })] }, none, 8],
    ['nur die erste, Länge 8', { parts: [a({ ranges: [inputs(20, 8)] }), b()] }, none, 8],
    ['nur die erste, ohne Länge', { parts: [a({ ranges: [inputs(20, null)] }), b()] }, none, 8],
    [
      'beide',
      { parts: [a({ ranges: [inputs(10)] }), b({ ranges: [inputs(20)] })] },
      { ...at('a', 10), ...at('b', 20) },
      0,
    ],
    [
      'beide, in der Datei vertauscht',
      { parts: [b({ ranges: [inputs(20)] }), a({ ranges: [inputs(10)] })] },
      { ...at('a', 10), ...at('b', 20) },
      0,
    ],
    [
      'beide, durchlaufende Nummern, in der Datei vertauscht',
      {
        parts: [b({ numbers: next4, ranges: [inputs(20)] }), a({ ranges: [inputs(10)] })],
      },
      { ...at('a', 10), ...at('b', 20, next4) },
      0,
    ],
    [
      'beide, eine Länge fehlt',
      { parts: [a({ ranges: [inputs(10, null)] }), b({ ranges: [inputs(20)] })] },
      none,
      8,
    ],
    [
      'beide, Länge in Byte',
      { parts: [a({ ranges: [inputs(10, 1)] }), b({ ranges: [inputs(20, 1)] })] },
      none,
      8,
    ],
    ['keine', { parts: [a(), b()] }, none, 0],
    [
      'drei, alle',
      {
        parts: [
          a({ ranges: [inputs(10)] }),
          b({ ranges: [inputs(20)] }),
          c({ ranges: [inputs(30)] }),
        ],
      },
      { ...at('a', 10), ...at('b', 20), ...at('c', 30) },
      0,
    ],
    [
      'drei, die mittlere ohne',
      { parts: [a({ ranges: [inputs(10)] }), b(), c({ ranges: [inputs(30)] })] },
      { ...none, ...at('c', null) },
      12,
    ],
    [
      'Richtungen getrennt: Eingänge und Ausgänge je in einer',
      { parts: [a({ ranges: [inputs(10, 8)] }), b({ io: 'Output' })] },
      { ...at('a', 10), ...at('b', null) },
      0,
    ],
    [
      'Richtungen getrennt: nur die Eingänge unklar',
      {
        parts: [a(), b({ ranges: [inputs(20)] }), c({ io: 'Output', ranges: [['Output', 4, 4]] })],
      },
      { ...none, ...at('c', 4) },
      8,
    ],
    [
      'verschachtelt, alle',
      { parts: [a({ ranges: [inputs(10)], parts: [b({ ranges: [inputs(20)] })] })] },
      { ...at('a', 10), ...at('b', 20) },
      0,
    ],
    ['verschachtelt, innen ohne', { parts: [a({ ranges: [inputs(10)], parts: [b()] })] }, none, 8],
    [
      'verschachtelt, außen ohne',
      { parts: [a({ parts: [b({ ranges: [inputs(20)] })] })] },
      none,
      8,
    ],
    [
      'Bereich an der Baugruppe, eine Unterbaugruppe',
      { ranges: [inputs(10, null)], parts: [a()] },
      at('a', 10),
      0,
    ],
    [
      'Bereich an der Baugruppe, durchlaufende Nummern, vertauscht',
      { ranges: [inputs(10, 8)], parts: [b({ numbers: next4 }), a()] },
      { ...at('a', 10), ...at('b', 10, next4, 4) },
      0,
    ],
    [
      'Bereich an der Baugruppe, je ab 0, mit Plätzen',
      { ranges: [inputs(10, 8)], parts: [a({ position: 1 }), b({ position: 2 })] },
      { ...at('a', 10), ...at('b', 10, four, 4) },
      0,
    ],
    [
      'Bereich an der Baugruppe, je ab 0, mit Plätzen, vertauscht',
      { ranges: [inputs(10, 8)], parts: [b({ position: 2 }), a({ position: 1 })] },
      { ...at('a', 10), ...at('b', 10, four, 4) },
      0,
    ],
    [
      'Bereich an der Baugruppe, je ab 0, Kanäle fehlen in der Datei (N16)',
      { ranges: [inputs(10, 24)], parts: [a({ position: 1 }), b({ position: 2 })] },
      none,
      8,
    ],
    [
      'Bereich an der Baugruppe, je ab 0, ohne Länge (N16)',
      { ranges: [inputs(10, null)], parts: [a({ position: 1 }), b({ position: 2 })] },
      none,
      8,
    ],
    [
      'Bereich an der Baugruppe, je ab 0, ohne Plätze',
      { ranges: [inputs(10, 8)], parts: [a(), b()] },
      none,
      8,
    ],
    [
      'Bereich an der Baugruppe, eigene Kanäle und Unterbaugruppe ab 0',
      { ...a(), ranges: [inputs(10, 8)], parts: [b({ position: 1 })] },
      none,
      8,
    ],
    [
      'Bereich an Baugruppe und Unterbaugruppe zugleich',
      {
        ranges: [inputs(10, 8)],
        parts: [a({ position: 1 }), b({ position: 2, ranges: [inputs(20)] })],
      },
      none,
      8,
    ],
    [
      'eigene Kanäle und Unterbaugruppe mit je eigenem Bereich',
      { ...a(), ranges: [inputs(10)], parts: [b({ ranges: [inputs(20)] })] },
      { ...at('a', 10), ...at('b', 20) },
      0,
    ],
    [
      'Bereich an einer Unterbaugruppe ohne Kanäle',
      { parts: [a(), { ranges: [inputs(20)] }] },
      at('a', null),
      4,
    ],
    [
      'analog, beide',
      {
        parts: [
          a({ analog: true, numbers: [0, 1], ranges: [inputs(64, 32)] }),
          b({ analog: true, numbers: [0, 1], ranges: [inputs(80, 32)] }),
        ],
      },
      { a0: '64', a1: '66', b0: '80', b1: '82' },
      0,
    ],
    [
      'analog, nur die zweite',
      {
        parts: [
          a({ analog: true, numbers: [0, 1] }),
          b({ analog: true, numbers: [0, 1], ranges: [inputs(80, 32)] }),
        ],
      },
      { a0: '-', a1: '-', b0: '-', b1: '-' },
      4,
    ],
  ])('%s', (_name, module, addresses, unreadable) => {
    expect(addressesOf(module)).toEqual({ addresses, unreadable });
  });

  it('die Adresse am Symbol gilt auch dann, ohne Hinweis auf einen Widerspruch', () => {
    const module: Part = {
      parts: [a({ symbols: { 1: 'E30.1' } }), b({ ranges: [inputs(20)], symbols: { 0: 'E20.0' } })],
    };
    expect(addressesOf(module)).toEqual({
      addresses: { ...none, a1: '30.1', b0: '20.0' },
      unreadable: 6,
    });
  });
});

// ---------------------------------------------------------------------------
// Projekt → Datei → Projekt
// ---------------------------------------------------------------------------

const { snapshot, ids } = buildGoldenPlc();
const emptySnapshot = Object.fromEntries(
  Object.entries(snapshot).map(([key, value]) => [
    key,
    Array.isArray(value) && key !== 'layers' && key !== 'titleBlockTemplates' ? [] : value,
  ]),
) as unknown as DocumentSnapshot;

function must<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}
const assignmentsOf = (state: DocumentState) =>
  computePlcAssignments(state, computeConnectivity(state));
const golden = (change: (c: PlcChannel) => PlcChannel = (c) => c): DocumentState =>
  must(createDocumentState({ ...snapshot, plcChannels: snapshot.plcChannels.map(change) }));
const exportFile = (state: DocumentState): Uint8Array =>
  write(
    must(buildPlcApc({ state, projectName: 'Förderband', assignments: assignmentsOf(state) }))
      .model,
  );
const importFile = (state: DocumentState, bytes: Uint8Array) =>
  must(resolvePlcApc(state, readApc(bytes).model, assignmentsOf(state))).model;

describe('Projekt → Datei → dasselbe Projekt', () => {
  it.each<[string, (c: PlcChannel) => PlcChannel]>([
    ['unverändert', (c) => c],
    [
      'unregelmäßige Adresse',
      (c) => (c.id === ids.channels['A2:2'] ? { ...c, address: { byte: 9, bit: 1 } } : c),
    ],
    ['eine Adresse fehlt', (c) => (c.id === ids.channels['A2:2'] ? { ...c, address: null } : c)],
    ['alle Adressen fehlen', (c) => ({ ...c, address: null })],
  ])('%s: Vorschau ohne Änderung', (_name, change) => {
    const state = golden(change);
    expect(
      planPlcImport(state, importFile(state, exportFile(state)), 'addAndUpdate').items,
    ).toEqual([]);
  });

  it('leeres Projekt: Import legt alles an, der zweite ändert nichts', () => {
    const editor = createDocumentEditor(must(createDocumentState(emptySnapshot)), {
      generateId: createSequentialIdGenerator('apcio'),
      now: () => 0,
      undoLimit: 10,
    });
    const bytes = exportFile(golden());
    must(
      editor.execute(createPlcImportCommand(importFile(editor.getState(), bytes), 'addAndUpdate')),
    );
    const state = editor.getState();
    expect([
      state.plcStations.size,
      state.plcModules.size,
      state.plcChannels.size,
      state.busNetworks.size,
      state.busNodes.size,
    ]).toEqual([2, 5, 22, 1, 2]);
    expect(planPlcImport(state, importFile(state, bytes), 'addAndUpdate').items).toEqual([]);
  });
});

describe('Menge', () => {
  it('10 000 Kanäle: Schreiben, Lesen, Auflösen je höchstens 1 s', () => {
    const model: PlcApcModel = {
      projectName: 'Groß',
      devices: [
        {
          name: 'S',
          controller: null,
          modules: Array.from({ length: 625 }, (_, m): PlcApcModule => {
            const name = `=A1+S1-A${String(m + 1)}`;
            return {
              key: name,
              name,
              rack: Math.floor(m / 200),
              slot: m % 200,
              itemType: m === 0 ? 'cpu' : 'other',
              typeIdentifier: '*',
              addresses: [{ ioType: 'input', startAddress: m * 2, bitOffset: 0, length: 16 }],
              channels: Array.from({ length: 16 }, (_, c) => ({
                name: String(c),
                type: 'digital' as const,
                ioType: 'input' as const,
                number: c,
                length: 1,
                tag: {
                  name: `T_${String(m)}_${String(c)}`,
                  dataType: 'BOOL',
                  ioType: 'input' as const,
                  logicalAddress: `${String(m * 2 + (c >> 3))}.${String(c % 8)}`,
                  comment: 'Kommentar',
                },
              })),
            };
          }),
        },
      ],
      subnets: [],
    };
    const state = must(createDocumentState(emptySnapshot));
    const assignments = assignmentsOf(state);
    /** Bester von höchstens drei Läufen, wie die übrigen Zeitbudgets: Parallele Testdateien streuen stark. */
    const timed = <T>(fn: () => T): [T, number] => {
      let best = Number.POSITIVE_INFINITY;
      let value!: T;
      for (let run = 0; run < 3 && best > 1_000; run++) {
        const start = performance.now();
        value = fn();
        best = Math.min(best, performance.now() - start);
      }
      return [value, best];
    };
    const [bytes, writeMs] = timed(() => write(model));
    const [read, readMs] = timed(() => readApc(bytes));
    const [resolved, resolveMs] = timed(() => must(resolvePlcApc(state, read.model, assignments)));
    console.log(
      `AR APC 10 000 Kanäle: ${String(bytes.length)} Bytes, schreiben ${writeMs.toFixed(0)} ms, ` +
        `lesen ${readMs.toFixed(0)} ms, auflösen ${resolveMs.toFixed(0)} ms`,
    );
    expect(resolved.model.stations[0]?.modules).toHaveLength(625);
    expect(writeMs).toBeLessThanOrEqual(1_000);
    expect(readMs).toBeLessThanOrEqual(1_000);
    expect(resolveMs).toBeLessThanOrEqual(1_000);
  });
});
