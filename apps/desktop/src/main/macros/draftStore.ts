/**
 * Zwischenstand der Makro-Werkstatt gegen Absturz (ADR 0098): `<userData>/macros/.drafts/<id>.json`. Erste Zeile die
 * Angaben als JSON, danach das Makro wie in der Makrodatei; so prüft der Worker es mit demselben Leser. Die Datei gilt
 * beim Lesen als fremd. Geschrieben wird daneben, mit `fsync`, dann umbenannt: Ein harter Abbruch lässt den letzten
 * vollständigen Stand stehen.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  MacroLimits,
  type EcadResult,
  type IoWorkerClient,
  type Logger,
  type MacroDraft,
} from '@ecad/core/contracts';
import { createQueue, readPlainFile, writeNewFile } from '../plugins/files';
import { macroReadReason } from './macroStore';
import { serializeMacro } from './serialize';

export interface MacroDraftStore {
  get(macroId: string): Promise<EcadResult<MacroDraft | null>>;
  /** Geprüft wird genau das, was gespeichert wird; ein ungültiger Stand lässt den vorigen stehen. */
  save(draft: MacroDraft): Promise<EcadResult<null>>;
  discard(macroId: string): Promise<EcadResult<null>>;
}

const HeaderMaxBytes = 1_024;
const checksumRe = /^[0-9a-f]{64}$/;

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

function parseHeader(line: string): Pick<MacroDraft, 'baseChecksum' | 'savedAt'> | null {
  try {
    const value = JSON.parse(line) as { baseChecksum?: unknown; savedAt?: unknown } | null;
    const { baseChecksum, savedAt } = value ?? {};
    return typeof baseChecksum === 'string' &&
      checksumRe.test(baseChecksum) &&
      typeof savedAt === 'string' &&
      savedAt.length <= 40 &&
      !Number.isNaN(Date.parse(savedAt))
      ? { baseChecksum, savedAt }
      : null;
  } catch {
    return null;
  }
}

export function createMacroDraftStore(deps: {
  /** Ordner der Makrobibliothek. */
  readonly macroDir: string;
  readonly io: IoWorkerClient;
  readonly logger: Logger;
}): MacroDraftStore {
  const dir = join(deps.macroDir, '.drafts');
  const queue = createQueue();
  /** Die ID ist vom Prüfer als UUID bestätigt und damit ein sicherer Dateiname. */
  const pathOf = (id: string): string => join(dir, `${id}.json`);

  const guarded = <T>(reason: string, task: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> =>
    queue(async () => {
      try {
        return await task();
      } catch (cause) {
        deps.logger.warn('macro draft failed', { cause });
        return err(ecadError('SAVE_FAILED', { reason }, 'draft access failed'));
      }
    });

  return {
    get: (macroId) =>
      guarded<MacroDraft | null>('macroWrite', async () => {
        const file = await readPlainFile(
          pathOf(macroId),
          MacroLimits.fileMaxBytes + HeaderMaxBytes,
        );
        if (!file.ok) {
          return file.problem === 'missing' ? ok(null) : failed(macroReadReason[file.problem]);
        }
        const end = file.bytes.indexOf(0x0a);
        const header =
          end < 0 || end > HeaderMaxBytes ? null : parseHeader(file.bytes.toString('utf8', 0, end));
        if (header === null) return failed('macroInvalid');
        const read = await deps.io.run('readMacro', {
          bytes: new Uint8Array(file.bytes.subarray(end + 1)),
          unknownFields: 'reject',
        });
        if (!read.ok) return read;
        return read.value.macro.id === macroId
          ? ok({ macro: read.value.macro, ...header })
          : failed('macroInvalid');
      }),

    save: (draft) =>
      guarded('macroWrite', async () => {
        const macro = serializeMacro(draft.macro);
        if (macro === null) return failed('macroTooLarge');
        const checked = await deps.io.run('summarizeMacro', { bytes: macro });
        if (!checked.ok) return checked;
        const header = JSON.stringify({
          baseChecksum: draft.baseChecksum,
          savedAt: draft.savedAt,
        });
        await mkdir(dir, { recursive: true });
        const temp = join(dir, `.${randomUUID()}.tmp`);
        try {
          await writeNewFile(temp, Buffer.concat([Buffer.from(`${header}\n`, 'utf8'), macro]));
          await rename(temp, pathOf(draft.macro.id));
        } catch (cause) {
          await rm(temp, { force: true }).catch(() => undefined);
          throw cause;
        }
        return ok(null);
      }),

    discard: (macroId) =>
      guarded('macroDelete', async () => {
        await rm(pathOf(macroId), { force: true });
        return ok(null);
      }),
  };
}
