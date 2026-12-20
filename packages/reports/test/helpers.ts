import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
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
