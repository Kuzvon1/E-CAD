import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  MacroFormat,
  MacroLimits,
  validateMacroFile,
  type Macro,
  type MacroFile,
} from '../../src/index';
import { TestConnectionGrid, TestLibraryId, testSymbols } from '../../src/test-support/index';
import { must } from '../helpers';

const uuid = (n: number): string => `0000aaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PAGE = uuid(1);

function smallMacro(): Macro {
  const base = { pageId: PAGE, z: 0 };
  return {
    id: uuid(100),
    name: 'Spule mit Text',
    description: '',
    category: 'Steuerung/Spulen',
    keywords: ['spule'],
    discipline: 'electrical',
    placeholders: [
      { key: 'name', kind: 'text', label: 'Name', defaultValue: 'Pumpe', bindings: [] },
      {
        key: 'section',
        kind: 'crossSection',
        label: 'Querschnitt',
        defaultValue: '1500',
        bindings: [{ field: 'wire.crossSection', objectId: uuid(12) }],
      },
    ],
    valueSets: [{ name: 'groß', values: { name: 'Lüfter', section: '2500' } }],
    content: {
      format: 'ecad-studio.clipboard',
      formatVersion: 1,
      sourceProjectId: '',
      anchor: { x: 4000, y: 4000 },
      objects: [
        {
          ...base,
          id: uuid(10),
          layerId: BuiltinIds.layers.symbols,
          kind: 'symbol',
          symbolId: uuid(20),
          deviceId: uuid(30),
          role: 'main',
          position: { x: 4000, y: 4000 },
          rotation: 0,
          mirrored: false,
          connectionNames: {},
          textPlacements: {},
        },
        {
          ...base,
          id: uuid(11),
          layerId: BuiltinIds.layers.text,
          kind: 'text',
          position: { x: 6000, y: 4000 },
          content: 'Antrieb {{name}} {{ kein Platzhalter }}',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: null,
        },
        {
          ...base,
          id: uuid(12),
          layerId: BuiltinIds.layers.wires,
          kind: 'wire',
          from: { type: 'free', point: { x: 4000, y: 2000 } },
          to: { type: 'connection', objectId: uuid(10), connectionId: 'c1' },
          vertices: [],
          routing: 'manual',
          attributes: {
            number: '',
            numberSource: 'none',
            crossSection: null,
            color: null,
          },
          stroke: { color: null, width: null, lineType: null },
          label: null,
        },
      ],
      devices: [
        {
          id: uuid(30),
          functionNodeId: null,
          locationNodeId: null,
          productCode: 'Q1',
          description: '{{name}}',
          properties: { note: 'x' },
        },
      ],
      projectSymbols: [
        {
          id: uuid(20),
          libraryId: TestLibraryId,
          libraryVersion: '1.0.0',
          connectionGrid: TestConnectionGrid,
          definition: testSymbols.coil,
        },
      ],
    },
  };
}

const file = (macro: unknown = smallMacro()): MacroFile =>
  ({ format: MacroFormat.id, formatVersion: 1, macro }) as MacroFile;

type Json = Record<string, unknown>;

/** Tiefe Kopie, die ein Test verändern darf. */
const mutable = (): Json => JSON.parse(JSON.stringify(file())) as Json;

/** Knoten am Pfad `a.0.b` (relativ zur Datei). */
function at(raw: Json, path: string): Json {
  let node: Json = raw;
  for (const key of path.split('.')) node = node[key] as Json;
  return node;
}

/** Setzt den Wert am Pfad (relativ zu `macro`). */
function set(raw: Json, path: string, value: unknown): void {
  const cut = path.lastIndexOf('.');
  const parent = cut < 0 ? at(raw, 'macro') : at(raw, `macro.${path.slice(0, cut)}`);
  parent[path.slice(cut + 1)] = value;
}

const many = <T>(length: number, item: (i: number) => T): T[] =>
  Array.from({ length }, (_, i) => item(i));

function reason(raw: unknown, mode: 'reject' | 'strip' = 'reject'): string {
  const r = validateMacroFile(raw, { unknownFields: mode });
  if (r.ok) return 'ok';
  expect(r.error.code).toBe('VALIDATION_FAILED');
  return String(r.error.params?.['reason']);
}

describe('validateMacroFile', () => {
  it('nimmt ein gültiges Makro an und lässt die Eingabe unverändert', () => {
    const raw = mutable();
    const before = JSON.stringify(raw);
    const r = must(validateMacroFile(raw, { unknownFields: 'reject' }));
    expect(r.strippedFields).toEqual([]);
    expect(JSON.stringify(raw)).toBe(before);
    expect(r.file.macro.name).toBe('Spule mit Text');
  });

  it('meldet neuere Versionen und fremde Formate', () => {
    expect(reason({ ...mutable(), formatVersion: 4 })).toBe('macroTooNew');
    expect(reason({ ...mutable(), formatVersion: 0 })).toBe('macroInvalid');
    expect(reason({ ...mutable(), format: 'other' })).toBe('macroInvalid');
    for (const raw of [null, 1, 'x', [], {}]) expect(reason(raw)).toBe('macroInvalid');
  });

  it('lehnt unbekannte Felder ab oder entfernt sie', () => {
    const raw = mutable();
    set(raw, 'extra', 1);
    set(raw, 'content.objects.1.extra', 2);
    expect(reason(raw)).toBe('macroInvalid');
    const r = must(validateMacroFile(raw, { unknownFields: 'strip' }));
    expect(r.strippedFields).toEqual(['macro.extra', 'macro.content.objects[1].extra']);
    expect('extra' in r.file.macro).toBe(false);
  });

  const broken: readonly (readonly [string, string, unknown, string?])[] = [
    ['leerer Name', 'name', ''],
    ['Name zu lang', 'name', 'x'.repeat(MacroLimits.nameMaxLength + 1)],
    ['Beschreibung zu lang', 'description', 'x'.repeat(MacroLimits.descriptionMaxLength + 1)],
    ['Ordner mit leerer Ebene', 'category', 'a//b'],
    ['ID mit Pfadteilen', 'id', '../../x'],
    [
      'zu viele Stichwörter',
      'keywords',
      many(MacroLimits.maxKeywords + 1, () => 'a'),
      'macroTooLarge',
    ],
    ['Stichwort zu lang', 'keywords', ['x'.repeat(MacroLimits.keywordMaxLength + 1)]],
    [
      'zu viele Platzhalter',
      'placeholders',
      many(MacroLimits.maxPlaceholders + 1, (i) => ({
        key: `k${String(i)}`,
        kind: 'text',
        label: '',
        defaultValue: '',
        bindings: [],
      })),
      'macroTooLarge',
    ],
    ['ungültiger Schlüssel', 'placeholders.0.key', 'A b'],
    ['doppelter Schlüssel', 'placeholders.1.key', 'name'],
    ['Beschriftung zu lang', 'placeholders.0.label', 'x'.repeat(MacroLimits.labelMaxLength + 1)],
    ['Wert zu lang', 'placeholders.0.defaultValue', 'x'.repeat(MacroLimits.valueMaxLength + 1)],
    ['Querschnitt keine Zahl', 'placeholders.1.defaultValue', '1,5'],
    ['Bindung an Text', 'placeholders.1.bindings.0.objectId', uuid(11)],
    ['Bindung falscher Art', 'placeholders.1.bindings.0.field', 'wire.color'],
    [
      'zu viele Bindungen',
      'placeholders.1.bindings',
      many(MacroLimits.maxBindingsPerPlaceholder + 1, () => ({})),
      'macroTooLarge',
    ],
    [
      'zu viele Wertesätze',
      'valueSets',
      many(MacroLimits.maxValueSets + 1, (i) => ({ name: String(i), values: {} })),
      'macroTooLarge',
    ],
    [
      'Wertesatz mit unbekanntem Schlüssel',
      'valueSets.0.values.other',
      'x',
      'macroUnknownPlaceholder',
    ],
    ['unbekannte Marke', 'content.objects.1.content', '{{leer}}', 'macroUnknownPlaceholder'],
    [
      'Marke eines Querschnitts',
      'content.devices.0.description',
      '{{section}}',
      'macroUnknownPlaceholder',
    ],
    ['fehlendes Symbol', 'content.projectSymbols', []],
    ['fehlendes Betriebsmittel', 'content.devices', []],
    ['fremde Seiten-ID', 'content.objects.1.pageId', uuid(2)],
    ['Quellprojekt gesetzt', 'content.sourceProjectId', 'p'],
    ['kein Objekt', 'content.objects', []],
    [
      'zu viele Objekte',
      'content.objects',
      many(MacroLimits.maxObjects + 1, () => ({})),
      'macroTooLarge',
    ],
    ['doppelte Objekt-ID', 'content.objects.2.id', uuid(11)],
    ['unbekannter Layer', 'content.objects.1.layerId', uuid(3)],
    ['Ortszuordnung', 'content.devices.0.locationNodeId', uuid(4)],
    ['Eintrag ist kein Objekt', 'content.stripEntries', [null]],
    ['Symbol auf falscher Seitenart', 'discipline', 'fluid'],
  ];
  for (const [name, path, value, expected] of broken) {
    it(`lehnt ab: ${name}`, () => {
      const raw = mutable();
      set(raw, path, value);
      expect(reason(raw)).toBe(expected ?? 'macroInvalid');
    });
  }

  it('lehnt __proto__ an jeder Stelle ab', () => {
    const text = JSON.stringify(file());
    for (const at of ['"macro":{', '"properties":{', '"values":{']) {
      const raw = JSON.parse(text.replace(at, `${at}"__proto__":{"a":1},`)) as unknown;
      expect(reason(raw)).toBe('macroInvalid');
      expect(reason(raw, 'strip')).toBe('macroInvalid');
    }
    expect(({} as Record<string, unknown>)['a']).toBeUndefined();
  });

  it('begrenzt Tiefe und Umfang', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(reason({ ...mutable(), macro: deep })).toBe('macroInvalid');
    const raw = mutable();
    set(raw, 'description', 'x'.repeat(MacroLimits.fileMaxBytes));
    expect(reason(raw)).toBe('macroTooLarge');
  });

  it('setzt Werte nur einmal ein', () => {
    const raw = mutable();
    set(raw, 'placeholders.0.defaultValue', '{{section}}');
    expect(reason(raw)).toBe('ok');
  });
});
