import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  PlcCsvWriteOptions,
  PlcExchangeModel,
  PlcImportProblem,
  PlcReadOutcome,
} from '@ecad/core';
import { CsvDialects, PlcAddressStyles, PlcExchangeLimits, plcCsvScope } from '@ecad/core';
import { readPlcAml, readPlcCsv, writePlcAml, writePlcCsv } from '../src/index';
import { encodeUtf8 } from '../src/bytes';
import { uuidFromPath } from '../src/plc/uuid';
import { protectCell } from '../src/plc/spreadsheet';
import { foerderband, randomModel, spreadsheetModel } from './plcFixture';

const amlOptions = {
  fileName: 'foerderband.aml',
  appVersion: '0.7.0',
  writtenAt: '2026-12-22T12:00:00+01:00',
};
const csvOptions: PlcCsvWriteOptions = {
  dialect: 'excelDe',
  language: 'de',
  addressStyle: 'german',
  info: { '=A1+S1-A2|0': { fieldDevices: '+M1-B1', path: '=A1+S1/3.1' } },
};

const decode = (b: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);

function unwrap(result: ReturnType<typeof writePlcAml>): Uint8Array {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}
const aml = (m: PlcExchangeModel): Uint8Array => unwrap(writePlcAml(m, amlOptions));
const csv = (m: PlcExchangeModel, options: Partial<PlcCsvWriteOptions> = {}): Uint8Array =>
  unwrap(writePlcCsv(m, { ...csvOptions, ...options }));

function read(outcome: PlcReadOutcome) {
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems.slice(0, 5)));
  return outcome.value;
}
function problems(outcome: PlcReadOutcome): readonly PlcImportProblem[] {
  if (outcome.ok) throw new Error('expected problems');
  return outcome.problems;
}

const models: readonly (readonly [string, PlcExchangeModel])[] = [
  ['Förderband', foerderband],
  ...[1, 7, 4711, 20261222].map((seed) => [`Zufall ${seed}`, randomModel(seed)] as const),
];

describe('Roundtrip (Abnahme 1)', () => {
  it.each(models)('AML: %s', (_name, model) => {
    const result = read(readPlcAml(aml(model)));
    expect(result.model).toEqual(model);
    expect(result.warnings).toEqual([]);
  });

  it.each(models)('CSV in allen Dialekten, Sprachen, Schreibweisen: %s', (_name, model) => {
    for (const dialect of CsvDialects) {
      for (const language of ['de', 'en'] as const) {
        for (const addressStyle of PlcAddressStyles) {
          const result = read(readPlcCsv(csv(model, { dialect, language, addressStyle })));
          expect(result.model).toEqual(plcCsvScope(model));
          expect(result.warnings).toEqual([]);
        }
      }
    }
  });

  it('liest Kennzeichen auch in Punktschreibweise', () => {
    const dotted = decode(csv(foerderband)).replace(/=A1\+S1-A1/, '=A1.M2+S1-A1');
    const first = read(readPlcCsv(encodeUtf8(dotted))).model.stations[0]?.modules[0];
    expect(first?.designation.functionCodes).toEqual(['A1', 'M2']);
  });

  it('weist Werte jenseits der Modellgrenzen mit Feldangabe ab', () => {
    const bad = decode(aml(foerderband)).replace('<Value>64</Value>', '<Value>70000</Value>');
    expect(problems(readPlcAml(encodeUtf8(bad)))).toEqual([
      expect.objectContaining({ code: 'invalidModel' }),
    ]);
    expect(problems(readPlcCsv(edit(3, Col.module, '=A1+S1-?')))).toContainEqual(
      expect.objectContaining({ code: 'invalidDesignation', row: 3 }),
    );
  });
});

describe('Golden (Abnahme 2)', () => {
  it.each([
    ['plc-foerderband-excelDe.csv', () => csv(foerderband)],
    ['plc-foerderband.aml', () => aml(foerderband)],
  ] as const)('%s', (file, write) => {
    const url = new URL(`./golden/${file}`, import.meta.url);
    const bytes = write();
    expect(write()).toEqual(bytes);
    if (process.env['UPDATE_PLC_GOLDEN'] === '1') writeFileSync(url, bytes);
    expect(decode(bytes)).toBe(decode(readFileSync(url)));
  });

  it('CSV hat 23 Datenzeilen (22 Kanäle und -A1)', () => {
    expect(decode(csv(foerderband)).trimEnd().split('\r\n')).toHaveLength(24);
  });

  it('Element-IDs sind UUIDs der Version 5 und eindeutig', () => {
    const ids = [...decode(aml(foerderband)).matchAll(/ ID="([^"]+)"/g)].map((m) => m[1] ?? '');
    expect(ids.length).toBe(2 + 5 + 22 + 1 + 2);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab]/);
    expect(uuidFromPath(['a', 'b'])).not.toBe(uuidFromPath(['ab']));
  });

  it('Schreiber meldet ungültige Eingaben', () => {
    const control: PlcExchangeModel = {
      stations: [{ name: 'S', description: 'a\u0001b', controller: null, modules: [] }],
    };
    expect(writePlcAml(control, amlOptions)).toMatchObject({
      ok: false,
      error: { params: { reason: 'invalidXmlChar' } },
    });
    expect(writePlcAml(foerderband, { ...amlOptions, writtenAt: 'gestern' }).ok).toBe(false);
  });
});

/** Zeilen der Golden-CSV (ohne BOM), Index 0 = Kopf = Zeile 1. */
const lines = (): string[] => decode(csv(foerderband)).slice(1).trimEnd().split('\r\n');
const join = (rows: readonly string[]): Uint8Array => encodeUtf8(`${rows.join('\r\n')}\r\n`);

/** Ersetzt Spalte `column` der Dateizeile `row` (ohne gequotete Zellen mit `;`). */
function edit(row: number, column: number, value: string): Uint8Array {
  const rows = lines();
  const cells = (rows[row - 1] ?? '').split(';');
  cells[column] = value;
  rows[row - 1] = cells.join(';');
  return join(rows);
}
const Col = {
  station: 0,
  controller: 1,
  rack: 2,
  slot: 3,
  module: 4,
  channel: 5,
  signalType: 6,
  address: 7,
  tagName: 8,
  terminals: 11,
} as const;

describe('in der Tabellenkalkulation bearbeitet (Abnahme 3)', () => {
  it('Spalten umsortiert, Zusatzspalte, Windows-1252, neuer Symbolname, Leerzeile', () => {
    const rows = lines().map((line, i) => {
      const cells = line.split(';');
      if (i === 3) cells[Col.tagName] = 'Lichtschranke_Band';
      return [...cells.reverse(), i === 0 ? 'Notiz' : 'geprüft'].join(';');
    });
    // Ohne „–“ (4–20 mA) reicht Latin-1; das ist in Windows-1252 gleich kodiert.
    const text = `${rows.join('\r\n')}\r\n\r\n;;;\r\n`.replaceAll('–', '-');
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    const result = read(readPlcCsv(bytes));
    expect(result.warnings.map((w) => w.code)).toEqual(['decodedAsWindows1252', 'unknownColumn']);
    const expected = JSON.parse(
      JSON.stringify(plcCsvScope(foerderband)).replaceAll('–', '-'),
    ) as PlcExchangeModel;
    const channel = expected.stations[0]?.modules[1]?.channels[1];
    Object.assign(channel ?? {}, { tagName: 'Lichtschranke_Band' });
    expect(result.model).toEqual(expected);
  });

  it('klein geschriebene Köpfe, Signalart und Adresse; Anschlüsse mit Leerzeichen', () => {
    const rows = lines();
    rows[0] = (rows[0] ?? '').toLowerCase();
    rows[2] = (rows[2] ?? '').replace(';DI;E0.0;', ';di; e 0.0 ;');
    // Die Schreibweise ohne Leerzeichen wird weiter angenommen.
    rows[18] = (rows[18] ?? '').replace('1+, 1-', '1+,1-');
    expect(read(readPlcCsv(join(rows))).model).toEqual(plcCsvScope(foerderband));
  });

  it('nach Zeilen umsortiert: Baugruppen ohne Station bleiben zuletzt', () => {
    const model = randomModel(7);
    const [head = '', ...rows] = decode(csv(model)).slice(1).trimEnd().split('\r\n');
    const result = read(readPlcCsv(join([head, ...rows.reverse()])));
    expect(result.model.stations.at(-1)?.name).toBe('');
  });
});

describe('von der Tabellenkalkulation gespeichert (Review M7 W2)', () => {
  /** In Microsoft Excel (deutsch) geöffnet und als CSV gespeichert: Windows-1252, ohne BOM. */
  const saved = readFileSync(new URL('./golden/plc-excel-saved.csv', import.meta.url));

  it('ergibt unverändert das Modell, auch mit den Anschlüssen 1–20', () => {
    expect(saved[0]).not.toBe(0xef);
    const result = read(readPlcCsv(new Uint8Array(saved)));
    expect(result.model).toEqual(spreadsheetModel);
    expect(result.warnings.map((w) => w.code)).toEqual(['decodedAsWindows1252']);
  });

  it('die Fixture entspricht der heutigen Schreibform', () => {
    const written = decode(csv(spreadsheetModel)).slice(1);
    expect(new TextDecoder('windows-1252').decode(saved)).toBe(written);
  });

  it.each([
    ['9,10', "'9,10"],
    ['01', "'01"],
    ['1.0', "'1.0"],
    ['1.2', "'1.2"],
    ['1-', "'1-"],
    ['1+', "'1+"],
    ['1e5', "'1e5"],
    ['192.168.0.1', "'192.168.0.1"],
    ['5 A', "'5 A"],
    ['Mai 5', "'Mai 5"],
    ['wahr', "'wahr"],
    ['=A1+S1-A2', "'=A1+S1-A2"],
    ['9, 10', '9, 10'],
    ['1+, 1-', '1+, 1-'],
    ['7', '7'],
    ['E0.0', 'E0.0'],
    ['A0.7', 'A0.7'],
    ['%IW64', '%IW64'],
    ['EW64', 'EW64'],
    ['24 V DC', '24 V DC'],
    ['4–20 mA', '4–20 mA'],
    ['Teil_erkannt', 'Teil_erkannt'],
  ])('schreibt %s als %s', (value, cell) => {
    expect(protectCell(value)).toBe(cell);
  });

  it('meldet eine als Dezimalzahl gespeicherte Anschlussliste', () => {
    // So sah die frühere Form `1,10` nach dem Speichern aus.
    const result = read(readPlcCsv(edit(3, Col.terminals, '9,1')));
    expect(result.warnings).toEqual([
      { row: 3, code: 'terminalsReadAsNumber', params: { value: '9,1' } },
    ]);
  });

  it('meldet verlorene Zeichen einer Datei ohne BOM', () => {
    // Excel schreibt Zeichen außerhalb von Windows-1252 als `?`.
    const rows = decode(edit(3, Col.tagName, 'R_?'))
      .trimEnd()
      .split('\r\n');
    expect(read(readPlcCsv(join(rows))).warnings).toEqual([
      { row: 3, code: 'charactersLost', params: { column: 'Symbolname', value: 'R_?' } },
    ]);
    const withBom = encodeUtf8(`\uFEFF${rows.join('\r\n')}`);
    expect(read(readPlcCsv(withBom)).warnings).toEqual([]);
  });
});

describe('Fehler mit Zeilennummer (Abnahme 4)', () => {
  it.each([
    ['unbekannte Signalart', () => edit(3, Col.signalType, 'DX'), 'unknownSignalType', 3],
    ['Adresse passt nicht: Bereich', () => edit(3, Col.address, 'A0.0'), 'addressMismatch', 3],
    ['Adresse passt nicht: Breite', () => edit(3, Col.address, 'EW0'), 'addressMismatch', 3],
    ['Adresse unlesbar', () => edit(3, Col.address, 'E0.9'), 'invalidAddress', 3],
    ['doppelter Kanal', () => edit(4, Col.channel, '0'), 'duplicateChannel', 4],
    ['widersprüchliche Steuerung', () => edit(4, Col.controller, 'X'), 'contradictoryStation', 4],
    ['widersprüchliche Station', () => edit(4, Col.station, 'Feld1'), 'contradictoryModule', 4],
    ['widersprüchlicher Steckplatz', () => edit(4, Col.slot, '9'), 'contradictoryModule', 4],
    ['Steckplatz keine Zahl', () => edit(2, Col.slot, 'x'), 'invalidValue', 2],
    ['Kennzeichen ungültig', () => edit(3, Col.module, '=a1-A2'), 'invalidDesignation', 3],
    ['Kanal fehlt', () => edit(3, Col.channel, ''), 'missingValue', 3],
    ['Symbolname mit Leerzeichen', () => edit(3, Col.tagName, 'a b'), 'invalidValue', 3],
    ['Anschluss doppelt', () => edit(4, Col.terminals, '1'), 'duplicateTerminal', 4],
  ] as const)('%s', (_name, bytes, code, row) => {
    expect(problems(readPlcCsv(bytes()))).toContainEqual(expect.objectContaining({ code, row }));
  });

  it('fehlende Pflichtspalte; Infospalten dürfen fehlen', () => {
    const drop = (column: number): Uint8Array =>
      join(
        lines().map((l) =>
          l
            .split(';')
            .filter((_, i) => i !== column)
            .join(';'),
        ),
      );
    expect(problems(readPlcCsv(drop(Col.address)))).toEqual([
      { row: 1, code: 'missingColumn', params: { column: 'Adresse' } },
    ]);
    expect(readPlcCsv(drop(13)).ok).toBe(true);
  });

  it('nennt alle Fehler, höchstens maxProblems', () => {
    const rows = lines();
    const bad = [rows[0] ?? '', ...Array.from({ length: 500 }, () => ';;x;x;x;;;;;;;;;')];
    expect(problems(readPlcCsv(join(bad)))).toHaveLength(PlcExchangeLimits.maxProblems);
  });

  it('AML: ungültige Werte und doppelter Kanal werden mit Element genannt', () => {
    const text = decode(aml(foerderband));
    const bad = text.replace('<Value>digitalInput</Value>', '<Value>bus</Value>');
    expect(problems(readPlcAml(encodeUtf8(bad)))[0]).toMatchObject({
      code: 'invalidValue',
      params: { element: 'SPS1/=A1+S1-A2/0', attribute: 'SignalType' },
    });
    const twice = text.replace('<InternalElement Name="1" ', '<InternalElement Name="0" ');
    expect(problems(readPlcAml(encodeUtf8(twice)))[0]?.code).toBe('duplicateChannel');
  });
});

describe('feindliche Dateien (Abnahme 5)', () => {
  const good = (): string => decode(aml(foerderband));
  const code = (text: string): string | undefined =>
    problems(readPlcAml(encodeUtf8(text)))[0]?.code;

  it('DTD und Entitäten', () => {
    const dtd = '<?xml version="1.0"?><!DOCTYPE CAEXFile [<!ENTITY a "b">]><CAEXFile/>';
    expect(code(dtd)).toBe('xmlDoctype');
    expect(code(good().replace('Feldbus (Ethernet)', '&extern;'))).toBe('xmlEntity');
  });

  it('zu tief, zu viele Namensräume, zu groß', () => {
    expect(code('<a>'.repeat(100_000))).toBe('notCaex');
    const open = '<CAEXFile xmlns="http://www.dke.de/CAEX">';
    expect(code(open + '<a>'.repeat(100_000))).toBe('xmlTooDeep');
    const ns = Array.from({ length: 60 }, (_, i) => `xmlns:p${i}="u"`).join(' ');
    expect(code(`${open}${`<a ${ns}>`.repeat(10)}`)).toBe('xmlSyntax');
    const big = new Uint8Array(PlcExchangeLimits.maxFileBytes + 1);
    expect(problems(readPlcAml(big))[0]?.code).toBe('fileTooLarge');
    expect(problems(readPlcCsv(big))[0]?.code).toBe('fileTooLarge');
  });

  it('abgeschnitten an jeder Stelle, nie eine Ausnahme', () => {
    const bytes = aml(foerderband);
    for (let n = 0; n < bytes.length - 20; n += 97) {
      expect(readPlcAml(bytes.subarray(0, n)).ok).toBe(false);
    }
    const table = csv(foerderband);
    for (let n = 0; n < table.length; n += 13) {
      expect(() => readPlcCsv(table.subarray(0, n))).not.toThrow();
    }
  });

  it('Binärdaten und kein UTF-8', () => {
    const binary = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) % 256);
    expect(problems(readPlcAml(binary))[0]?.code).toBe('notUtf8');
    expect(problems(readPlcCsv(binary))[0]?.code).toBe('binaryContent');
    expect(problems(readPlcCsv(new Uint8Array()))[0]?.code).toBe('emptyFile');
    expect(problems(readPlcCsv(encodeUtf8('a;"b')))[0]?.code).toBe('unterminatedQuote');
  });

  it('fremde AML-Dateien und fremde Versionen', () => {
    expect(code('<CAEXFile xmlns="http://www.dke.de/CAEX" SchemaVersion="3.0"/>')).toBe(
      'foreignLibrary',
    );
    expect(code('<CAEXFile SchemaVersion="2.15"/>')).toBe('notCaex');
    expect(code(good().replaceAll('EcadStudioPlcRoleClassLib', 'OtherLib'))).toBe('foreignLibrary');
    expect(code(good().replace('SchemaVersion="3.0"', 'SchemaVersion="2.15"'))).toBe(
      'unsupportedVersion',
    );
    expect(code(good().replace('<Version>1.0.0<', '<Version>2.0.0<'))).toBe('unsupportedVersion');
  });

  it('unbekannte Elemente und Attribute sind nur Warnungen, fremde Namensräume unsichtbar', () => {
    const text = good().replace(
      '<InstanceHierarchy Name="PlcConfiguration">',
      '<InstanceHierarchy Name="PlcConfiguration">' +
        '<InternalElement Name="Fremd"/><x:y xmlns:x="urn:x"><InternalElement/></x:y>',
    );
    const extra = text.replace('<Attribute Name="Rack"', '<Attribute Name="Neu"/>$&');
    const result = read(readPlcAml(encodeUtf8(extra)));
    expect(result.model).toEqual(foerderband);
    expect(result.warnings.map((w) => w.code)).toEqual(['unknownElement', 'unknownAttribute']);
  });

  it('10 000 Kanäle je Format in höchstens 1 s lesen', () => {
    const channels = foerderband.stations[0]?.modules[1]?.channels ?? [];
    const large: PlcExchangeModel = {
      stations: [
        {
          name: 'SPS1',
          controller: null,
          modules: Array.from({ length: 1250 }, (_, m) => ({
            designation: { functionCodes: ['A1'], locationCodes: ['S1'], productCode: `A${m}` },
            rack: m % 256,
            slot: 1,
            channels,
          })),
        },
      ],
      networks: [],
    };
    for (const [bytes, reader] of [
      [aml(large), readPlcAml],
      [csv(large), readPlcCsv],
    ] as const) {
      // Bester von drei Läufen wie bei den übrigen Budgets: Last neben dem Test zählt nicht.
      let best = Number.POSITIVE_INFINITY;
      let result = reader(bytes);
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        result = reader(bytes);
        best = Math.min(best, performance.now() - start);
      }
      expect(best).toBeLessThan(1000);
      expect(read(result).model.stations[0]?.modules).toHaveLength(1250);
    }
  });
});
