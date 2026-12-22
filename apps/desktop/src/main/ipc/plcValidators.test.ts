import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PlcExchangeModel } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { validatePlcExport, validatePlcImport } from './plcValidators';

const model: PlcExchangeModel = {
  stations: [
    {
      name: 'SPS1',
      controller: null,
      modules: [
        {
          designation: { functionCodes: ['A1'], locationCodes: ['S1'], productCode: 'A2' },
          rack: 0,
          slot: 2,
          channels: [
            {
              name: '0',
              signalType: 'digitalInput',
              address: { byte: 0, bit: 0 },
              tagName: 'Teil_erkannt',
              comment: '',
              signal: '24 V DC',
              terminals: ['1'],
            },
          ],
        },
      ],
    },
  ],
};

const fixtureModel = (): PlcExchangeModel =>
  JSON.parse(
    readFileSync(
      resolve(
        import.meta.dirname,
        '../../../../../packages/core/test/fixtures/m7/foerderband.plc-exchange.expected.json',
      ),
      'utf8',
    ),
  ) as PlcExchangeModel;

const aml = { format: 'aml', model, suggestedName: 'SPS_Test' };
const csv = {
  format: 'csv',
  model,
  suggestedName: 'SPS_Test',
  dialect: 'excelDe',
  language: 'de',
  addressStyle: 'german',
  info: { '=A1+S1-A2|0': { fieldDevices: '-B1', path: '/3.1' } },
};

describe('validatePlcExport', () => {
  it('nimmt AML- und CSV-Anfragen an', () => {
    expect(validatePlcExport(aml).ok).toBe(true);
    expect(validatePlcExport(csv).ok).toBe(true);
    expect(validatePlcImport(undefined).ok).toBe(true);
  });

  it('ersetzt einen unbrauchbaren Dateinamen durch plc', () => {
    for (const suggestedName of ['', '..\\x', 'a/b', 'x'.repeat(101)]) {
      const r = validatePlcExport({ ...aml, suggestedName });
      expect(r.ok && r.value.suggestedName).toBe('plc');
    }
  });

  const module = model.stations[0]?.modules[0];
  const broken: readonly (readonly [string, unknown])[] = [
    ['kein Objekt', 'x'],
    ['unbekanntes Format', { ...aml, format: 'xlsx' }],
    ['Zusatzfeld', { ...aml, path: 'C:/x.aml' }],
    ['CSV-Feld bei AML', { ...aml, dialect: 'excelDe' }],
    ['Name kein Text', { ...aml, suggestedName: 1 }],
    ['ohne Modell', { format: 'aml', suggestedName: 'x' }],
    ['Zusatzfeld im Modell', { ...aml, model: { ...model, extra: 1 } }],
    [
      'Baugruppe ohne Produktkennzeichen',
      {
        ...aml,
        model: {
          stations: [
            {
              name: 'S',
              controller: null,
              modules: [{ ...module, designation: { ...module?.designation, productCode: '' } }],
            },
          ],
        },
      },
    ],
    ['Dialekt', { ...csv, dialect: 'tab' }],
    ['Sprache', { ...csv, language: 'fr' }],
    ['Schreibweise', { ...csv, addressStyle: 'x' }],
    ['info fehlt', { ...csv, info: undefined }],
    ['info-Eintrag', { ...csv, info: { a: { fieldDevices: 1, path: '' } } }],
    ['info-Zusatzfeld', { ...csv, info: { a: { fieldDevices: '', path: '', x: '' } } }],
    ['info zu lang', { ...csv, info: { a: { fieldDevices: 'x'.repeat(10_001), path: '' } } }],
  ];
  it.each(broken)('lehnt ab: %s', (_name, payload) => {
    const r = validatePlcExport(payload);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });

  it('nimmt das Austauschmodell der Fixture an', () => {
    expect(validatePlcExport({ ...aml, model: fixtureModel() }).ok).toBe(true);
  });
});

describe('validatePlcExport: AR APC', () => {
  const apc = {
    projectName: 'Förderband',
    devices: [{ name: 'SPS1', controller: null, modules: [] }],
    subnets: [],
  };
  const request = { format: 'arApc', model: apc, suggestedName: 'SPS_Test' };

  it('nimmt eine gültige Anfrage an', () => {
    const r = validatePlcExport(request);
    expect(r.ok && r.value).toEqual(request);
    const renamed = validatePlcExport({ ...request, suggestedName: 'a/b' });
    expect(renamed.ok && renamed.value.suggestedName).toBe('plc');
  });

  it.each([
    ['unbekanntes Feld', { ...request, path: 'C:/x.aml' }],
    ['CSV-Feld', { ...request, dialect: 'excelDe' }],
    ['unbekanntes Feld im Modell', { ...request, model: { ...apc, extra: 1 } }],
    ['ungültiges Modell', { ...request, model: { ...apc, projectName: '' } }],
    ['Austauschmodell statt AR-APC-Modell', { ...request, model }],
    ['AR-APC-Modell im eigenen Profil', { ...request, format: 'aml' }],
    ['ohne Modell', { format: 'arApc', suggestedName: 'x' }],
  ] as const)('lehnt ab: %s', (_name, payload) => {
    const r = validatePlcExport(payload);
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });
});
