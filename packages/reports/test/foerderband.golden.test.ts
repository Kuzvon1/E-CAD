import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CsvDialect, ReportModel } from '@ecad/core';
import { serializeCsv } from '@ecad/io';
import {
  buildCablePlan,
  buildConnectionList,
  buildTerminalPlan,
  formatReportTable,
  layoutReportPages,
  reportTableToCsv,
} from '../src/index';
import { foerderbandContext } from './foerderband';
import { expectGoldenPages, goldenDir, layoutContext } from './helpers';

/**
 * Generierte Golden-Dateien des Beispielprojekts (T9-1/T9-2): Modell-JSON, Seitenmodell-JSON, CSV-Bytes
 * (io `serializeCsv`, Dialekt `excelDe`) für Klemmenplan, Kabelplan und Verbindungsliste.
 * Aktualisieren mit ECAD_UPDATE_GOLDEN=1 – nur nach Prüfung des Diffs. Die Tabellen von Klemmen- und
 * Kabelplan sind zusätzlich gegen die handgeschriebenen Golden von T2 abgesichert (foerderband.test.ts).
 */
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';
const de = { language: 'de', decimalSeparator: ',' } as const;
const ctx = foerderbandContext();
const state = ctx.state;

function expectGoldenFile(name: string, content: string | Uint8Array): void {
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

function csvBytes(model: ReportModel, dialect: CsvDialect): Uint8Array {
  const r = serializeCsv(
    reportTableToCsv(
      formatReportTable(model, {
        language: 'de',
        decimalSeparator: dialect === 'excelDe' ? ',' : '.',
      }),
    ),
    dialect,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const reports = [
  { name: 'terminal-plan', model: buildTerminalPlan(ctx) },
  { name: 'cable-plan', model: buildCablePlan(ctx) },
  { name: 'connection-list', model: buildConnectionList(ctx) },
] as const;

describe('Förderband – Golden Modell, Seiten, CSV (T9-1/T9-2)', () => {
  for (const { name, model } of reports) {
    it(`${name}: Modell-JSON`, () => {
      expectGoldenFile(`foerderband.${name}.model.json`, `${JSON.stringify(model, null, 2)}\n`);
    });

    it(`${name}: Seitenmodell-JSON`, () => {
      const pages = layoutReportPages(
        formatReportTable(model, de),
        layoutContext(undefined, state),
      );
      expectGoldenPages(`foerderband.${name}.pages.json`, pages);
    });

    it(`${name}: CSV excelDe (Bytes)`, () => {
      expectGoldenFile(`foerderband.${name}.csv`, csvBytes(model, 'excelDe'));
    });
  }
});

describe('Förderband – Seitenmodell inhaltlich', () => {
  it('Klemmenplan: eine Seite je Leiste, Struktur der Leiste im Schriftfeld', () => {
    const model = buildTerminalPlan(ctx);
    const pages = layoutReportPages(formatReportTable(model, de), layoutContext(undefined, state));
    expect(pages.map((p) => p.title)).toEqual([
      'Klemmenplan =A1+M1-X10',
      'Klemmenplan =A1+S1-X1',
      'Klemmenplan =A1+S1-X2',
      'Klemmenplan =A1+S1-X3',
    ]);
    expect(pages.map((p) => p.designation)).toEqual(['KLP/1', 'KLP/2', 'KLP/3', 'KLP/4']);
    model.strips.forEach((s, i) => {
      const device = state.devices.get(s.deviceId);
      expect(pages[i]?.functionNodeId).toBe(device?.functionNodeId);
      expect(pages[i]?.locationNodeId).toBe(device?.locationNodeId);
      expect(pages[i]?.locationNodeId).not.toBeNull();
    });
  });

  it('Kabelplan: Kopf mit Typ und Orten A – B', () => {
    const table = formatReportTable(buildCablePlan(ctx), de);
    expect(table.groups.map((g) => g.title)).toEqual([
      'Kabel =A1+S1-W1 – Motorleitung (Motorleitung 4G1,5, +S1 – +M1)',
      'Kabel =A1+S1-W2 – Steuerleitung (Steuerleitung 4x0,75 geschirmt, +S1 – +B1)',
      'Kabel =A1+S1-W3 – Sensorleitung (Sensorleitung 3x0,34, +S1 – +M1)',
    ]);
  });

  it('Verbindungsliste: 45 Zeilen, Brücke zuletzt, keine Warnungen; Seiten ohne Struktur', () => {
    const model = buildConnectionList(ctx);
    expect(model.rows).toHaveLength(45);
    expect(model.warnings).toEqual([]);
    expect(model.rows.at(-1)).toMatchObject({ kind: 'bridge', from: '-X3:1', to: '-X3:5.1' });
    const pages = layoutReportPages(formatReportTable(model, de), layoutContext(undefined, state));
    for (const p of pages) expect([p.functionNodeId, p.locationNodeId]).toEqual([null, null]);
  });
});
