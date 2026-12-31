import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  computeConnectivity,
  computeCrossReferences,
  createDeviceDesignationFormatter,
  createDocumentState,
  getOrderedPages,
  runRuleCheck,
} from '@ecad/core';
import type { DocumentSnapshot, DocumentState } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import { buildPageDisplayListWith, displayListToSvg } from '@ecad/render';
import { storeOptions } from '../../../packages/db/test/helpers';
import { metrics } from '../../../packages/core/test/textPlacementFixture';
import { pageSetOf, withDefinitions } from '../../../packages/reports/test/articles';

/**
 * M15, Gesamtabnahme „Bestand“: Dateien der Stände 1 bis 12 zeichnen und melden unter M15 dasselbe wie unter 0.14.0.
 *
 * Die Vergleichswerte in `fixtures/m15-existing.json` stammen aus dem Stand VOR M15 (Commit de8082e, 0.14.0): derselbe
 * Test, dort mit `ECAD_WRITE_M15_EXISTING=1` ausgeführt. Mit einem späteren Stand nie neu schreiben, sonst prüft er
 * nichts.
 */
const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '../../../packages/db/test/fixtures');
const expectedFile = join(here, 'fixtures', 'm15-existing.json');
const write = process.env['ECAD_WRITE_M15_EXISTING'] === '1';

const sha = (value: string): string =>
  createHash('sha256').update(value).digest('hex').slice(0, 24);

interface Project {
  readonly state: DocumentState;
  readonly snapshot: DocumentSnapshot;
}

interface Look {
  /** Je Blatt in Seitenreihenfolge: Zahl der Elemente, Prüfsumme der Display-Liste, Prüfsumme des SVG. */
  readonly sheets: readonly (readonly [number, string, string])[];
  /** Je Regel die Zahl der Befunde. */
  readonly codes: Readonly<Record<string, number>>;
  readonly messages: string;
  /** Alle Blätter der Standardberichte. */
  readonly reports: string;
}

function look({ state, snapshot }: Project): Look {
  const crossReferences = computeCrossReferences(state);
  const sheets = getOrderedPages(state).map((page) => {
    const list = buildPageDisplayListWith(
      page.id,
      {
        state,
        language: 'de',
        purpose: 'print',
        translate: (key) => key,
        projectInfo: {
          projectId: 'p',
          name: 'Bestand',
          description: '',
          createdAt: '2026-01-01T00:00:00.000Z',
          modifiedAt: '2026-01-01T00:00:00.000Z',
          createdWithAppVersion: '0.0.0',
        },
        crossReferences,
      },
      { metrics },
    );
    return [list.items.length, sha(canonicalJson(list)), sha(displayListToSvg(list))] as const;
  });
  const { messages } = runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
  const codes: Record<string, number> = {};
  for (const m of messages) codes[m.code] = (codes[m.code] ?? 0) + 1;
  const { set } = pageSetOf(withDefinitions(snapshot));
  return {
    sheets,
    codes: Object.fromEntries(Object.entries(codes).sort(([a], [b]) => (a < b ? -1 : 1))),
    messages: sha(canonicalJson(messages)),
    reports: sha(canonicalJson(set)),
  };
}

let root = '';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ecad-m15existing-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function open(version: number): Promise<Project> {
  const path = join(root, 'p.ecad');
  await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), path);
  const opened = await createProjectStore(storeOptions(root)).open(path);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const { session } = opened.value;
  const loaded = await session.loadDocument();
  await session.close();
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.error));
  const created = createDocumentState(loaded.value);
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  return { state: created.value, snapshot: loaded.value };
}

describe('M15: Bestand', () => {
  const versions = Array.from({ length: 12 }, (_, i) => i + 1);
  const known = (): Record<string, Look> =>
    existsSync(expectedFile)
      ? (JSON.parse(readFileSync(expectedFile, 'utf8')) as Record<string, Look>)
      : {};

  it.each(versions)(
    'v%i: gleiche Zeichnung, gleiche Berichte, gleiche Befunde',
    async (version) => {
      const actual = look(await open(version));
      if (write) {
        writeFileSync(
          expectedFile,
          `${JSON.stringify({ ...known(), [`v${String(version)}`]: actual }, null, 2)}\n`,
        );
        return;
      }
      expect(actual).toEqual(known()[`v${String(version)}`]);
    },
  );

  it('die Vergleichswerte enthalten Blätter mit Querverweisen, Artikeln und Befunden', async () => {
    const { state } = await open(12);
    expect(state.articles.size).toBeGreaterThan(10);
    expect(Object.keys(known()['v12']?.codes ?? {}).length).toBeGreaterThan(0);
    expect(known()['v12']?.sheets.every(([items]) => items > 0)).toBe(true);
  });
});
