import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeConnectivity, createDocumentState } from '@ecad/core';
import type { DocumentState, Logger } from '@ecad/core/contracts';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import {
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildReportPreview,
  type ReportInput,
} from '../../renderer/reports/reportPipeline';
import { reportRequestValidators } from '../ipc/reportValidators';
import { createReportFiles } from './reportFiles';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

/**
 * Exportablauf über die Prozessgrenze mit Fakes: Renderer-Pipeline → strukturiert geklont (wie IPC) →
 * Main-Validator → Main-Export (io) → geschriebene Bytes. Beispielprojekt „Förderband“.
 */
const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenTerminalCableDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const state = goldenState();
const input: ReportInput = {
  state,
  connectivity: computeConnectivity(state),
  projectInfo: null,
  language: 'de',
  translate: (key) => key,
};
const goldenDir = join(import.meta.dirname, '../../../../../packages/reports/test/golden');
const font = new Uint8Array(
  readFileSync(join(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf')),
);

function setup() {
  const writes: { path: string; bytes: Uint8Array }[] = [];
  const files = createReportFiles({
    io: createInlineIoClient(),
    dialogs: {
      pickReportPdfPath: (name) => Promise.resolve(`C:/out/${name}`),
      pickReportCsvPath: (name) => Promise.resolve(`C:/out/${name}`),
    },
    loadFont: () => Promise.resolve(font),
    fs: {
      writeBytes: (path, bytes) => {
        writes.push({ path, bytes });
        return Promise.resolve();
      },
    },
    now: () => null,
    logger: silent,
  });
  return { files, writes };
}

describe('Berichtsexport Renderer → Main (Fakes)', () => {
  it.each([
    ['terminalPlan', 'foerderband.terminal-plan.csv', 'Klemmenplan.csv'],
    ['cablePlan', 'foerderband.cable-plan.csv', 'Kabelplan.csv'],
    ['connectionList', 'foerderband.connection-list.csv', 'Verbindungsliste.csv'],
  ] as const)('CSV %s bytegleich zur reports-Golden-Datei', async (kind, golden, name) => {
    const request = structuredClone(
      buildCsvExportRequest(input, { kind: kind, deviceIds: null }, 'excelDe'),
    );
    const validated = reportRequestValidators['report:export-csv'](request);
    if (!validated.ok) throw new Error(JSON.stringify(validated.error));
    const { files, writes } = setup();
    expect(await files.exportCsv(validated.value)).toEqual({ ok: true, value: null });
    expect(writes[0]?.path).toBe(`C:/out/${name}`);
    expect(Buffer.from(writes[0]?.bytes ?? []).equals(readFileSync(join(goldenDir, golden)))).toBe(
      true,
    );
  });

  it('PDF Klemmenplan: Seitenzahl, Lesezeichen je Leiste, eingebettete Schrift', async () => {
    const preview = buildReportPreview(input, { kind: 'terminalPlan', deviceIds: null });
    const request = structuredClone(buildPdfExportRequest(input, preview));
    const validated = reportRequestValidators['report:export-pdf'](request);
    if (!validated.ok) throw new Error(JSON.stringify(validated.error));
    const { files, writes } = setup();
    expect(await files.exportPdf(validated.value)).toEqual({ ok: true, value: null });
    const text = Buffer.from(writes[0]?.bytes ?? []).toString('latin1');
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text.match(/\/Type\s*\/Page\b/g)).toHaveLength(preview.pages.length);
    expect(text).toContain('/FontFile2');
    expect(validated.value.bookmarks).toHaveLength(4);
  });
});
