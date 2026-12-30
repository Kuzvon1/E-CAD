import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, LineObject, ProjectJsonContent, ProjectJsonFile } from '@ecad/core';
import {
  ProjectJsonDataKeys,
  ProjectJsonLimits,
  BuiltinIds,
  createDocumentState,
  toDocumentSnapshot,
} from '@ecad/core';
import * as support from '@ecad/core/test-support';
import { encodeUtf8 } from '../src/bytes';
import { readProjectJson, upgradeProjectContent, writeProjectJson } from '../src/projectJson';
import { formatJson } from '../src/projectJson/format';
import { goldenDir } from './helpers';

const goldenRoot = join(goldenDir, 'projectJson', 'schaltschrank.ecadjson');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';
const QualityKeys = ['customRules', 'ruleExceptions', 'revisions', 'translations'] as const;

/** Wie ein geladenes Projekt: ohne Sitzung, Listen nach ID. */
function normalize(snapshot: DocumentSnapshot): DocumentSnapshot {
  const state = createDocumentState(snapshot);
  if (!state.ok) throw new Error(JSON.stringify(state.error));
  return toDocumentSnapshot(state.value, '', 0);
}

const content = (snapshot: DocumentSnapshot): ProjectJsonContent => ({
  name: 'Schaltschrank S1',
  description: 'Beispiel\nzweite Zeile',
  snapshot: normalize(snapshot),
});

const cabinet = content(support.buildGoldenCabinetDocument());

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fixture');
  return value;
}

function write(c: ProjectJsonContent): readonly ProjectJsonFile[] {
  const result = writeProjectJson(c);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function read(files: readonly ProjectJsonFile[]): ProjectJsonContent {
  const result = readProjectJson(files);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const text = (file: ProjectJsonFile): string => new TextDecoder().decode(file.bytes);
const asMap = (files: readonly ProjectJsonFile[]) => new Map(files.map((f) => [f.path, text(f)]));

/** Alle Arrays umgedreht, alle Schlüssel in umgekehrter Reihenfolge eingefügt. */
function shuffled(value: unknown, topLevel: boolean): unknown {
  if (Array.isArray(value)) {
    const items = value.map((v) => shuffled(v, false));
    // Nur die Listen des Schnappschusses sind ungeordnet; Listen in Entitäten haben eine Reihenfolge.
    return topLevel ? items.reverse() : items;
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([k, v]) => [k, shuffled(v, topLevel && Array.isArray(v))]),
  );
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

describe('JSON-Ordner: Golden und Determinismus (Abnahme 3)', () => {
  it('Beispielschrank entspricht dem Golden-Ordner bytegleich', () => {
    const files = write(cabinet);
    if (update) {
      rmSync(goldenRoot, { recursive: true, force: true });
      for (const f of files) {
        const target = join(goldenRoot, f.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, f.bytes);
      }
      return;
    }
    expect(existsSync(goldenRoot), 'ECAD_UPDATE_GOLDEN=1').toBe(true);
    expect(listFiles(goldenRoot).sort()).toEqual(files.map((f) => f.path).sort());
    for (const f of files) {
      expect(text(f), f.path).toBe(readFileSync(join(goldenRoot, f.path), 'utf8'));
    }
  });

  it('Aufbau: Dateien nach Pfad, je Entitätsart eine, je Seite eine, Kopf zuerst', () => {
    const files = write(cabinet);
    const paths = files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths.filter((p) => p.startsWith('data/'))).toHaveLength(ProjectJsonDataKeys.length);
    expect(paths.filter((p) => p.startsWith('pages/'))).toHaveLength(cabinet.snapshot.pages.length);
    for (const p of paths.filter((x) => x.startsWith('pages/'))) {
      expect(p).toMatch(/^pages\/([A-Z0-9]+_)*\d{3}_[0-9a-f-]+\.json$/);
    }
    const header = text(must(files.find((f) => f.path === 'project.json')));
    expect(header).toMatch(
      /^\{\n {2}"format": "ecad-studio.project-json",\n {2}"formatVersion": 1,\n {2}"documentVersion": 13,\n {2}"description"/,
    );
    for (const f of files) {
      const s = text(f);
      expect(s.endsWith('\n')).toBe(true);
      expect(s).not.toContain('\r');
      expect(f.bytes[0]).not.toBe(0xef);
    }
  });

  it('gemischte Reihenfolge ergibt dieselben Bytes', () => {
    const mixed = shuffled(cabinet.snapshot, true) as DocumentSnapshot;
    expect(mixed.pageObjects[0]).not.toEqual(cabinet.snapshot.pageObjects[0]);
    expect(write({ ...cabinet, snapshot: mixed })).toEqual(write(cabinet));
  });

  it('eine verschobene Linie ändert genau eine Datei', () => {
    const [page] = cabinet.snapshot.pages;
    const layer = cabinet.snapshot.layers[0];
    if (page === undefined || layer === undefined) throw new Error('fixture');
    const line: LineObject = {
      id: 'ffffffff-0000-4000-8000-000000000001',
      pageId: page.id,
      layerId: layer.id,
      z: 0,
      kind: 'line',
      start: { x: 1000, y: 2000 },
      end: { x: 11000, y: 2000 },
      stroke: { color: null, width: null, lineType: null },
    };
    const withLine = (l: LineObject) =>
      content({ ...cabinet.snapshot, pageObjects: [...cabinet.snapshot.pageObjects, l] });
    const before = asMap(write(withLine(line)));
    const after = asMap(
      write(withLine({ ...line, start: { x: 1500, y: 2000 }, end: { x: 11500, y: 2000 } })),
    );
    expect([...after.keys()]).toEqual([...before.keys()]);
    const changed = [...after.keys()].filter((k) => before.get(k) !== after.get(k));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toContain(page.id.slice(0, 8));
  });

  it('gleiche ID-Anfänge zweier Seiten ergeben verschiedene Dateien', () => {
    const [page] = cabinet.snapshot.pages;
    if (page === undefined) throw new Error('fixture');
    const twin = { ...page, id: `${page.id.slice(0, 8)}-ffff-4000-8000-000000000000` };
    const paths = write({
      ...cabinet,
      snapshot: { ...cabinet.snapshot, pages: [...cabinet.snapshot.pages, twin] },
    }).map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.some((p) => p.includes(twin.id))).toBe(true);
  });

  it('Zeilenregel: flache Werte bis 100 Zeichen in einer Zeile', () => {
    expect(formatJson({ b: [], a: { y: 2, x: 1 }, c: [1, 'z'] })).toBe(
      '{\n  "a": { "x": 1, "y": 2 },\n  "b": [],\n  "c": [1, "z"]\n}\n',
    );
    // Zwei Zeichen Einzug + `"a": ["` + Text + `"]` = genau 100.
    const fits = 'x'.repeat(89);
    expect(formatJson({ a: [fits] })).toBe(`{\n  "a": ["${fits}"]\n}\n`);
    expect(formatJson({ a: [`${fits}y`] })).toBe(`{\n  "a": [\n    "${fits}y"\n  ]\n}\n`);
    expect(formatJson({ o: undefined, n: -0 })).toBe('{ "n": 0 }\n');
  });

  it('Schreiber: Objekt ohne Seite, nicht endliche Zahl und __proto__ sind Fehler', () => {
    const [object] = cabinet.snapshot.pageObjects;
    if (object === undefined) throw new Error('fixture');
    const fails = (snapshot: DocumentSnapshot) => {
      const r = writeProjectJson({ ...cabinet, snapshot });
      return r.ok ? 'ok' : r.error.params?.['reason'];
    };
    const s = cabinet.snapshot;
    expect(fails({ ...s, pageObjects: [{ ...object, pageId: 'weg' }] })).toBe('jsonInvalid');
    expect(fails({ ...s, pageObjects: [{ ...object, z: Number.NaN }] })).toBe('jsonInvalid');
    const proto = JSON.parse('{"__proto__": "x"}') as Record<string, string>;
    expect(fails({ ...s, properties: [proto as never] })).toBe('jsonInvalid');
  });
});

describe('JSON-Ordner: Roundtrip und Fehler (Abnahme 4)', () => {
  const builders = Object.entries(support).filter(([name]) =>
    /^buildGolden\w*Document$/.test(name),
  );

  it.each([...builders, ['buildEmptySnapshot', () => support.buildEmptySnapshot()] as const])(
    'Export → Import → Export ist bytegleich: %s',
    (_name, build) => {
      const c = content((build as () => DocumentSnapshot)());
      const files = write(c);
      const back = read(files);
      expect(back).toEqual(c);
      expect(write(back)).toEqual(files);
    },
  );

  it.each(Array.from({ length: 10 }, (_, i) => i * 10))(
    'Zufallsprojekte ab Seed %i: alle Arten, Export → Import → Export bytegleich',
    (start) => {
      for (let seed = start; seed < start + 10; seed++) {
        const c = content(support.buildRandomProject(seed));
        for (const key of QualityKeys) expect(c.snapshot[key].length, key).toBeGreaterThan(0);
        const files = write(c);
        const back = read(files);
        expect(back).toEqual(c);
        expect(write(back)).toEqual(files);
      }
    },
    60_000,
  );

  it('CRLF und BOM (Git unter Windows, Editor) ändern nichts', () => {
    const files = write(cabinet).map((f) => ({
      path: f.path,
      bytes: encodeUtf8(`\uFEFF${text(f).replaceAll('\n', '\r\n')}`),
    }));
    expect(read(files)).toEqual(cabinet);
  });

  const base = write(cabinet);
  const pagePath = base.find((f) => f.path.startsWith('pages/'))?.path ?? '';
  /** Inhalt einer Datei ersetzen (`null` = entfernen). */
  const replace = (path: string, change: (s: string) => string | null): ProjectJsonFile[] =>
    base.flatMap((f) => {
      if (f.path !== path) return [f];
      const next = change(text(f));
      return next === null ? [] : [{ path, bytes: encodeUtf8(next) }];
    });
  const add = (path: string, s = '{}') => [...base, { path, bytes: encodeUtf8(s) }];
  const json = (path: string, change: (v: Record<string, unknown>) => unknown) =>
    replace(path, (s) => JSON.stringify(change(JSON.parse(s) as Record<string, unknown>)));
  interface PageFile {
    page: Record<string, unknown>;
    objects: Record<string, unknown>[];
  }
  const page = (change: (p: PageFile) => void) =>
    json(pagePath, (v) => {
      change(v as unknown as PageFile);
      return v;
    });

  it.each<[string, readonly ProjectJsonFile[], string, string?]>([
    ['leerer Ordner', [], 'jsonNotAProject'],
    ['ohne project.json', replace('project.json', () => null), 'jsonNotAProject'],
    ['fremdes Format', json('project.json', (v) => ({ ...v, format: 'x' })), 'jsonNotAProject'],
    ['neueres Format', json('project.json', (v) => ({ ...v, formatVersion: 2 })), 'jsonTooNew'],
    ['neueres Modell', json('project.json', (v) => ({ ...v, documentVersion: 14 })), 'jsonTooNew'],
    ['älteres Modell', json('project.json', (v) => ({ ...v, documentVersion: 8 })), 'jsonTooOld'],
    [
      'Datei fehlt',
      replace('data/devices.json', () => null),
      'jsonMissingFile',
      'data/devices.json',
    ],
    ['fremde Datei', add('notes.txt'), 'jsonUnknownFile', 'notes.txt'],
    ['unbekannte Art', add('data/other.json', '[]'), 'jsonUnknownFile'],
    ['Pfad mit ..', add('pages/../x.json'), 'jsonUnknownFile'],
    ['Pfad ..', add('../project.json'), 'jsonUnknownFile'],
    ['absoluter Pfad', add('/pages/x.json'), 'jsonUnknownFile'],
    ['Laufwerk', add('pages/C:x.json'), 'jsonUnknownFile'],
    ['Rückwärtsschrägstrich', add('pages\\x.json'), 'jsonUnknownFile'],
    ['Unterordner', add('pages/a/x.json'), 'jsonUnknownFile'],
    ['doppelter Pfad', [...base, ...base.slice(0, 1)], 'jsonInvalid'],
    ['kein JSON', replace('data/devices.json', () => '['), 'jsonInvalid', 'data/devices.json'],
    ['kein Array', replace('data/devices.json', () => '{}'), 'jsonInvalid'],
    ['ohne id', replace('data/devices.json', () => '[{}]'), 'jsonInvalid'],
    ['__proto__', replace(pagePath, (s) => s.replace('{', '{ "__proto__": 1,')), 'jsonInvalid'],
    [
      '__proto__ tief',
      replace('project.json', (s) => s.replace('"settings": {', '$& "__proto__": {},')),
      'jsonInvalid',
    ],
    [
      '1e999',
      replace(pagePath, (s) => s.replace('"number": ', '"number": 1e999, "n": ')),
      'jsonInvalid',
    ],
    ['zu tief', replace('data/devices.json', () => '['.repeat(100_000)), 'jsonInvalid'],
    ['fremder Schlüssel im Kopf', json('project.json', (v) => ({ ...v, extra: 1 })), 'jsonInvalid'],
    [
      'doppelte ID',
      json('data/devices.json', (v) => {
        const a = v as unknown as unknown[];
        return [...a, a[0]];
      }),
      'jsonInvalid',
      'data/devices.json',
    ],
    [
      'Objekt auf fremder Seite',
      page((p) => {
        must(p.objects[0])['pageId'] = 'x';
      }),
      'jsonInvalid',
      pagePath,
    ],
    [
      'falscher Feldwert',
      page((p) => {
        must(p.objects[0])['z'] = 'oben';
      }),
      'jsonInvalid',
    ],
    [
      'kaputter Verweis',
      page((p) => {
        must(p.objects[0])['layerId'] = 'ffffffff-0000-4000-8000-000000000009';
      }),
      'jsonInvalid',
    ],
    [
      'unbekanntes Feld',
      page((p) => {
        p.page['neu'] = 1;
      }),
      'jsonInvalid',
    ],
    ['Entität ist null', replace('data/layers.json', () => '[null]'), 'jsonInvalid'],
    [
      'Merge-Marken',
      replace(pagePath, (s) => `<<<<<<< HEAD\n${s}=======\n${s}>>>>>>> zweig\n`),
      'jsonMergeConflict',
      pagePath,
    ],
    [
      'Merge-Marke in project.json',
      replace('project.json', (s) => `<<<<<<< HEAD\r\n${s}`),
      'jsonMergeConflict',
      'project.json',
    ],
    [
      'zu viele Dateien',
      Array.from({ length: ProjectJsonLimits.maxFiles + 1 }, () => ({
        path: 'project.json',
        bytes: new Uint8Array(),
      })),
      'jsonTooLarge',
    ],
    [
      'Datei zu groß',
      [
        {
          path: 'project.json',
          bytes: { length: ProjectJsonLimits.maxFileBytes + 1 } as Uint8Array,
        },
      ],
      'jsonTooLarge',
    ],
  ])('%s', (_name, files, reason, file) => {
    const result = readProjectJson(files);
    expect(result.ok ? 'ok' : result.error.params?.['reason']).toBe(reason);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
      if (file !== undefined) expect(result.error.params?.['file']).toBe(file);
    }
  });

  it('nie eine Ausnahme bei abgeschnittenen oder verfälschten Dateien', () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const values = ['null', '[]', '{}', '"x"', '-1', 'true', '1e400'];
    for (let i = 0; i < 300; i++) {
      const victim = must(base[next(base.length)]);
      const s = text(victim);
      const damaged =
        i % 2 === 0
          ? s.slice(0, next(s.length))
          : s.replace(/: (?:\d+|"[^"]*"|null|true|false)/g, (m) =>
              next(6) === 0 ? `: ${values[next(values.length)] ?? ''}` : m,
            );
      expect(() => readProjectJson(replace(victim.path, () => damaged))).not.toThrow();
    }
  });
});

describe('JSON-Ordner: Stand 9 (M9, ADR 0064)', () => {
  /** Eingefroren: so hat M9 den Beispielschrank exportiert. Wird nie neu geschrieben. */
  const oldRoot = join(goldenDir, 'projectJson-v9', 'schaltschrank.ecadjson');
  const old = (): ProjectJsonFile[] =>
    listFiles(oldRoot).map((path) => ({ path, bytes: readFileSync(join(oldRoot, path)) }));
  const header = (change: Record<string, unknown>): ProjectJsonFile[] =>
    old().map((f) =>
      f.path === 'project.json'
        ? {
            path: f.path,
            bytes: encodeUtf8(JSON.stringify({ ...(JSON.parse(text(f)) as object), ...change })),
          }
        : f,
    );
  const reason = (files: readonly ProjectJsonFile[]) => {
    const r = readProjectJson(files);
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };

  it('ergibt dasselbe wie die migrierte .ecad (= Beispielschrank, siehe db m8cabinet v9)', () => {
    expect(old().some((f) => f.path === 'data/revisions.json')).toBe(false);
    expect(read(old())).toEqual(cabinet);
    // Der nächste Export ist der Golden-Ordner des aktuellen Stands.
    expect(write(read(old()))).toEqual(write(cabinet));
  });

  it('Stand 8 ist zu alt, Stand 14 zu neu', () => {
    expect(reason(header({ documentVersion: 8 }))).toBe('jsonTooOld');
    expect(reason(header({ documentVersion: 14 }))).toBe('jsonTooNew');
  });

  it('eine fehlende alte Datei bleibt ein Fehler', () => {
    expect(reason(old().filter((f) => f.path !== 'data/cabinets.json'))).toBe('jsonMissingFile');
  });

  it('Stand 10 verlangt die neuen Dateien', () => {
    expect(reason(header({ documentVersion: 10 }))).toBe('jsonMissingFile');
  });

  it('Inhalt eines neueren Stands in einem Ordner mit Stand 9 wird abgelehnt', () => {
    const extra = { path: 'data/revisions.json', bytes: encodeUtf8('[]') };
    expect(reason([...old(), extra])).toBe('jsonUnknownFile');
    const settings = write(cabinet).find((f) => f.path === 'project.json');
    const newSettings = (JSON.parse(text(must(settings))) as { settings: unknown }).settings;
    expect(reason(header({ settings: newSettings }))).toBe('jsonInvalid');
  });

  it('upgradeProjectContent: Eingabe unverändert, ab aktuellem Stand dieselbe Eingabe', () => {
    const raw = Object.freeze({ settings: Object.freeze({ gridSize: 400 }) });
    const up = upgradeProjectContent(9, raw);
    expect(up.ok && up.value['translations']).toEqual([]);
    expect(raw).toEqual({ settings: { gridSize: 400 } });
    const same = upgradeProjectContent(13, raw);
    expect(same.ok && same.value).toBe(raw);
    expect(upgradeProjectContent(8, raw).ok).toBe(false);
    expect(upgradeProjectContent(9, { settings: null }).ok).toBe(false);
  });
});

describe('JSON-Ordner: Stand 10 (M10, ADR 0070)', () => {
  /** Eingefroren: so hat M10 den Beispielschrank exportiert. Wird nie neu geschrieben. */
  const oldRoot = join(goldenDir, 'projectJson-v10', 'schaltschrank.ecadjson');
  const old = (): ProjectJsonFile[] =>
    listFiles(oldRoot).map((path) => ({ path, bytes: readFileSync(join(oldRoot, path)) }));

  it('ist lesbar, und der nächste Export ist der aktuelle Stand', () => {
    expect(text(must(old().find((f) => f.path === 'project.json')))).toContain(
      '"documentVersion": 10,',
    );
    expect(read(old())).toEqual(cabinet);
    expect(write(read(old()))).toEqual(write(cabinet));
  });

  it('der Umsetzschritt 10 → 11 ändert keinen Inhalt', () => {
    const raw = { settings: { gridSize: 400 }, pages: [] };
    const up = upgradeProjectContent(10, raw);
    expect(up.ok && up.value).toEqual(raw);
  });
});

describe('JSON-Ordner: Stand 11 (M11 bis M13, ADR 0090)', () => {
  /** Eingefroren: so hat 0.13.0 den Beispielschrank exportiert. Wird nie neu geschrieben. */
  const oldRoot = join(goldenDir, 'projectJson-v11', 'schaltschrank.ecadjson');
  const old = (): ProjectJsonFile[] =>
    listFiles(oldRoot).map((path) => ({ path, bytes: readFileSync(join(oldRoot, path)) }));
  const lines = (files: readonly ProjectJsonFile[], path: string): string[] =>
    text(must(files.find((f) => f.path === path))).split('\n');

  it('ist lesbar; der nächste Export ändert genau zwei Zeilen in project.json', () => {
    expect(lines(old(), 'project.json')).toContain('  "documentVersion": 11,');
    expect(read(old())).toEqual(cabinet);
    const next = write(read(old()));
    expect(next).toEqual(write(cabinet));
    const changed = next.filter(
      (f) => text(f) !== text(must(old().find((o) => o.path === f.path))),
    );
    expect(changed.map((f) => f.path)).toEqual(['project.json']);
    const before = new Set(lines(old(), 'project.json'));
    expect(lines(next, 'project.json').filter((l) => !before.has(l))).toEqual([
      '  "documentVersion": 13,',
      '      "contactMirrorFreeContacts": false,',
    ]);
  });

  it('Stände 9, 10 und 11 ergeben denselben Inhalt', () => {
    const contents = ['v9', 'v10', 'v11'].map((v) => {
      const root = join(goldenDir, `projectJson-${v}`, 'schaltschrank.ecadjson');
      return read(listFiles(root).map((path) => ({ path, bytes: readFileSync(join(root, path)) })));
    });
    expect(contents[0]).toEqual(contents[2]);
    expect(contents[1]).toEqual(contents[2]);
  });

  it('der Umsetzschritt 11 → 12 ergänzt ein Feld in der vorhandenen Gruppe, die Eingabe bleibt', () => {
    const raw = Object.freeze({
      settings: Object.freeze({
        gridSize: 400,
        crossReferences: Object.freeze({ contactMirror: 'list' }),
      }),
      articles: [{ id: 'x' }],
    });
    const up = upgradeProjectContent(11, raw);
    expect(up.ok && up.value).toEqual({
      settings: {
        gridSize: 400,
        crossReferences: { contactMirror: 'list', contactMirrorFreeContacts: false },
      },
      articles: [{ id: 'x' }],
    });
    expect(raw.settings.crossReferences).toEqual({ contactMirror: 'list' });
  });

  it('das Feld in einem Stand davor ist Inhalt einer neueren Version', () => {
    const settings = { crossReferences: { contactMirrorFreeContacts: true } };
    const up = upgradeProjectContent(11, { settings });
    expect(!up.ok && up.error.params?.['reason']).toBe('jsonInvalid');
  });

  it.each([undefined, null, [], 'x'])(
    'Gruppe %j: kein Absturz, core lehnt ab',
    (crossReferences) => {
      const files = old().map((f) => {
        if (f.path !== 'project.json') return f;
        const header = JSON.parse(text(f)) as { settings: object };
        const settings = { ...header.settings, crossReferences };
        return { path: f.path, bytes: encodeUtf8(JSON.stringify({ ...header, settings })) };
      });
      const r = readProjectJson(files);
      expect(!r.ok && r.error.params?.['reason']).toBe('jsonInvalid');
    },
  );

  it('Funktionen: fehlend, leer und gefüllt überstehen den Ordner', () => {
    const [a, b, c] = cabinet.snapshot.articles;
    const articles = [
      { ...must(a), functions: support.sampleFunctions },
      { ...must(b), functions: [] },
      must(c),
    ];
    const rest = cabinet.snapshot.articles.slice(3);
    const files = write(content({ ...cabinet.snapshot, articles: [...articles, ...rest] }));
    const back = read(files).snapshot.articles;
    const find = (id: string) => must(back.find((x) => x.id === id));
    expect(find(must(a).id).functions).toEqual(support.sampleFunctions);
    expect(find(must(b).id).functions).toEqual([]);
    expect('functions' in find(must(c).id)).toBe(false);
    expect(write(read(files))).toEqual(files);
  });

  it('Artikel ohne Angabe: Datei bytegleich zu vorher (Abnahme 8)', () => {
    const path = 'data/articles.json';
    expect(lines(write(cabinet), path)).toEqual(lines(old(), path));
  });
});

describe('JSON-Ordner: Stand 12 (M14, ADR 0095)', () => {
  /** Eingefroren: so hat 0.14.0 den Beispielschrank exportiert. Wird nie neu geschrieben. */
  const at = (v: string): ProjectJsonFile[] => {
    const root = join(goldenDir, `projectJson-${v}`, 'schaltschrank.ecadjson');
    return listFiles(root).map((path) => ({ path, bytes: readFileSync(join(root, path)) }));
  };

  it('Stände 9 bis 12 ergeben denselben Inhalt', () => {
    for (const v of ['v9', 'v10', 'v11', 'v12']) expect(read(at(v)), v).toEqual(cabinet);
  });

  it('der nächste Export ändert nur die Dokumentversion', () => {
    const old = at('v12');
    const next = write(read(old));
    expect(next.map((f) => f.path).sort()).toEqual(old.map((f) => f.path).sort());
    for (const f of next) {
      const before = text(must(old.find((o) => o.path === f.path)));
      const expected =
        f.path === 'project.json'
          ? before.replace('"documentVersion": 12,', '"documentVersion": 13,')
          : before;
      expect(text(f), f.path).toBe(expected);
    }
  });
});

describe('JSON-Ordner: Bilder (M15, ADR 0095, Abnahme 2, 8 und 9)', () => {
  const [first, second] = [support.samplePng(1, 8, 6), support.samplePng(2, 8, 6)];
  const pageId = must(cabinet.snapshot.pages[0]).id;
  const objects = [first, second, first].map((asset, i) => ({
    id: `0000000${String(i)}-1111-4000-8000-000000000000`,
    pageId,
    layerId: BuiltinIds.layers.graphics,
    z: 900 + i,
    kind: 'image' as const,
    origin: { x: 1_000 * (i + 1), y: 1_000 },
    width: 800,
    height: 600,
    quarterTurns: 0 as const,
    mirrored: false,
    image: asset.ref,
  }));
  const withImages: ProjectJsonContent = {
    ...content({
      ...cabinet.snapshot,
      pageObjects: [...cabinet.snapshot.pageObjects, ...objects],
    }),
    images: [first, second],
  };
  const files = write(withImages);
  const imagePath = (hash: string): string => `images/${hash}.png`;
  const reason = (list: readonly ProjectJsonFile[]): unknown => {
    const r = readProjectJson(list);
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };

  it('je Inhalt eine Datei; Export → Import → Export bytegleich', () => {
    expect(files.filter((f) => f.path.startsWith('images/')).map((f) => f.path)).toEqual(
      [first, second].map((a) => imagePath(a.ref.hash)).sort(),
    );
    const back = read(files);
    expect([...(back.images ?? [])].sort((a, b) => (a.ref.hash < b.ref.hash ? -1 : 1))).toEqual(
      [first, second].sort((a, b) => (a.ref.hash < b.ref.hash ? -1 : 1)),
    );
    expect(write(back)).toEqual(files);
  });

  it('unbenutzte Bilder werden nicht geschrieben', () => {
    const extra = { ...withImages, images: [first, second, support.samplePng(3)] };
    expect(write(extra)).toEqual(files);
  });

  it('Verweis ohne Daten: Schreiben abgelehnt', () => {
    const r = writeProjectJson({ ...withImages, images: [first] });
    expect(!r.ok && r.error.params).toMatchObject({
      reason: 'imageMissing',
      file: imagePath(second.ref.hash),
    });
  });

  it('feindliche Eingaben', () => {
    const path = imagePath(first.ref.hash);
    const without = files.filter((f) => f.path !== path);
    expect(reason(without)).toBe('jsonMissingFile');
    expect(reason([...without, { path, bytes: second.bytes }])).toBe('jsonInvalid');
    expect(reason([...without, { path, bytes: first.bytes.slice(0, 20) }])).toBe('jsonInvalid');
    expect(reason([...files, { path: 'images/logo.png', bytes: first.bytes }])).toBe(
      'jsonUnknownFile',
    );
    expect(reason([...files, { path: 'images/../project.json', bytes: first.bytes }])).toBe(
      'jsonUnknownFile',
    );
    const older = files.map((f) =>
      f.path === 'project.json'
        ? { path: f.path, bytes: encodeUtf8(text(f).replace(': 13,', ': 12,')) }
        : f,
    );
    expect(reason(older)).toBe('jsonUnknownFile');
  });
});
