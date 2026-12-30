/** JSON-Import: Der Aufbau jedes Bilds wird geprüft, bevor es ins Projekt kommt (M15, ADR 0094). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ok, sha256Hex, type ImageAsset } from '@ecad/core';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { createProjectJsonFiles } from './projectJsonFiles';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'json' });
let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-json-image-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

it('lehnt ein Bild mit passender Prüfsumme und kaputtem Aufbau ab', async () => {
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
  const asset: ImageAsset = {
    ref: { hash: sha256Hex(bytes), format: 'png', pixelWidth: 1, pixelHeight: 1 },
    bytes,
  };
  const inner = createInlineIoClient();
  const run = vi.fn((task: string, input: unknown) =>
    task === 'readProjectJson'
      ? Promise.resolve(ok({ images: [asset] }))
      : inner.run(task as 'verifyImages', input as { images: ImageAsset[] }),
  );
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'project.json'), '{}\n');
  const loaded: unknown[] = [];
  const json = createProjectJsonFiles({
    dialogs: { pickJsonImportFolder: () => Promise.resolve(dir) } as never,
    io: { ...inner, run } as never,
    controller: {
      importContent: async (load: () => Promise<unknown>) => {
        const content = await load();
        loaded.push(content);
        return content;
      },
    } as never,
    logger,
  });
  expect(await json.importFolder()).toMatchObject({
    ok: false,
    error: { params: { reason: 'imageCorrupt' } },
  });
  expect(loaded).toHaveLength(1);
  expect(run).toHaveBeenCalledWith('verifyImages', { images: [asset] });
});
