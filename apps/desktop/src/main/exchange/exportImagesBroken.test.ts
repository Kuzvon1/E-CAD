// M15-Review W5: Ein kaputtes Bild verhindert weder PDF noch SVG; die Fertigmeldung bekommt die Zahl.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ok } from '@ecad/core';
import type { PageDisplayList } from '@ecad/core/contracts';
import { samplePng } from '@ecad/core/test-support';
import { brokenPng } from '../../../test/brokenImage';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { createExportJobs } from './exportJob';

const font = new Uint8Array(
  readFileSync(resolve(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf')),
);
const dir = mkdtempSync(join(tmpdir(), 'ecad-broken-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const present = samplePng(1, 40, 20);
const broken = brokenPng(3);
const page: PageDisplayList = {
  pageId: 'p',
  sheetWidth: 29_700,
  sheetHeight: 21_000,
  items: [
    {
      source: { type: 'frame' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      commands: [present, broken].map(({ ref }) => ({
        op: 'image' as const,
        x: 0,
        y: 0,
        width: 600,
        height: 300,
        quarterTurns: 0 as const,
        mirrored: false,
        image: ref,
      })),
    },
  ],
};

async function run(target: 'pdf' | 'svg') {
  const path = join(dir, `a.${target}`);
  const jobs = createExportJobs({
    dialogs: {
      pickExportFilePath: () => Promise.resolve(path),
      pickExportFolder: () => Promise.resolve(dir),
      confirmOverwriteFiles: () => Promise.resolve(true),
    },
    io: createInlineIoClient(),
    loadFont: () => Promise.resolve(font),
    images: () => Promise.resolve(ok([present, broken])),
    logger: createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'export' }),
  });
  const begun = await jobs.begin({
    target,
    pageCount: 1,
    title: 't',
    suggestedName: 't',
    fileNames: target === 'pdf' ? [] : ['a'],
    dxf: null,
    imageHashes: [present.ref.hash, broken.ref.hash],
  });
  if (!begun.ok) throw new Error(begun.error.code);
  const { token } = begun.value;
  const appended = await jobs.append({ token, type: 'pages', pages: [page] });
  if (!appended.ok) throw new Error(String(appended.error.params?.['reason']));
  const finished = await jobs.finish({ token, bookmarks: [] });
  return { finished, file: readFileSync(path, 'latin1') };
}

describe('kaputtes Bild im Export', () => {
  it('PDF: nur das heile Bild wird eingebettet', async () => {
    const { finished, file } = await run('pdf');
    expect(finished).toEqual({ ok: true, value: { fileCount: 1, brokenImages: 1 } });
    expect(file.match(/\/Subtype \/Image/g)).toHaveLength(1);
  });

  it('SVG: Rahmen mit Kreuz statt des kaputten Bilds', async () => {
    const { finished, file } = await run('svg');
    expect(finished).toEqual({ ok: true, value: { fileCount: 1, brokenImages: 1 } });
    expect(file.match(/<image /g)).toHaveLength(1);
    expect(file.match(/<line /g)).toHaveLength(2);
  });
});
