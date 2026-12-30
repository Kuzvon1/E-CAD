/**
 * Bilder in Main (M15, ADR 0094): wählen, im Worker prüfen, in der Arbeitskopie ablegen, für Ausgaben festhalten.
 * Fremde Dateien und Daten aus dem Renderer werden hier nie gedeutet, nur an den Worker gereicht.
 */
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ImageLimits,
  type EcadResult,
  type ImageAsset,
  type ImageIpcInvokeMap,
  type IoWorkerClient,
  type Logger,
} from '@ecad/core/contracts';
import type { ProjectController } from '../project/ProjectController';

export interface ImageDialogs {
  pickImagePath(): Promise<string | null>;
}

export interface ImageFileSystem {
  /** Größe einer regulären Datei; wirft sonst. */
  fileSize(path: string): Promise<number>;
  readBytes(path: string): Promise<Uint8Array>;
}

export const nodeImageFileSystem: ImageFileSystem = {
  async fileSize(path) {
    const info = await stat(path);
    if (!info.isFile()) throw new Error('not a file');
    return info.size;
  },
  readBytes: async (path) => new Uint8Array(await readFile(path)),
};

export interface ImageServiceDeps {
  readonly dialogs: ImageDialogs;
  readonly io: IoWorkerClient;
  readonly controller: Pick<ProjectController, 'getSessionId' | 'putImages' | 'getImages'>;
  readonly fs?: ImageFileSystem;
  readonly logger: Logger;
}

export interface ImageService {
  importImage(): Promise<EcadResult<ImageIpcInvokeMap['image:import']['response']>>;
  getImages(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>>;
  /** Prüft fremde Bilder im Worker und legt sie ab; vor dem Befehl, der auf sie verweist. */
  adopt(images: readonly ImageAsset[]): Promise<EcadResult<null>>;
  /** Für Ausgaben: die vorhandenen Bilder; fehlende lässt die Ausgabe als Rahmen mit Kreuz erscheinen. */
  available(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>>;
}

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

export function createImageService(deps: ImageServiceDeps): ImageService {
  const { controller, io, logger } = deps;
  const fs = deps.fs ?? nodeImageFileSystem;
  const noProject = () => err(ecadError('NO_PROJECT_OPEN'));

  return {
    async importImage() {
      const sessionId = controller.getSessionId();
      if (sessionId === null) return noProject();
      const path = await deps.dialogs.pickImagePath();
      if (path === null) return err(ecadError('CANCELLED'));
      let bytes: Uint8Array;
      try {
        // Größe VOR dem Lesen prüfen (Speicherschutz).
        if ((await fs.fileSize(path)) > ImageLimits.maxSourceBytes) return failed('imageTooLarge');
        bytes = await fs.readBytes(path);
      } catch (cause) {
        logger.warn('image import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      if (bytes.length > ImageLimits.maxSourceBytes) return failed('imageTooLarge');
      const read = await io.run('readImage', { bytes });
      if (!read.ok) return read;
      const stored = await controller.putImages([read.value.asset], sessionId);
      return stored.ok ? ok({ ...read.value, fileName: basename(path) }) : stored;
    },

    getImages: (hashes) => controller.getImages(hashes),

    async adopt(images) {
      const sessionId = controller.getSessionId();
      if (sessionId === null) return noProject();
      // Einzeln, damit die Zeitgrenze des Workers je Bild gilt.
      for (const image of images) {
        const checked = await io.run('verifyImages', { images: [image] });
        if (!checked.ok) return checked;
      }
      return controller.putImages(images, sessionId);
    },

    async available(hashes) {
      if (hashes.length === 0) return ok([]);
      const all = await controller.getImages(hashes);
      if (all.ok || all.error.params?.['reason'] !== 'imageMissing') return all;
      const found: ImageAsset[] = [];
      for (const hash of hashes) {
        const one = await controller.getImages([hash]);
        if (one.ok) found.push(...one.value);
        else if (one.error.params?.['reason'] !== 'imageMissing') return one;
      }
      return ok(found);
    },
  };
}

/** Prüfsummen aller Bildbefehle, ohne Doppel. */
export function imageHashesOf(
  pages: readonly {
    readonly items: readonly {
      readonly commands: readonly {
        readonly op: string;
        readonly image?: { readonly hash: string };
      }[];
    }[];
  }[],
): string[] {
  const hashes = new Set<string>();
  for (const page of pages) {
    for (const item of page.items) {
      for (const command of item.commands) {
        if (command.op === 'image' && command.image !== undefined) hashes.add(command.image.hash);
      }
    }
  }
  return [...hashes];
}
