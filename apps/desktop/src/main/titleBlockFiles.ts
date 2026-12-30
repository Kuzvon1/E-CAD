import { readFile, stat } from 'node:fs/promises';
import {
  ecadError,
  err,
  fromEmbeddedImages,
  ok,
  templateImageRefs,
  toEmbeddedImages,
  validateTitleBlockTemplateFile,
} from '@ecad/core';
import {
  ImageLimits,
  TitleBlockFormat,
  TitleBlockLimits,
  type EcadResult,
  type ImageAsset,
  type Logger,
  type TitleBlockTemplateFile,
} from '@ecad/core/contracts';
import { writeTextAtomic } from './symbolLibraryFiles';

/** Dateidialoge für Schriftfeld-Vorlagen (Pfade bleiben in Main, ADR 0013). */
export interface TitleBlockFileDialogs {
  pickTitleBlockImportPath(): Promise<string | null>;
  pickTitleBlockExportPath(suggestedFileName: string): Promise<string | null>;
}

/** Dateizugriff (in Tests ersetzbar). */
export interface TitleBlockFileSystem {
  fileSize(path: string): Promise<number>;
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
}

export const nodeTitleBlockFileSystem: TitleBlockFileSystem = {
  fileSize: async (path) => (await stat(path)).size,
  readText: (path) => readFile(path, 'utf8'),
  writeText: writeTextAtomic,
};

/** Bilder des Projekts: beim Import ablegen, beim Export beilegen (ADR 0095). */
export interface TitleBlockImages {
  adopt(images: readonly ImageAsset[]): Promise<EcadResult<null>>;
  getImages(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>>;
}

export interface TitleBlockFiles {
  /** Dialog → lesen → prüfen. `CANCELLED` bei Abbruch, `INVALID_TEMPLATE_FILE` bei ungültiger Datei. */
  importFile(): Promise<EcadResult<TitleBlockTemplateFile>>;
  /** Dialog → schreiben. */
  exportFile(file: TitleBlockTemplateFile): Promise<EcadResult<null>>;
}

const fileExtension = `.${TitleBlockFormat.fileExtension}`;

/** Dateiname ohne unzulässige Zeichen, mit Endung `.ecadframe.json`. */
export function toTitleBlockFileName(name: string): string {
  // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return `${cleaned.length > 0 ? cleaned : 'template'}${fileExtension}`;
}

export function createTitleBlockFiles(deps: {
  readonly dialogs: TitleBlockFileDialogs;
  readonly fs?: TitleBlockFileSystem;
  readonly images: TitleBlockImages;
  readonly logger: Logger;
}): TitleBlockFiles {
  const fs = deps.fs ?? nodeTitleBlockFileSystem;
  const invalid = (detail: string): EcadResult<never> =>
    err(ecadError('INVALID_TEMPLATE_FILE', undefined, detail));

  /** Geschrieben wird der kleinste Stand, der den Inhalt trägt: ohne Bilder wie 0.14.0. */
  const withImages = async (
    request: TitleBlockTemplateFile,
  ): Promise<EcadResult<TitleBlockTemplateFile>> => {
    const hashes = [...new Set(templateImageRefs(request.definition).map((ref) => ref.hash))];
    const { format, name, definition } = request;
    if (hashes.length === 0) {
      return ok({ format, formatVersion: TitleBlockFormat.version, name, definition });
    }
    const assets = await deps.images.getImages(hashes);
    if (!assets.ok) return assets;
    const total = assets.value.reduce((sum, asset) => sum + asset.bytes.length, 0);
    if (total > ImageLimits.maxEmbeddedBytes) {
      return err(ecadError('VALIDATION_FAILED', { reason: 'imageTooLarge' }, 'too large to embed'));
    }
    return ok({
      format,
      formatVersion: TitleBlockFormat.fileVersion,
      name,
      definition,
      images: toEmbeddedImages(assets.value),
    });
  };
  return {
    async importFile() {
      const path = await deps.dialogs.pickTitleBlockImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      let text: string;
      let size: number;
      try {
        size = await fs.fileSize(path);
        if (size > TitleBlockLimits.maxFileBytesWithImages) return invalid('file too large');
        text = await fs.readText(path);
      } catch (cause) {
        deps.logger.warn('title block import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return invalid('not valid JSON');
      }
      // Ladetoleranz (ADR 0023): unbekannte Felder entfernen und protokollieren (kein Warnfeld im IPC).
      const checked = validateTitleBlockTemplateFile(parsed, { unknownFields: 'strip' });
      if (!checked.ok) {
        if (checked.error.params?.['reason'] === 'unsupportedVersion') {
          return invalid('format version too new');
        }
        return invalid(checked.error.detail ?? 'invalid template');
      }
      // Die größere Grenze gilt nur für Dateien mit Bildern.
      if (size > TitleBlockLimits.maxFileBytes && (checked.value.value.images?.length ?? 0) === 0) {
        return invalid('file too large');
      }
      if (checked.value.strippedFields.length > 0) {
        deps.logger.warn('title block import: unknown fields ignored', {
          fields: checked.value.strippedFields,
        });
      }
      const { images } = checked.value.value;
      if (images !== undefined && images.length > 0) {
        // Daten zuerst: Der Befehl, der die Vorlage anlegt, verlangt sie (ADR 0094).
        const stored = await deps.images.adopt(fromEmbeddedImages(images));
        if (!stored.ok) return stored;
      }
      return ok(checked.value.value);
    },
    async exportFile(request) {
      const complete = await withImages(request);
      if (!complete.ok) return complete;
      const file = complete.value;
      const path = await deps.dialogs.pickTitleBlockExportPath(toTitleBlockFileName(file.name));
      if (path === null) return err(ecadError('CANCELLED'));
      const target = path.toLowerCase().endsWith('.json') ? path : `${path}${fileExtension}`;
      try {
        await fs.writeText(target, `${JSON.stringify(file, null, 2)}\n`);
      } catch (cause) {
        deps.logger.warn('title block export failed', { cause });
        return err(ecadError('SAVE_FAILED', undefined, 'write failed'));
      }
      return ok(null);
    },
  };
}
