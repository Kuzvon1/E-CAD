/**
 * M10 T11: kaputte und verfälschte Dateien ergeben Fehlerwerte, nie eine Ausnahme.
 */
import { deflateRawSync, gzipSync } from 'node:zlib';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createPage,
  revisionCommands,
  serializeRuleFile,
  validateRuleFile,
  DefaultRuleCheckSettings,
} from '@ecad/core';
import type { TranslationTable } from '@ecad/core/contracts';
import { createRng } from '@ecad/core/test-support';
import { writeTranslationCsv, writeTranslationXlsx } from '@ecad/io';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releasePages } from '../src/renderer/quality/revisionLogic';
import { createApp, reasonOf, value, type App } from './m10qaApp';

const apps: App[] = [];
const app = (): App => {
  const created = createApp();
  apps.push(created);
  return created;
};

let intact: Uint8Array;
let checksum = '';

/** Gespeichertes Projekt mit freigegebener Revision A und offener Revision B. */
beforeAll(async () => {
  const a = app();
  await a.newProject('Kaputt');
  a.run(createPage({ title: 'Eins' }));
  checksum = (await a.release('A')).info.checksum;
  a.run(
    revisionCommands.openRevision({
      label: 'B',
      description: '',
      createdBy: '',
      createdOn: '2026-12-03',
    }),
  );
  await a.saveAs();
  intact = await readFile(a.path);
  await a.close();
});

afterAll(async () => {
  for (const a of apps.splice(0)) await a.dispose();
});

/** Öffnet die Bytes als Projekt; jeder Schritt liefert einen Wert, keiner wirft. */
async function probe(a: App, name: string, bytes: Uint8Array): Promise<boolean> {
  a.path = join(a.dir, `${name}.ecad`);
  await writeFile(a.path, bytes);
  const opened = await a.controller.open();
  if (!opened.ok) {
    expect(opened.error.code, name).toEqual(expect.any(String));
    return false;
  }
  const snapshot = await a.controller.getSnapshot();
  if (snapshot.ok) {
    const loaded = await a.states.load(checksum);
    expect(typeof loaded.ok, name).toBe('boolean');
  }
  await a.controller.close();
  return snapshot.ok;
}

describe('abgeschnittene und verfälschte .ecad mit Ständen', () => {
  it('die unversehrte Datei öffnet samt Stand (Gegenprobe)', async () => {
    expect(await probe(app(), 'heil', intact)).toBe(true);
  });

  it('abgeschnitten an vielen Stellen', async () => {
    const a = app();
    const cuts = [0, 1, 16, 99, 100, 512, 4096, intact.length - 4096, intact.length - 1];
    for (let i = 1; i < 16; i++) cuts.push(Math.floor((intact.length * i) / 16));
    for (const cut of cuts) await probe(a, `cut-${String(cut)}`, intact.subarray(0, cut));
    expect(await probe(a, 'leer', new Uint8Array())).toBe(false);
  }, 60_000);

  it('einzelne und viele zufällig gekippte Bytes', async () => {
    const a = app();
    const rng = createRng(20261223);
    for (let trial = 0; trial < 60; trial++) {
      const bytes = Uint8Array.from(intact);
      const flips = trial % 2 === 0 ? 1 : 200;
      for (let i = 0; i < flips; i++) {
        const at = rng.int(0, bytes.length - 1);
        bytes[at] = (bytes[at] ?? 0) ^ rng.int(1, 255);
      }
      await probe(a, `flip-${String(trial)}`, bytes);
    }
  }, 60_000);
});

describe('manipulierter Stand', () => {
  const flipped = (data: Uint8Array): Uint8Array => {
    const out = Uint8Array.from(data);
    const at = out.length >> 1;
    out[at] = (out[at] ?? 0) ^ 0xff;
    return out;
  };
  const cases: readonly (readonly [string, (data: Uint8Array) => Uint8Array, RegExp])[] = [
    ['ein Byte gekippt', flipped, /^state(Corrupt|Checksum)$/],
    ['abgeschnitten', (d) => d.subarray(0, d.length - 9), /^stateCorrupt$/],
    ['fremder, gültig gepackter Inhalt', () => gzipSync('{"a":1}'), /^stateChecksum$/],
    ['Müll', () => new TextEncoder().encode('kein gzip'), /^stateCorrupt$/],
  ];

  it.each(cases)('%s: Fehlerwert, Projekt öffnet, Sperre bleibt', async (name, change, reason) => {
    const a = app();
    a.path = join(a.dir, 'stand.ecad');
    await writeFile(a.path, intact);
    const db = new DatabaseSync(a.path);
    const row = db.prepare('SELECT data FROM revision_state').get();
    db.prepare('UPDATE revision_state SET data = ?').run(change(row?.['data'] as Uint8Array));
    db.close();
    await a.open();
    expect(String(reasonOf(await a.states.load(checksum))), name).toMatch(reason);
    const pages = await releasePages(
      { loadState: (r) => a.loadStateContent(r.checksum) },
      a.state,
      a.lastRevision(),
      await a.projectInfo(),
    );
    expect(pages.notice).toBe('missingPrevious');
    // Ohne lesbaren Stand lässt sich die offene Revision nicht verwerfen.
    expect(
      reasonOf(a.editor.execute(revisionCommands.deleteOpenRevision(a.lastRevision().id))),
    ).toBe('revisionBaselineMissing');
    // Ein neu abgelegter Stand gleichen Inhalts heilt die Zeile.
    value(await a.states.archive(a.controller.getRevision() ?? -1));
    value(await a.states.load(checksum));
    await a.save();
  });
});

describe('Regel- und Übersetzungsdateien mit Unsinn', () => {
  const rng = createRng(7);
  const junk = (depth: number): unknown => {
    const kind = rng.int(0, depth > 3 ? 4 : 6);
    if (kind === 0) return null;
    if (kind === 1) return rng.int(-1_000_000, 1_000_000);
    if (kind === 2) return rng.int(0, 1) === 1;
    if (kind === 3) return ['', 'x', '__proto__', 'device', 'error', '{'][rng.int(0, 5)];
    if (kind === 4) return 'ü'.repeat(rng.int(0, 5000));
    if (kind === 5) return Array.from({ length: rng.int(0, 4) }, () => junk(depth + 1));
    const keys = ['name', 'rules', 'conditions', 'field', 'operator', 'value', 'object', 'x'];
    return Object.fromEntries(
      Array.from({ length: rng.int(0, 5) }, () => [keys[rng.int(0, 7)] ?? 'x', junk(depth + 1)]),
    );
  };

  it('Regeldatei: 3000 verfälschte Inhalte, immer ein Ergebnis', () => {
    const good = JSON.parse(
      serializeRuleFile(DefaultRuleCheckSettings, [
        {
          name: 'R',
          enabled: true,
          severity: 'info',
          object: 'device',
          combine: 'all',
          conditions: [{ field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' }],
          message: 'm',
        },
      ]),
    ) as Record<string, unknown>;
    expect(validateRuleFile(good).ok).toBe(true);
    /** Einen Wert irgendwo im Baum durch Unsinn ersetzen. */
    const mutate = (v: unknown): unknown => {
      if (typeof v !== 'object' || v === null || rng.int(0, 3) === 0) return junk(0);
      const keys = Object.keys(v);
      if (keys.length === 0) return junk(0);
      const key = keys[rng.int(0, keys.length - 1)] ?? '';
      const copy = (Array.isArray(v) ? [...(v as unknown[])] : { ...v }) as Record<string, unknown>;
      copy[key] = mutate(copy[key]);
      return copy;
    };
    for (let i = 0; i < 3000; i++) {
      const result = validateRuleFile(i % 5 === 0 ? junk(0) : mutate(good));
      if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
    }
  });

  const table: TranslationTable = {
    source: 'de',
    targets: ['en'],
    rows: [
      {
        scope: 'all',
        source: 'Motor',
        texts: { en: 'Motor\n=x' },
        exported: null,
        usageCount: 1,
        row: 0,
      },
    ],
  };
  const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(data));

  it.each([
    ['xlsx', () => value(writeTranslationXlsx(table, 'de', deflate))],
    ['csv', () => value(writeTranslationCsv(table, 'de'))],
  ] as const)(
    'Übersetzungsdatei %s: abgeschnitten, gekippt, Zufallsbytes',
    async (_f, build) => {
      const a = app();
      const good = build();
      const read = async (bytes: Uint8Array): Promise<void> => {
        const outcome = value(await a.io.run('readTranslations', { bytes }));
        if (!outcome.ok) expect(outcome.problems.length).toBeGreaterThan(0);
      };
      for (let cut = 0; cut < good.length; cut += Math.max(1, good.length >> 7)) {
        await read(good.subarray(0, cut));
      }
      for (let trial = 0; trial < 200; trial++) {
        const bytes = Uint8Array.from(good);
        for (let i = 0; i <= trial % 8; i++) bytes[rng.int(0, bytes.length - 1)] = rng.int(0, 255);
        await read(bytes);
      }
      for (let trial = 0; trial < 100; trial++) {
        const bytes = Uint8Array.from({ length: rng.int(0, 2000) }, () => rng.int(0, 255));
        // Die Hälfte beginnt wie eine ZIP-Datei.
        if (trial % 2 === 0) bytes.set([0x50, 0x4b, 0x03, 0x04].slice(0, bytes.length));
        await read(bytes);
      }
    },
    60_000,
  );
});
