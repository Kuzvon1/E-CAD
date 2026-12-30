import { getBuiltinReportTemplate } from '@ecad/reports';
import {
  ReportTemplateFileFormat,
  ReportTemplateFileVersion,
  type ArticleData,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { articleRequestValidators as v, validateDatasheetRequest } from './articleValidators';

const failed = { ok: false, error: { code: 'VALIDATION_FAILED' } };

const article: ArticleData = {
  manufacturer: 'Beispiel AG',
  orderNumber: 'A-1',
  typeDesignation: 'T',
  description: 'D',
  category: 'Schütze',
  unit: 'piece',
  price: { amount: 125_000, currency: 'EUR' },
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: 'https://example.com/a.pdf',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
};

describe('article-library:search', () => {
  it('akzeptiert gültige Anfragen, lehnt Zusatzfelder und Grenzverletzungen ab', () => {
    const ok = { text: 'Schütz', offset: 0, limit: 50 };
    expect(v['article-library:search'](ok)).toEqual({ ok: true, value: ok });
    expect(v['article-library:search']({ ...ok, eclassPrefix: '27-37' })).toMatchObject({
      ok: true,
    });
    expect(v['article-library:search']({ ...ok, x: 1 })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, limit: 501 })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, limit: 0 })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, offset: -1 })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, offset: 1.5 })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, text: 'x'.repeat(201) })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, eclassPrefix: "27'; --" })).toMatchObject(failed);
    expect(v['article-library:search']({ ...ok, manufacturer: 5 })).toMatchObject(failed);
    expect(v['article-library:search'](null)).toMatchObject(failed);
    expect(v['article-library:search']({ text: 'a', limit: 5 })).toMatchObject(failed);
  });
});

describe('Schlüssellisten', () => {
  it('get-by-keys und delete: strikt, normalisiert, begrenzt', () => {
    const ok = { keys: [{ manufacturer: '  Beispiel   AG ', orderNumber: 'A-1' }] };
    expect(v['article-library:get-by-keys'](ok)).toEqual({
      ok: true,
      value: { keys: [{ manufacturer: 'Beispiel AG', orderNumber: 'A-1' }] },
    });
    expect(v['article-library:delete'](ok)).toMatchObject({ ok: true });
    expect(
      v['article-library:delete']({ keys: [{ manufacturer: 'a', orderNumber: 'b', x: 1 }] }),
    ).toMatchObject(failed);
    expect(
      v['article-library:delete']({ keys: [{ manufacturer: ' ', orderNumber: 'b' }] }),
    ).toMatchObject(failed);
    expect(v['article-library:delete']({ keys: 'x' })).toMatchObject(failed);
    expect(v['article-library:delete']({ keys: [], x: 1 })).toMatchObject(failed);
    const many = Array.from({ length: 2_001 }, (_, i) => ({
      manufacturer: 'm',
      orderNumber: String(i),
    }));
    expect(v['article-library:delete']({ keys: many })).toMatchObject(failed);
  });
});

describe('Funktionen am Artikel (M14)', () => {
  it('upsert reicht fehlende, leere und gefüllte Angaben unverändert durch', () => {
    const coil = { kind: 'coil', contactKind: null, circuit: null, poles: [['A1', 'A2']] };
    for (const functions of [undefined, [], [coil]]) {
      const r = v['article-library:upsert']({
        records: [{ ...article, functions }],
        mode: 'addNew',
      });
      const record = r.ok ? r.value.records[0] : undefined;
      expect(record?.functions).toEqual(functions);
      expect('functions' in (record ?? {})).toBe(functions !== undefined);
    }
    const bad = { ...article, functions: [{ ...coil, poles: [['A;1', 'A2']] }] };
    expect(v['article-library:upsert']({ records: [bad], mode: 'addNew' })).toMatchObject(failed);
  });

  const contact = {
    objectId: 'o1',
    poleIndex: 0,
    connectionIds: ['a', 'b'],
    kind: 'contactNO',
    contactKind: 'NO',
    circuit: 'auxiliary',
    contactClass: 'standard',
    names: ['13', '14'],
  };
  const spool = {
    ...contact,
    objectId: 'o2',
    kind: 'coil',
    contactKind: null,
    circuit: null,
    contactClass: null,
    names: ['A1', ''],
  };

  it('suggest nimmt gezeichnete Pole unverändert an', () => {
    const request = { required: [contact, { ...contact, poleIndex: 1 }, spool] };
    expect(v['article-library:suggest'](request)).toEqual({ ok: true, value: request });
    expect(v['article-library:suggest']({ required: [] })).toMatchObject({ ok: true });
  });

  it.each([
    ['kein Objekt', null],
    ['Liste fehlt', {}],
    ['Zusatzfeld', { required: [], x: 1 }],
    ['Zusatzfeld am Pol', { required: [{ ...contact, path: 'x' }] }],
    ['Lücke in der Liste', { required: Array<unknown>(1) }],
    ['doppelter Pol', { required: [contact, contact] }],
    ['unbekannte Funktionsart', { required: [{ ...contact, kind: '__proto__' }] }],
    ['unbekannte Kontaktart', { required: [{ ...contact, contactKind: 'XX' }] }],
    ['unbekannte Klasse', { required: [{ ...contact, contactClass: 'toString' }] }],
    ['Kontakt ohne Stromkreis', { required: [{ ...contact, circuit: null }] }],
    ['Spule mit Stromkreis', { required: [{ ...spool, circuit: 'main' }] }],
    ['Namen fehlen', { required: [{ ...contact, names: ['13'] }] }],
    ['Name zu lang', { required: [{ ...contact, names: ['13', 'x'.repeat(17)] }] }],
    ['Name kein Text', { required: [{ ...contact, names: ['13', 14] }] }],
    ['Wechsler mit zwei Namen', { required: [{ ...contact, contactKind: 'CO' }] }],
    ['Anschluss-ID ungültig', { required: [{ ...contact, connectionIds: ['a', "b'"] }] }],
    ['Pol negativ', { required: [{ ...contact, poleIndex: -1 }] }],
    [
      'zu viele',
      {
        required: Array.from({ length: 1_001 }, (_, i) => ({
          ...contact,
          objectId: `o${String(i)}`,
        })),
      },
    ],
  ])('suggest lehnt ab: %s', (_name, payload) => {
    expect(v['article-library:suggest'](payload)).toMatchObject(failed);
  });
});

describe('article-library:upsert', () => {
  it('prüft jeden Datensatz mit core und lehnt Stamm-Metadaten ab', () => {
    expect(v['article-library:upsert']({ records: [article], mode: 'addNew' })).toMatchObject({
      ok: true,
    });
    expect(
      v['article-library:upsert']({ records: [{ ...article, libraryId: 'x' }], mode: 'addNew' }),
    ).toMatchObject(failed);
    expect(
      v['article-library:upsert']({ records: [{ ...article, orderNumber: '' }], mode: 'addNew' }),
    ).toMatchObject(failed);
    expect(
      v['article-library:upsert']({
        records: [{ ...article, datasheetUrl: 'javascript:alert(1)' }],
        mode: 'addNew',
      }),
    ).toMatchObject(failed);
    expect(v['article-library:upsert']({ records: [article], mode: 'replaceAll' })).toMatchObject(
      failed,
    );
    expect(v['article-library:upsert']({ records: [article], mode: 'addNew', x: 1 })).toMatchObject(
      failed,
    );
    expect(v['article-library:upsert']({ records: 'x', mode: 'addNew' })).toMatchObject(failed);
  });
});

describe('Datenblatt-Link', () => {
  it('nur http/https ohne Benutzerdaten', () => {
    expect(validateDatasheetRequest({ url: 'https://example.com/a.pdf' })).toEqual({
      ok: true,
      value: { url: 'https://example.com/a.pdf' },
    });
    expect(validateDatasheetRequest({ url: 'HTTP://example.com' })).toEqual({
      ok: true,
      value: { url: 'http://example.com' },
    });
    for (const url of [
      'javascript:alert(1)',
      'file:///C:/Windows/system32/calc.exe',
      'data:text/html,<script>1</script>',
      'ftp://example.com/x',
      'https://user:pw@example.com/',
      'https://@example.com/',
      'https:///nohost',
      '//example.com',
      'example.com',
      '',
      ' https://example.com',
      'https://exa mple.com',
      `https://example.com/${'a'.repeat(2_100)}`,
    ]) {
      expect(validateDatasheetRequest({ url })).toMatchObject(failed);
    }
    expect(validateDatasheetRequest({ url: 'https://example.com', x: 1 })).toMatchObject(failed);
    expect(validateDatasheetRequest({ url: 5 })).toMatchObject(failed);
  });
});

describe('Import-Kanäle', () => {
  const token = '00000000-0000-4000-8000-000000000001';
  it('Token streng, Zuordnung über io geprüft', () => {
    expect(v['article-library:import-discard']({ token })).toEqual({ ok: true, value: { token } });
    expect(v['article-library:import-discard']({ token: '../../etc' })).toMatchObject(failed);
    expect(
      v['article-library:import-preview']({ token, mapping: { sheetIndex: 0 } }),
    ).toMatchObject(failed);
    expect(v['article-library:import-apply']({ token: 'x', mapping: {} })).toMatchObject(failed);
    expect(v['article-library:import-open']({ path: 'C:/x' })).toMatchObject(failed);
    expect(v['article-library:import-open'](undefined)).toMatchObject({ ok: true });
  });
});

describe('Stamm wählen, Einstellungen', () => {
  it('choose und CSV-Dialekt', () => {
    expect(v['article-library:choose']({ mode: 'open' })).toMatchObject({ ok: true });
    expect(v['article-library:choose']({ mode: 'open', path: 'C:/x' })).toMatchObject(failed);
    expect(v['article-library:choose']({ mode: 'delete' })).toMatchObject(failed);
    expect(v['settings:set-csv-dialect']({ csvDialect: 'rfc4180' })).toMatchObject({ ok: true });
    expect(v['settings:set-csv-dialect']({ csvDialect: 'tsv' })).toMatchObject(failed);
    expect(v['settings:set-csv-dialect']({ csvDialect: 'excelDe', x: 1 })).toMatchObject(failed);
    expect(v['article-library:info']({})).toMatchObject({ ok: true });
    expect(v['article-library:info']({ x: 1 })).toMatchObject(failed);
  });
});

describe('report-template:export', () => {
  const file = {
    format: ReportTemplateFileFormat,
    version: ReportTemplateFileVersion,
    name: 'Meine Liste',
    description: '',
    template: getBuiltinReportTemplate('terminalPlan', 'de'),
  };
  it('prüft Datei und Namensvorschlag', () => {
    const good = v['report-template:export']({ file, suggestedName: 'Meine Liste' });
    expect(good).toMatchObject({ ok: true });
    expect(v['report-template:export']({ file, suggestedName: '../x' })).toMatchObject(failed);
    expect(v['report-template:export']({ file, suggestedName: '' })).toMatchObject(failed);
    expect(
      v['report-template:export']({ file: { ...file, x: 1 }, suggestedName: 'a' }),
    ).toMatchObject(failed);
    expect(
      v['report-template:export']({ file: { ...file, version: 99 }, suggestedName: 'a' }),
    ).toMatchObject(failed);
    expect(v['report-template:export']({ file, suggestedName: 'a', x: 1 })).toMatchObject(failed);
    expect(v['report-template:import']({ x: 1 })).toMatchObject(failed);
  });
});
