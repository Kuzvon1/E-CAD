import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlcApcModel, PlcExchangeModel } from '@ecad/core';
import { writePlcAml, writePlcApc } from '../src/index';
import { checkCaex } from './caexCheck';
import { foerderband, randomModel, spreadsheetModel } from './plcFixture';

/** M9 T2, Abnahme 5: Strukturprüfung der AML-Ausgabe (keine vollständige Schemavalidierung, ADR 0056). */

function aml(model: PlcExchangeModel): string {
  const result = writePlcAml(model, {
    fileName: 'a.aml',
    appVersion: '0.9.0',
    writtenAt: '2026-12-22T12:00:00+01:00',
  });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return new TextDecoder().decode(result.value);
}

describe('AML-Ausgabe besteht den Strukturprüfer', () => {
  it.each<[string, PlcExchangeModel]>([
    ['Förderband', foerderband],
    ['Tabellenkalkulation', spreadsheetModel],
    ['leer', { stations: [], networks: [] }],
    ...[1, 7, 4711, 20261222].map((s): [string, PlcExchangeModel] => [
      `Zufall ${s}`,
      randomModel(s),
    ]),
  ])('%s', (_name, model) => {
    expect(checkCaex(aml(model))).toEqual([]);
  });

  it('Golden-Datei aus M7', () => {
    const golden = readFileSync(new URL('./golden/plc-foerderband.aml', import.meta.url), 'utf8');
    expect(checkCaex(golden)).toEqual([]);
  });
});

describe('je Regel ein Negativfall', () => {
  const good = aml(foerderband);
  const ids = [...good.matchAll(/ ID="([^"]+)"/g)].map((m) => m[1] ?? '');
  const source = /\s*<SourceDocumentInformation [^>]*\/>/;

  it.each<[string, string | RegExp, string, RegExp]>([
    ['Namensraum', 'http://www.dke.de/CAEX', 'urn:x', /^namespace/],
    ['Wurzel', /CAEXFile/g, 'Datei', /^root/],
    [
      'unbekanntes Element',
      '<InstanceHierarchy ',
      '<Neu/><InstanceHierarchy ',
      /^unknownElement: Neu/,
    ],
    [
      'Kind nicht erlaubt',
      '<RoleClassLib ',
      '<Value/><RoleClassLib ',
      /^childNotAllowed: Value in CAEXFile/,
    ],
    [
      'Reihenfolge',
      /(\s*<SuperiorStandardVersion>[^\n]*)(\s*<SourceDocumentInformation [^\n]*)/,
      '$2$1',
      /^order: SuperiorStandardVersion/,
    ],
    [
      'Rolle vor Attribut',
      '</InternalElement>',
      '<Attribute Name="z"/></InternalElement>',
      /^order: Attribute/,
    ],
    ['zu häufig', /<Value>[^<]*<\/Value>/, '$&$&', /^tooMany: Value/],
    ['Kind fehlt', source, '', /^missingChild: SourceDocumentInformation/],
    [
      'Pflichtattribut',
      ' OriginID="ecad-studio"',
      '',
      /^missingAttribute: SourceDocumentInformation\.OriginID/,
    ],
    ['ID fehlt', / ID="[^"]+"/, '', /^missingAttribute: InternalElement\.ID/],
    ['FileName fehlt', ' FileName="a.aml"', '', /^missingAttribute: CAEXFile\.FileName/],
    ['unbekanntes Attribut', '<Value>', '<Value Unit="x">', /^unknownAttribute: Value\.Unit/],
    ['leerer Name', 'Name="PlcConfiguration"', 'Name=""', /^emptyName/],
    ['doppelter Attributname', 'Name="Slot"', 'Name="Rack"', /^duplicateName: Rack/],
    ['Schemaversion', 'SchemaVersion="3.0"', 'SchemaVersion="2.15"', /^schemaVersion/],
    ['Zeitpunkt', '2026-12-22T12:00:00+01:00', '22.12.2026', /^dateTime/],
    ['doppelter Alias', /\s*<ExternalReference [^>]*\/>/, '$&$&', /^duplicateAlias/],
    ['ID-Form', ids[0] ?? '', 'abc', /^idForm/],
    ['doppelte ID', ids[1] ?? '', ids[0] ?? '', /^duplicateId/],
    [
      'Rolle unbekannt',
      'RefBaseRoleClassPath="EcadStudioPlcRoleClassLib/Channel"',
      'RefBaseRoleClassPath="EcadStudioPlcRoleClassLib/Nix"',
      /^unresolvedRole/,
    ],
    [
      'Alias nicht erklärt',
      'RefBaseClassPath="AMLBase@',
      'RefBaseClassPath="Fremd@',
      /^unresolvedBase/,
    ],
    [
      'Text im Container',
      '<InstanceHierarchy Name="PlcConfiguration">',
      '$&Hallo',
      /^textNotAllowed: InstanceHierarchy/,
    ],
  ])('%s', (_name, search, replacement, expected) => {
    const bad = good.replace(search, replacement);
    expect(bad).not.toBe(good);
    expect(checkCaex(bad).some((e) => expected.test(e))).toBe(true);
  });
});

describe('CAEX 2.15 (AR APC, M9 T9a)', () => {
  const model = JSON.parse(
    readFileSync(
      new URL('../../core/test/fixtures/m9/apc/foerderband.plc-apc.expected.json', import.meta.url),
      'utf-8',
    ),
  ) as PlcApcModel;
  const written = writePlcApc(model, {
    fileName: 'a.aml',
    appVersion: '0.9.0',
    writtenAt: '2026-12-22T12:00:00+01:00',
  });
  const good = written.ok ? new TextDecoder().decode(written.value) : '';
  const ids = [...good.matchAll(/<ExternalInterface Name="[^"]*" ID="([^"]+)"/g)].map(
    (m) => m[1] ?? '',
  );

  it('die Ausgabe besteht den Prüfer', () => {
    expect(good).not.toBe('');
    expect(checkCaex(good)).toEqual([]);
  });

  it.each<[string, string | RegExp, string, RegExp]>([
    ['Schemaversion', 'SchemaVersion="2.15"', 'SchemaVersion="3.0"', /^schemaVersion/],
    [
      'Namensraum im Inneren',
      '<InstanceHierarchy ',
      '<InstanceHierarchy xmlns="urn:x" ',
      /^namespace/,
    ],
    [
      'Kopf hinter der Hierarchie',
      /(\s*<ExternalReference [^>]*\/>)([\s\S]*<\/InstanceHierarchy>)/,
      '$2$1',
      /^order: ExternalReference/,
    ],
    [
      'Schnittstelle vor Attribut',
      '</ExternalInterface>',
      '</ExternalInterface><Attribute Name="z"/>',
      /^order: Attribute/,
    ],
    ['zwei Rollen', /<RoleRequirements [^>]*\/>/, '$&$&', /^tooMany: RoleRequirements/],
    ['Kopfangabe fehlt', /<WriterID>[^<]*<\/WriterID>/, '', /^missingChild: WriterID/],
    [
      'Schnittstelle ohne ID',
      / ID="[^"]+" RefBaseClassPath/,
      ' RefBaseClassPath',
      /^missingAttribute: ExternalInterface\.ID/,
    ],
    ['doppelte ID', ids[1] ?? '', ids[0] ?? '', /^duplicateId/],
    [
      'Verweis mit Alias',
      'RefBaseRoleClassPath="',
      'RefBaseRoleClassPath="ARAPC@',
      /^unresolvedClass/,
    ],
    [
      'unbekannte Bibliothek',
      'RefBaseClassPath="CommunicationInterfaceClassLib/',
      'RefBaseClassPath="Nix/',
      /^unresolvedClass/,
    ],
    [
      'Verbindung ins Leere',
      /RefPartnerSideB="[^"]+"/,
      'RefPartnerSideB="nix:nix"',
      /^unresolvedPartner/,
    ],
    ['doppelter Schnittstellenname', 'Name="Quittieren"', 'Name="Teil_erkannt"', /^duplicateName/],
    ['unbekanntes Element', '<InstanceHierarchy ', '<Neu/><InstanceHierarchy ', /^unknownElement/],
  ])('%s', (_name, search, replacement, expected) => {
    const bad = good.replace(search, replacement);
    expect(bad).not.toBe(good);
    expect(checkCaex(bad).some((e) => expected.test(e))).toBe(true);
  });
});
