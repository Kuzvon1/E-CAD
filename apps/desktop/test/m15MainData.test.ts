/**
 * M15 T5: Bilder in Main, Export mit Bildern und Sprüngen (auch während das Projekt geschlossen wird), Vorlagendatei
 * mit Bild, Zwischenstand der Makro-Werkstatt samt hartem Abbruch. Alle Dateien im Temp-Ordner des Laufs.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ExchangeIpcRequest,
  type ImageAsset,
  type Macro,
  type PageDisplayList,
} from '@ecad/core/contracts';
import { samplePng } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createExportJobs } from '../src/main/exchange/exportJob';
import { createImageService } from '../src/main/images/imageService';
import { exchangeRequestValidators } from '../src/main/ipc/exchangeValidators';
import { outputRequestValidators } from '../src/main/ipc/outputValidators';
import { validateReportPdfExport } from '../src/main/ipc/reportValidators';
import { validateTitleBlockFile, documentRequestValidators } from '../src/main/ipc/validators';
import { createMacroDraftStore } from '../src/main/macros/draftStore';
import { createMacroStore } from '../src/main/macros/macroStore';
import { ProjectController, type Dialogs } from '../src/main/project/ProjectController';
import { createReportFiles } from '../src/main/reports/reportFiles';
import { createTitleBlockFiles } from '../src/main/titleBlockFiles';
import { bundleForNode } from './fakes/bundleForNode';
import { createInlineIoClient } from './fakes/inlineIoClient';
import { logger, reasonOf, value } from './m15MainHelpers';

declare const process: { execPath: string };

const root = mkdtempSync(join(tmpdir(), 'ecad-m15data-'));
const stores: ProjectController[] = [];
afterAll(async () => {
  for (const controller of stores) await controller.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const fontDir = new URL('../src/renderer/assets/fonts/', import.meta.url);
const loadFont = () =>
  Promise.resolve(new Uint8Array(readFileSync(new URL('NotoSans-Regular.ttf', fontDir))));

const image = samplePng(7);
const other = samplePng(8);

const dialogs: Dialogs = {
  confirmUnsaved: () => Promise.resolve('discard'),
  confirmOverwriteExternal: () => Promise.resolve(true),
  pickOpenPath: () => Promise.resolve(null),
  pickSavePath: () => Promise.resolve(null),
  pickTemplatePath: () => Promise.resolve(null),
  showError: () => Promise.resolve(),
};

async function project() {
  const store = createProjectStore({
    workDir: mkdtempSync(join(root, 'work-')),
    appVersion: '0',
    logger,
  });
  const controller = new ProjectController({
    store,
    dialogs,
    logger,
    defaultProjectName: () => 'Test',
    onStateChanged: () => undefined,
  });
  stores.push(controller);
  value(await controller.newProject());
  const io = createInlineIoClient();
  let picked: string | null = null;
  const images = createImageService({
    dialogs: { pickImagePath: () => Promise.resolve(picked) },
    io,
    controller,
    logger,
  });
  return {
    controller,
    io,
    images,
    pick: (name: string, bytes: Uint8Array) => {
      picked = join(root, name);
      writeFileSync(picked, bytes);
    },
    cancel: () => {
      picked = null;
    },
  };
}

describe('Bilder in Main', () => {
  it('importieren, lesen und nur geprüfte Bilder übernehmen', async () => {
    const t = await project();
    t.pick('logo.png', image.bytes);
    const imported = value(await t.images.importImage());
    expect(imported.fileName).toBe('logo.png');
    expect(value(await t.images.getImages([imported.asset.ref.hash]))).toEqual([imported.asset]);
    t.pick('vektor.png', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect(reasonOf(await t.images.importImage())).toBe('imageNotSupported');
    t.cancel();
    expect(reasonOf(await t.images.importImage())).toBe('CANCELLED');

    // Daten aus dem Renderer: falsche Maße → nichts wird gespeichert, auch nicht das gute Bild davor.
    const wrong: ImageAsset = { ...other, ref: { ...other.ref, pixelWidth: 99 } };
    expect(reasonOf(await t.images.adopt([samplePng(9), wrong]))).toBe('imageCorrupt');
    expect(reasonOf(await t.images.getImages([samplePng(9).ref.hash]))).toBe('imageMissing');
    value(await t.images.adopt([other, imported.asset]));
    expect(value(await t.images.getImages([other.ref.hash]))).toEqual([other]);
    // Fehlende lässt die Ausgabe weg.
    expect(value(await t.images.available([samplePng(9).ref.hash, other.ref.hash]))).toEqual([
      other,
    ]);
  });

  it('ohne Projekt und nach einem Projektwechsel wird nichts abgelegt', async () => {
    const t = await project();
    const put = vi.fn(() => t.controller.putImages([image], 'alte-sitzung'));
    expect(reasonOf(await put())).toBe('REVISION_CONFLICT');
    value(await t.controller.close());
    expect(reasonOf(await t.images.importImage())).toBe('NO_PROJECT_OPEN');
    expect(reasonOf(await t.images.adopt([image]))).toBe('NO_PROJECT_OPEN');
    expect(reasonOf(await t.images.getImages([image.ref.hash]))).toBe('NO_PROJECT_OPEN');
  });

  it('Prüfer: fremde Felder, Prüfsummen und Mengen', () => {
    const adopt = outputRequestValidators['image:adopt'];
    expect(adopt({ images: [image] }).ok).toBe(true);
    for (const payload of [
      { images: [], extra: 1 },
      { images: [{ ...image, path: 'x' }] },
      { images: [{ ref: image.ref, bytes: [1, 2] }] },
      { images: [{ ref: { ...image.ref, format: 'svg' }, bytes: image.bytes }] },
      { images: Array.from({ length: 501 }, () => image) },
    ]) {
      expect(adopt(payload).ok).toBe(false);
    }
    expect(outputRequestValidators['image:get']({ hashes: ['../x'] }).ok).toBe(false);
    expect(outputRequestValidators['image:import']({ path: 'C:/x' }).ok).toBe(false);
  });
});

const picture = (pageId: string, target: string | null): PageDisplayList => ({
  pageId,
  sheetWidth: 21_000,
  sheetHeight: 29_700,
  items: [
    {
      source: { type: 'frame' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 2_000, maxY: 2_000 },
      commands: [
        {
          op: 'image',
          x: 1_000,
          y: 1_000,
          width: 1_000,
          height: 1_000,
          quarterTurns: 0,
          mirrored: false,
          image: image.ref,
        },
      ],
    },
  ],
  ...(target === null
    ? {}
    : {
        links: [
          {
            box: { minX: 0, minY: 0, maxX: 500, maxY: 500 },
            target: { pageId: target, point: { x: 100, y: 100 } },
          },
        ],
      }),
});

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

function exportSetup(images: () => Promise<readonly ImageAsset[]>) {
  const written = new Map<string, Uint8Array>();
  const provide = vi.fn(async () => ({ ok: true as const, value: await images() }));
  const jobs = createExportJobs({
    dialogs: {
      pickExportFilePath: () => Promise.resolve(join(root, 'out')),
      pickExportFolder: () => Promise.resolve(root),
      confirmOverwriteFiles: () => Promise.resolve(true),
    },
    io: createInlineIoClient(),
    loadFont,
    images: provide,
    fs: {
      exists: () => Promise.resolve(false),
      writeBytes: (path, content) => {
        written.set(path, content);
        return Promise.resolve();
      },
    },
    logger,
    now: () => null,
  });
  return { jobs, written, provide };
}

const begin = (
  patch: Partial<ExchangeIpcRequest<'export:begin'>> = {},
): ExchangeIpcRequest<'export:begin'> => ({
  target: 'pdf',
  pageCount: 2,
  title: 'T',
  suggestedName: 'plan',
  fileNames: [],
  dxf: null,
  imageHashes: [image.ref.hash],
  pageIds: ['eins', 'zwei'],
  ...patch,
});

describe('Export mit Bildern und Sprüngen', () => {
  it('PDF: ein Bildobjekt, Sprünge, Bilder von begin auch nach dem Schließen', async () => {
    let open = true;
    const t = exportSetup(() => Promise.resolve(open ? [image] : []));
    const { token } = value(await t.jobs.begin(begin()));
    open = false;
    value(
      await t.jobs.append({
        token,
        type: 'pages',
        pages: [picture('eins', 'zwei'), picture('zwei', 'eins')],
      }),
    );
    value(await t.jobs.finish({ token, bookmarks: [] }));
    const pdf = latin([...t.written.values()][0] ?? new Uint8Array());
    expect(count(pdf, /\/Subtype \/Image/g)).toBe(1);
    expect(count(pdf, /\/Annots /g)).toBe(2);
    expect(t.provide).toHaveBeenCalledTimes(1);
  });

  it('falsche Seitenfolge wird abgelehnt; SVG bettet das Bild ein; DXF holt keine Daten', async () => {
    const wrong = exportSetup(() => Promise.resolve([image]));
    const { token } = value(await wrong.jobs.begin(begin()));
    const pages = [picture('zwei', null), picture('eins', null)];
    expect(reasonOf(await wrong.jobs.append({ token, type: 'pages', pages }))).toBe('pageOrder');

    const svg = exportSetup(() => Promise.resolve([image]));
    const names = { target: 'svg' as const, fileNames: ['a', 'b'], pageIds: undefined };
    const svgJob = value(await svg.jobs.begin(begin(names)));
    value(await svg.jobs.append({ token: svgJob.token, type: 'pages', pages }));
    value(await svg.jobs.finish({ token: svgJob.token, bookmarks: [] }));
    expect([...svg.written.values()].map((b) => latin(b).includes('data:image/png'))).toEqual([
      true,
      true,
    ]);

    const dxf = exportSetup(() => Promise.resolve([image]));
    value(
      await dxf.jobs.begin(
        begin({
          ...names,
          target: 'dxf',
          dxf: { layerNames: {}, frameLayerName: 'R', scale: 1 },
        }),
      ),
    );
    expect(dxf.provide).not.toHaveBeenCalled();
    await dxf.jobs.abortAll();
  });

  it('Berichts-PDF: Bilder und Sprünge ohne neue Felder in der Anfrage', async () => {
    const request = {
      pages: [picture('eins', 'zwei'), picture('zwei', null)],
      title: 'Bericht',
      bookmarks: [],
      suggestedName: 'bericht',
    };
    const checked = value(validateReportPdfExport(request));
    let written = new Uint8Array();
    const files = createReportFiles({
      dialogs: {
        pickReportPdfPath: () => Promise.resolve(join(root, 'r.pdf')),
        pickReportCsvPath: () => Promise.resolve(null),
      },
      io: createInlineIoClient(),
      loadFont,
      images: () => Promise.resolve({ ok: true, value: [image] }),
      fs: {
        writeBytes: (_path, content) => {
          written = new Uint8Array(content);
          return Promise.resolve();
        },
      },
      logger,
      now: () => null,
    });
    value(await files.exportPdf(checked));
    expect(count(latin(written), /\/Subtype \/Image/g)).toBe(1);
    expect(count(latin(written), /\/Annots /g)).toBe(1);
  });

  it('Prüfer export:begin: pageIds nur bei PDF und in voller Zahl', () => {
    const check = (patch: Partial<ExchangeIpcRequest<'export:begin'>>) =>
      exchangeRequestValidators['export:begin'](begin(patch)).ok;
    expect(check({})).toBe(true);
    // Beide Felder sind freiwillig (Anfragen wie vor M15).
    expect(check({ pageIds: undefined, imageHashes: undefined })).toBe(true);
    expect(check({ pageIds: ['eins'] })).toBe(false);
    expect(check({ target: 'svg', fileNames: ['a', 'b'] })).toBe(false);
    expect(check({ imageHashes: ['x'] })).toBe(false);
    expect(
      exchangeRequestValidators['export:append']({
        token: 't',
        type: 'pages',
        pages: [picture('eins', 'zwei')],
      }).ok,
    ).toBe(true);
  });
});

describe('Vorlagendatei mit Bild', () => {
  const v1 = JSON.parse(
    readFileSync(
      new URL(
        '../../../packages/core/test/fixtures/m15/vorlage-v1.ecadframe.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as {
    format: string;
    formatVersion: number;
    name: string;
    definition: { titleBlock: { graphics: unknown[] } };
  };
  const withImage = structuredClone(v1);
  withImage.definition.titleBlock.graphics.push({
    kind: 'image',
    origin: { x: 0, y: 0 },
    width: 400,
    height: 300,
    quarterTurns: 0,
    mirrored: false,
    image: image.ref,
  });

  it('Export legt die Daten bei, Import legt sie im Projekt ab', async () => {
    const source = await project();
    value(await source.images.adopt([image]));
    const target = await project();
    const path = join(root, 'vorlage.ecadframe.json');
    const files = (t: Awaited<ReturnType<typeof project>>) =>
      createTitleBlockFiles({
        dialogs: {
          pickTitleBlockImportPath: () => Promise.resolve(path),
          pickTitleBlockExportPath: () => Promise.resolve(path),
        },
        images: t.images,
        logger,
      });
    // So schickt die Oberfläche die Vorlage: Verweise ohne Daten.
    const request = value(documentRequestValidators['title-block:export']({ file: withImage }));
    value(await files(source).exportFile(request.file));
    const written = JSON.parse(readFileSync(path, 'utf8')) as {
      formatVersion: number;
      images: unknown[];
    };
    expect(written.formatVersion).toBe(2);
    expect(written.images).toHaveLength(1);
    const imported = value(await files(target).importFile());
    value(validateTitleBlockFile(imported));
    expect(value(await target.images.getImages([image.ref.hash]))).toEqual([image]);
    // Fehlt das Bild im Projekt, wird nichts geschrieben.
    expect(reasonOf(await files(await project()).exportFile(request.file))).toBe('imageMissing');
  });
});

const fixture = new URL(
  '../../../packages/core/test/fixtures/m15/macro-v2.ecadmacro.json',
  import.meta.url,
);
const macro = (JSON.parse(readFileSync(fixture, 'utf8')) as { macro: Macro }).macro;
const draft = { macro, baseChecksum: 'b'.repeat(64), savedAt: '2026-12-30T10:00:00.000Z' };

describe('Zwischenstand der Makro-Werkstatt', () => {
  it('speichern, anbieten, verwerfen; die Bibliothek sieht ihn nicht', async () => {
    const macroDir = mkdtempSync(join(root, 'macros-'));
    const io = createInlineIoClient();
    const drafts = createMacroDraftStore({ macroDir, io, logger });
    expect(value(await drafts.get(macro.id))).toBeNull();
    value(await drafts.save(draft));
    expect(value(await createMacroDraftStore({ macroDir, io, logger }).get(macro.id))).toEqual(
      draft,
    );
    const library = createMacroStore({
      dir: macroDir,
      io,
      trash: () => Promise.resolve(),
      logger,
    });
    expect(value(await library.list())).toEqual({ macros: [], invalidFiles: [] });
    // Ein ungültiger Stand (leer) lässt den letzten gültigen stehen.
    const empty = { ...macro, content: { ...macro.content, objects: [] } };
    expect((await drafts.save({ ...draft, macro: empty })).ok).toBe(false);
    expect(value(await drafts.get(macro.id))).toEqual(draft);
    value(await drafts.discard(macro.id));
    expect(value(await drafts.get(macro.id))).toBeNull();
    expect(readdirSync(join(macroDir, '.drafts'))).toEqual([]);
  });

  it('fremde oder beschädigte Datei wird nicht übernommen', async () => {
    const macroDir = mkdtempSync(join(root, 'macros-'));
    const drafts = createMacroDraftStore({ macroDir, io: createInlineIoClient(), logger });
    value(await drafts.save(draft));
    const path = join(macroDir, '.drafts', `${macro.id}.json`);
    const good = readFileSync(path, 'utf8');
    for (const bad of ['', 'x', '{}\n{}', good.slice(0, good.length / 2), good.replace('b', 'z')]) {
      writeFileSync(path, bad);
      expect((await drafts.get(macro.id)).ok, bad.slice(0, 20)).toBe(false);
    }
  });

  it('Prüfer macro-draft:*', () => {
    const save = outputRequestValidators['macro-draft:save'];
    expect(save({ draft }).ok).toBe(true);
    expect(save({ draft: { ...draft, baseChecksum: 'x' } }).ok).toBe(false);
    expect(save({ draft: { ...draft, savedAt: 'gestern' } }).ok).toBe(false);
    expect(save({ draft: { ...draft, macro: { ...macro, id: '../x' } } }).ok).toBe(false);
    expect(outputRequestValidators['macro-draft:get']({ macroId: '../../x' }).ok).toBe(false);
  });

  it('übersteht einen harten Abbruch', async () => {
    const script = await bundleForNode(
      new URL('./m15MainDraftChild.ts', import.meta.url),
      root,
      'draftChild.mjs',
    );
    for (const after of [1, 25]) {
      const macroDir = mkdtempSync(join(root, 'kill-'));
      const confirmed = await new Promise<number>((resolve, reject) => {
        const child = spawn(process.execPath, [script, macroDir, fileURLToPath(fixture)], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let errors = '';
        let seen = 0;
        child.stderr.on('data', (chunk: unknown) => (errors += String(chunk)));
        child.stdout.on('data', (chunk: unknown) => {
          out += String(chunk);
          seen = Number(out.slice(0, out.lastIndexOf('\n')).split('\n').pop());
          if (seen >= after) child.kill('SIGKILL');
        });
        child.on('error', reject);
        child.on('close', () => {
          if (seen >= after) resolve(seen);
          else reject(new Error(errors));
        });
      });
      const found = value(
        await createMacroDraftStore({ macroDir, io: createInlineIoClient(), logger }).get(macro.id),
      );
      const saved = Number(found?.macro.name.replace('Stand ', ''));
      expect(saved).toBeGreaterThanOrEqual(confirmed);
      expect(found?.macro.content).toEqual(macro.content);
    }
  }, 120_000);
});
