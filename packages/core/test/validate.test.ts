import { describe, expect, it } from 'vitest';
import type { PageObject } from '../src/index';
import {
  BuiltinIds,
  PageObjectKinds,
  defaultTitleBlockDefinition,
  defaultTitleBlockTemplate,
  validateLayer,
  validatePage,
  validatePageObject,
  validateProperty,
  validateSettings,
  validateStructureNode,
  validateTitleBlockDefinition,
  validateTitleBlockTemplate,
  DefaultProjectSettings,
} from '../src/index';
import {
  buildGoldenDeviceDocument,
  buildGoldenWiringDocument,
  buildGoldenTerminalCableDocument,
  buildGoldenCabinetDocument,
  buildGoldenDocument,
} from '../src/test-support/index';
import { def } from './helpers';

type Path = readonly (string | number)[];

/** Ersetzt (oder entfernt bei `undefined`) den Wert an `path` unveränderlich. */
function setAt(value: unknown, path: Path, replacement: unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return replacement;
  if (Array.isArray(value)) {
    const copy = value.slice() as unknown[];
    copy[head as number] = setAt(copy[head as number], rest, replacement);
    return copy;
  }
  const rec = { ...(value as Record<string, unknown>) };
  if (rest.length === 0 && replacement === undefined) {
    return Object.fromEntries(Object.entries(rec).filter(([k]) => k !== head));
  }
  rec[head as string] = setAt(rec[head as string], rest, replacement);
  return rec;
}

interface Bad {
  readonly path: Path;
  readonly value: unknown;
  readonly reason: string;
}

function expectInvalid(
  validate: (v: unknown) => {
    ok: boolean;
    error?: { code: string; params?: Record<string, unknown> };
  },
  valid: unknown,
  cases: readonly Bad[],
): void {
  expect(validate(valid).ok).toBe(true);
  for (const c of cases) {
    const r = validate(setAt(valid, c.path, c.value));
    expect(r.ok, `${c.path.join('.')} = ${JSON.stringify(c.value)}`).toBe(false);
    expect(r.error?.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(r.error?.params?.['reason'], c.path.join('.')).toBe(c.reason);
  }
}

const golden = buildGoldenDocument();
const objectOf = (kind: string): PageObject => {
  const o = golden.pageObjects.find((x) => x.kind === kind);
  if (o === undefined) throw new Error(`no ${kind}`);
  return o;
};

const strokeBad = (p: string): Bad[] => [
  { path: [p, 'color'], value: '#FFF', reason: 'invalidColor' },
  { path: [p, 'color'], value: 'red', reason: 'invalidColor' },
  { path: [p, 'width'], value: 0, reason: 'outOfRange' },
  { path: [p, 'width'], value: 1001, reason: 'outOfRange' },
  { path: [p, 'width'], value: 2.5, reason: 'notInteger' },
  { path: [p, 'lineType'], value: 'wavy', reason: 'invalidEnum' },
];
const pointBad = (p: string): Bad[] => [
  { path: [p, 'x'], value: 1.5, reason: 'notInteger' },
  { path: [p, 'y'], value: 10_000_001, reason: 'outOfRange' },
  { path: [p, 'x'], value: -10_000_001, reason: 'outOfRange' },
  { path: [p, 'y'], value: Number.NaN, reason: 'notInteger' },
  { path: [p, 'x'], value: '5', reason: 'notInteger' },
];
const baseBad: Bad[] = [
  { path: ['id'], value: 'nicht-uuid', reason: 'invalidId' },
  { path: ['pageId'], value: null, reason: 'invalidId' },
  { path: ['layerId'], value: 'ABC', reason: 'invalidId' },
  { path: ['z'], value: 1.5, reason: 'notInteger' },
  { path: ['extra'], value: 1, reason: 'unknownField' },
  { path: ['kind'], value: 'blob', reason: 'invalidEnum' },
];

describe('Validatoren: Seitenobjekte', () => {
  it('jedes Objekt des Golden-Dokuments ist gültig', () => {
    for (const o of golden.pageObjects) expect(validatePageObject(o).ok).toBe(true);
  });

  it('Golden-Dokument deckt alle Objektarten ab', () => {
    const all = [
      ...golden.pageObjects,
      ...buildGoldenDeviceDocument().pageObjects,
      ...buildGoldenWiringDocument().pageObjects,
      ...buildGoldenTerminalCableDocument().pageObjects,
      ...buildGoldenCabinetDocument().pageObjects,
    ];
    // Bilder (M15) deckt images.test.ts ab; die Golden-Dokumente bleiben unverändert.
    for (const k of PageObjectKinds.filter((k) => k !== 'image'))
      expect(all.some((o) => o.kind === k)).toBe(true);
  });

  it('line', () => {
    expectInvalid(validatePageObject, objectOf('line'), [
      ...baseBad,
      ...pointBad('start'),
      ...pointBad('end'),
      ...strokeBad('stroke'),
      { path: ['start'], value: undefined, reason: 'missingField' },
    ]);
  });

  it('polyline', () => {
    const open = def(golden.pageObjects.find((o) => o.kind === 'polyline' && !o.closed));
    expectInvalid(validatePageObject, open, [
      ...baseBad,
      ...strokeBad('stroke'),
      { path: ['points'], value: [{ x: 0, y: 0 }], reason: 'tooFewPoints' },
      { path: ['points'], value: 'x', reason: 'notArray' },
      { path: ['points', 1, 'x'], value: 0.5, reason: 'notInteger' },
      { path: ['closed'], value: 'ja', reason: 'notBoolean' },
      { path: ['fill'], value: '#cce5ff', reason: 'fillRequiresClosed' },
    ]);
    const closed = def(golden.pageObjects.find((o) => o.kind === 'polyline' && o.closed));
    expectInvalid(validatePageObject, closed, [
      { path: ['fill'], value: '#CCE5FF', reason: 'invalidColor' },
    ]);
    const many = Array.from({ length: 10_001 }, (_, i) => ({ x: i, y: 0 }));
    expect(validatePageObject({ ...open, points: many }).ok).toBe(false);
  });

  it('rectangle', () => {
    expectInvalid(validatePageObject, objectOf('rectangle'), [
      ...baseBad,
      ...pointBad('origin'),
      ...strokeBad('stroke'),
      { path: ['width'], value: 0, reason: 'outOfRange' },
      { path: ['height'], value: -5, reason: 'outOfRange' },
      { path: ['width'], value: 1.5, reason: 'notInteger' },
      { path: ['width'], value: 10_000_000, reason: 'outOfRange' },
      { path: ['fill'], value: '#12', reason: 'invalidColor' },
    ]);
  });

  it('circle', () => {
    expectInvalid(validatePageObject, objectOf('circle'), [
      ...baseBad,
      ...pointBad('center'),
      ...strokeBad('stroke'),
      { path: ['radius'], value: 0, reason: 'outOfRange' },
      { path: ['radius'], value: 0.5, reason: 'notInteger' },
      { path: ['fill'], value: 'blau', reason: 'invalidColor' },
    ]);
  });

  it('arc', () => {
    expectInvalid(validatePageObject, objectOf('arc'), [
      ...baseBad,
      ...pointBad('center'),
      ...strokeBad('stroke'),
      { path: ['radius'], value: -1, reason: 'outOfRange' },
      { path: ['startAngle'], value: 360_000, reason: 'outOfRange' },
      { path: ['startAngle'], value: -1, reason: 'outOfRange' },
      { path: ['startAngle'], value: 1.5, reason: 'notInteger' },
      { path: ['sweepAngle'], value: 0, reason: 'zeroSweep' },
      { path: ['sweepAngle'], value: 360_000, reason: 'outOfRange' },
      { path: ['sweepAngle'], value: -360_000, reason: 'outOfRange' },
    ]);
  });

  it('text', () => {
    expectInvalid(validatePageObject, objectOf('text'), [
      ...baseBad,
      ...pointBad('position'),
      { path: ['content'], value: '', reason: 'tooShort' },
      { path: ['content'], value: 'x'.repeat(2001), reason: 'tooLong' },
      { path: ['content'], value: 5, reason: 'notString' },
      { path: ['height'], value: 49, reason: 'outOfRange' },
      { path: ['height'], value: 10_001, reason: 'outOfRange' },
      { path: ['height'], value: 350.5, reason: 'notInteger' },
      { path: ['rotation'], value: 360_000, reason: 'outOfRange' },
      { path: ['rotation'], value: -90_000, reason: 'outOfRange' },
      { path: ['hAlign'], value: 'justify', reason: 'invalidEnum' },
      { path: ['vAlign'], value: 'center', reason: 'invalidEnum' },
      { path: ['font'], value: 'Arial', reason: 'invalidEnum' },
      { path: ['color'], value: '#GGGGGG', reason: 'invalidColor' },
    ]);
  });

  it('dimension', () => {
    expectInvalid(validatePageObject, objectOf('dimension'), [
      ...baseBad,
      ...pointBad('start'),
      ...pointBad('end'),
      ...strokeBad('stroke'),
      { path: ['orientation'], value: 'diagonal', reason: 'invalidEnum' },
      { path: ['offset'], value: 1.5, reason: 'notInteger' },
      { path: ['decimals'], value: 3, reason: 'outOfRange' },
      { path: ['decimals'], value: -1, reason: 'outOfRange' },
      { path: ['textOverride'], value: 'x'.repeat(201), reason: 'tooLong' },
      { path: ['textOverride'], value: 5, reason: 'notString' },
      { path: ['textHeight'], value: 10, reason: 'outOfRange' },
    ]);
  });

  it('kein Objekt: Null/Array/Primitiv', () => {
    for (const v of [null, 5, 'x', [], undefined]) {
      expect(validatePageObject(v).ok).toBe(false);
    }
  });
});

describe('Validatoren: weitere Entitäten', () => {
  it('Einstellungen', () => {
    expectInvalid(validateSettings, DefaultProjectSettings, [
      { path: ['designationStyle'], value: 'x', reason: 'invalidEnum' },
      { path: ['defaultPageFormat'], value: 'A5', reason: 'invalidEnum' },
      { path: ['defaultPageOrientation'], value: 'square', reason: 'invalidEnum' },
      { path: ['defaultTemplateId'], value: 'nope', reason: 'invalidId' },
      { path: ['gridSize'], value: 9, reason: 'outOfRange' },
      { path: ['gridSize'], value: 5001, reason: 'outOfRange' },
      { path: ['gridSize'], value: 2.5, reason: 'notInteger' },
      { path: ['defaultTextHeight'], value: 0, reason: 'outOfRange' },
      { path: ['x'], value: 1, reason: 'unknownField' },
    ]);
  });

  it('Eigenschaften', () => {
    expectInvalid(validateProperty, { key: 'customer', value: 'A' }, [
      { path: ['key'], value: '1abc', reason: 'invalidKey' },
      { path: ['key'], value: '', reason: 'tooShort' },
      { path: ['key'], value: 'a'.repeat(41), reason: 'tooLong' },
      { path: ['value'], value: 'x'.repeat(1001), reason: 'tooLong' },
      { path: ['value'], value: 1, reason: 'notString' },
    ]);
  });

  it('Strukturknoten', () => {
    const node = golden.structureNodes[0];
    expectInvalid(validateStructureNode, node, [
      { path: ['aspect'], value: 'product', reason: 'invalidEnum' },
      { path: ['code'], value: 'a1', reason: 'invalidCode' },
      { path: ['code'], value: 'A-1', reason: 'invalidCode' },
      { path: ['code'], value: '', reason: 'tooShort' },
      { path: ['code'], value: 'A'.repeat(17), reason: 'tooLong' },
      { path: ['description'], value: 'x'.repeat(201), reason: 'tooLong' },
      { path: ['parentId'], value: node?.id, reason: 'selfReference' },
      { path: ['sortOrder'], value: 1.5, reason: 'notInteger' },
    ]);
  });

  it('Layer', () => {
    const layer = golden.layers.find((l) => l.builtinKey === null);
    expectInvalid(validateLayer, layer, [
      { path: ['name'], value: 'x'.repeat(101), reason: 'tooLong' },
      { path: ['color'], value: '#C00000', reason: 'invalidColor' },
      { path: ['lineWidth'], value: 0, reason: 'outOfRange' },
      { path: ['lineType'], value: 'x', reason: 'invalidEnum' },
      { path: ['visible'], value: 1, reason: 'notBoolean' },
      { path: ['locked'], value: null, reason: 'notBoolean' },
      { path: ['printable'], value: 'true', reason: 'notBoolean' },
      { path: ['builtinKey'], value: 'frame', reason: 'builtinIdMismatch' },
      { path: ['builtinKey'], value: 'zzz', reason: 'invalidEnum' },
    ]);
  });

  it('Seite', () => {
    const page = golden.pages[0];
    expectInvalid(validatePage, page, [
      { path: ['kind'], value: 'report', reason: 'invalidEnum' },
      { path: ['number'], value: 0, reason: 'outOfRange' },
      { path: ['number'], value: 100_000, reason: 'outOfRange' },
      { path: ['number'], value: 1.5, reason: 'notInteger' },
      { path: ['title'], value: 'x'.repeat(201), reason: 'tooLong' },
      { path: ['format'], value: 'A5', reason: 'invalidEnum' },
      { path: ['orientation'], value: 'diag', reason: 'invalidEnum' },
      { path: ['templateId'], value: 'x', reason: 'invalidId' },
      { path: ['gridSize'], value: 5, reason: 'outOfRange' },
      { path: ['functionNodeId'], value: 7, reason: 'invalidId' },
      { path: ['fieldValues'], value: { '1x': 'a' }, reason: 'invalidKey' },
      { path: ['fieldValues'], value: { a: 'x'.repeat(501) }, reason: 'tooLong' },
      { path: ['fieldValues'], value: { a: 5 }, reason: 'notString' },
      { path: ['fieldValues'], value: [], reason: 'notObject' },
    ]);
    const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${String(i)}`, 'v']));
    expect(validatePage({ ...page, fieldValues: many }).ok).toBe(false);
  });

  it('Schriftfeld-Vorlage: Standardvorlage gültig, Fehler je Feld', () => {
    expect(validateTitleBlockTemplate(defaultTitleBlockTemplate).ok).toBe(true);
    expect(defaultTitleBlockTemplate.id).toBe(BuiltinIds.defaultTitleBlockTemplate);
    expectInvalid(validateTitleBlockDefinition, defaultTitleBlockDefinition, [
      { path: ['format'], value: 'andere', reason: 'invalidFormat' },
      { path: ['formatVersion'], value: 2, reason: 'outOfRange' },
      { path: ['frame', 'margins', 'left'], value: -1, reason: 'outOfRange' },
      { path: ['frame', 'lineWidth'], value: 0, reason: 'outOfRange' },
      { path: ['frame', 'zones', 'targetSize'], value: 10, reason: 'outOfRange' },
      { path: ['titleBlock', 'width'], value: 0, reason: 'outOfRange' },
      { path: ['titleBlock', 'graphics', 0, 'kind'], value: 'blob', reason: 'invalidEnum' },
      { path: ['titleBlock', 'graphics'], value: 'x', reason: 'notArray' },
      { path: ['titleBlock', 'fields', 0, 'hAlign'], value: 'x', reason: 'invalidEnum' },
      { path: ['titleBlock', 'fields', 0, 'source'], value: '', reason: 'tooShort' },
    ]);
    // Ränder müssen auf A4 hoch mindestens 50 mm Innenmaß lassen (kein Layout-Fehler später)
    const wide = setAt(defaultTitleBlockDefinition, ['frame', 'margins'], {
      left: 15_000,
      right: 10_000,
      top: 500,
      bottom: 500,
    });
    const r = validateTitleBlockDefinition(wide);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['reason']).toBe('outOfRange');
    const edge = setAt(defaultTitleBlockDefinition, ['frame', 'margins'], {
      left: 8_000,
      right: 8_000,
      top: 500,
      bottom: 500,
    });
    const edgeZones = setAt(edge, ['frame', 'zones', 'stripWidth'], 0);
    expect(validateTitleBlockDefinition(edgeZones).ok).toBe(true);
    const strips = setAt(edge, ['frame', 'zones', 'stripWidth'], 1_000);
    expect(validateTitleBlockDefinition(strips).ok).toBe(false);
    // doppelte Feldschlüssel
    const f0 = defaultTitleBlockDefinition.titleBlock.fields[0];
    const dup = setAt(defaultTitleBlockDefinition, ['titleBlock', 'fields'], [f0, f0]);
    expect(validateTitleBlockDefinition(dup).ok).toBe(false);
    // unbekannte Quelle ist erlaubt (Feld bleibt leer)
    const unknownSource = setAt(
      defaultTitleBlockDefinition,
      ['titleBlock', 'fields', 0, 'source'],
      'foo.bar',
    );
    expect(validateTitleBlockDefinition(unknownSource).ok).toBe(true);
    // zu viele Grafiken
    const g = defaultTitleBlockDefinition.titleBlock.graphics[0];
    const tooMany = setAt(
      defaultTitleBlockDefinition,
      ['titleBlock', 'graphics'],
      Array.from({ length: 2001 }, () => g),
    );
    expect(validateTitleBlockDefinition(tooMany).ok).toBe(false);
    // Vorlagen-Entität
    expectInvalid(validateTitleBlockTemplate, defaultTitleBlockTemplate, [
      { path: ['name'], value: '', reason: 'tooShort' },
      { path: ['name'], value: 'x'.repeat(101), reason: 'tooLong' },
      { path: ['id'], value: '11111111-1111-4111-8111-111111111111', reason: 'builtinIdMismatch' },
    ]);
  });
});
