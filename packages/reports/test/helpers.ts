import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { ReportTable } from '@ecad/core';
import {
  approximateTextMetrics,
  createDocumentState,
  DefaultReportSettings,
  type DocumentState,
  type ReportLayoutContext,
  type ReportPageLayout,
  type ReportSettings,
} from '@ecad/core';
import { buildEmptySnapshot } from '@ecad/core/test-support';

const here = dirname(fileURLToPath(import.meta.url));
export const goldenDir = join(here, 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

/**
 * Seitenmodell als gültiges JSON mit einer Grafik je Zeile (kompakt und gut vergleichbar im Diff).
 */
export function pagesToJson(pages: readonly ReportPageLayout[]): string {
  const lines = ['['];
  pages.forEach((page, i) => {
    const { graphics, ...rest } = page;
    lines.push('  {');
    for (const [k, v] of Object.entries(rest)) {
      lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
    }
    lines.push('    "graphics": [');
    graphics.forEach((g, j) => {
      lines.push(`      ${JSON.stringify(g)}${j < graphics.length - 1 ? ',' : ''}`);
    });
    lines.push('    ]');
    lines.push(`  }${i < pages.length - 1 ? ',' : ''}`);
  });
  lines.push(']');
  return `${lines.join('\n')}\n`;
}

/** Golden-Vergleich des Seitenmodells (LF, abschließender Zeilenumbruch); Aktualisierung mit ECAD_UPDATE_GOLDEN=1. */
export function expectGoldenPages(name: string, pages: readonly ReportPageLayout[]): void {
  const text = pagesToJson(pages);
  expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(pages)));
  const file = join(goldenDir, name);
  if (update) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(file, text, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(text).toBe(readFileSync(file, 'utf8'));
}

export function emptyState(): DocumentState {
  const r = createDocumentState(buildEmptySnapshot({ sessionId: 'reports-test' }));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

export function layoutContext(
  settings: ReportSettings = DefaultReportSettings,
  state: DocumentState = emptyState(),
): ReportLayoutContext {
  return { state, settings, metrics: approximateTextMetrics };
}

/** Golden-Vergleich einer Textdatei (LF); Aktualisierung mit ECAD_UPDATE_GOLDEN=1. */
export function expectGoldenText(name: string, text: string): void {
  const file = join(goldenDir, name);
  if (update) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(file, text, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(text).toBe(readFileSync(file, 'utf8'));
}

/** Tabelle als JSON mit einer Zeile je Berichtszeile (kompakt, gut vergleichbar im Diff). */
export function tableToJson(table: ReportTable): string {
  const { groups, columns, ...rest } = table;
  const lines = ['{'];
  for (const [k, v] of Object.entries(rest))
    lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  lines.push('  "columns": [');
  columns.forEach((c, i) =>
    lines.push(`    ${JSON.stringify(c)}${i < columns.length - 1 ? ',' : ''}`),
  );
  lines.push('  ],', '  "groups": [');
  groups.forEach((g, i) => {
    lines.push(
      `    { "key": ${JSON.stringify(g.key)}, "title": ${JSON.stringify(g.title)}, "rows": [`,
    );
    g.rows.forEach((r, j) =>
      lines.push(`      ${JSON.stringify(r)}${j < g.rows.length - 1 ? ',' : ''}`),
    );
    lines.push(`    ] }${i < groups.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]', '}');
  return `${lines.join('\n')}\n`;
}

/** Golden-Vergleich einer Binär-/Textdatei (Bytes); Aktualisierung mit ECAD_UPDATE_GOLDEN=1. */
export function expectGoldenFile(name: string, content: string | Uint8Array): void {
  const file = join(goldenDir, name);
  if (update) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(file, content);
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  const expected = readFileSync(file);
  const actual = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
  expect(actual.toString('utf8')).toBe(expected.toString('utf8'));
  expect(actual.equals(expected)).toBe(true);
}
