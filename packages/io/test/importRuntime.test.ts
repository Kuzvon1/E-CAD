/**
 * Review M9 W3 und verwandte Muster: Die Laufzeit der Leser wächst linear mit der Dateigröße. Die Zeitgrenzen
 * sind weit gefasst (linear weit unter 1 s, quadratisch ein Vielfaches der Grenze).
 */
import { describe, expect, it } from 'vitest';
import { PlcAmlNames, PlcApcNames } from '@ecad/core';
import { proposeArticleImportMapping, readDxf, readXlsxFile } from '../src/index';
import { rolePath } from '../src/plc/amlNames';
import { readPlcAml } from '../src/plc/amlRead';
import { ApcRoles, role } from '../src/plc/apcNames';
import { readPlcAmlAny } from '../src/plc/apcRead';
import { buildXlsx, enc, inflateRaw } from './xlsxBuilder';

const Limit = 4_000;

function timed<T>(run: () => T): T {
  const start = performance.now();
  const result = run();
  const ms = performance.now() - start;
  expect(ms).toBeLessThan(Limit);
  return result;
}

const groups = (...pairs: (string | number)[]): string => pairs.map((v) => `${v}\n`).join('');
const section = (name: string, body: string): string =>
  `${groups(0, 'SECTION', 2, name)}${body}${groups(0, 'ENDSEC')}`;

describe('Laufzeit der Leser', { timeout: 120_000 }, () => {
  it('DXF: MTEXT mit 100 000 Richtungsgruppen', () => {
    const mtext =
      groups(0, 'MTEXT', 10, 0, 20, 0, 40, 2, 1, 'Text') +
      groups(21, 1).repeat(100_000) +
      groups(11, 0);
    const bytes = enc(section('ENTITIES', mtext) + groups(0, 'EOF'));
    const result = timed(() => readDxf(bytes));
    expect(result.ok && result.value.entities[0]).toMatchObject({ kind: 'text', rotation: 90 });
  });

  it('DXF: oft eingefügter Block mit ungültiger Abbildung zählt die Punkte trotzdem', () => {
    const polyline = groups(0, 'LWPOLYLINE') + groups(10, 1, 20, 1).repeat(20_000);
    const block = groups(0, 'BLOCK', 2, 'B', 10, 0, 20, 0) + polyline + groups(0, 'ENDBLK');
    const insert = groups(0, 'INSERT', 2, 'B', 41, '1e300', 70, 200, 71, 100);
    const bytes = enc(section('BLOCKS', block) + section('ENTITIES', insert) + groups(0, 'EOF'));
    const result = timed(() => readDxf(bytes));
    expect(result.ok ? 'ok' : result.error.params?.['reason']).toBe('dxfTooManyEntities');
  });

  it('AutomationML: viele Kanäle an einer Baugruppe mit sehr langem Kennzeichen', () => {
    const element = (name: string, roleName: string, body: string): string =>
      `<InternalElement Name="${name}">${body}<RoleRequirements RefBaseRoleClassPath="${rolePath(roleName)}"/></InternalElement>`;
    const channels = Array.from({ length: 5_000 }, (_, i) =>
      element(`c${String(i)}`, PlcAmlNames.roles.channel, ''),
    ).join('');
    const codes = `<Attribute Name="ProductCode"><Value>${'A'.repeat(2_000_000)}</Value></Attribute>`;
    const bytes = enc(
      `<CAEXFile xmlns="http://www.dke.de/CAEX" SchemaVersion="${PlcAmlNames.caexSchemaVersion}">` +
        `<InstanceHierarchy Name="${PlcAmlNames.instanceHierarchy}">` +
        element('m', PlcAmlNames.roles.module, codes + channels) +
        `</InstanceHierarchy><RoleClassLib Name="${PlcAmlNames.roleClassLib}">` +
        `<Version>${PlcAmlNames.roleClassLibVersion}</Version></RoleClassLib></CAEXFile>`,
    );
    const result = timed(() => readPlcAml(bytes));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]?.code).toBe('missingAttribute');
  });

  it('AR APC: viele Schnittstellen an einem Element mit sehr langer ID', () => {
    const interfaces = Array.from(
      { length: 20_000 },
      (_, i) => `<ExternalInterface Name="i${String(i)}"/>`,
    ).join('');
    const bytes = enc(
      `<CAEXFile SchemaVersion="${PlcApcNames.caexSchemaVersion}"><InstanceHierarchy Name="h">` +
        `<InternalElement Name="p" ID="${'a'.repeat(1_000_000)}">${interfaces}` +
        `<RoleRequirements RefBaseRoleClassPath="${role(ApcRoles.project)}"/></InternalElement>` +
        `</InstanceHierarchy></CAEXFile>`,
    );
    const result = timed(() => readPlcAmlAny(bytes));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]?.code).toBe('invalidValue');
  });

  it('XLSX: lange Ziffernfolgen, die keine Zahl sind', () => {
    const cell = `<c><v>${'1'.repeat(9_999)}x</v></c>`;
    const bytes = buildXlsx([{ name: 'A', rows: [] }], {
      deflate: false,
      sheetXmlOverride: (_, xml) =>
        xml.replace('<sheetData>', `<sheetData><row>${cell.repeat(100)}</row>`),
    });
    const result = timed(() => readXlsxFile(bytes, inflateRaw));
    expect(result.ok && result.value.sheets[0]?.rows[0]?.[99]?.kind).toBe('text');
  });

  it('Artikelimport: Spaltenköpfe mit vielen offenen Klammern', () => {
    const cell = { kind: 'text', value: '('.repeat(10_000) } as const;
    const sheet = { name: 'A', rows: [Array.from({ length: 200 }, () => cell)], columnCount: 200 };
    const mapping = timed(() => proposeArticleImportMapping(sheet, 'de'));
    expect(mapping.columns).toEqual({});
  });
});
