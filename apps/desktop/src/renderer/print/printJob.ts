/** Druckauftrag aus dem Renderer: `begin`, Blätter in Stücken, `finish`; bei Abbruch oder Fehler `cancel`. */
import { ecadError } from '@ecad/core';
import {
  ExportJobLimits,
  type EcadError,
  type EcadPrintApi,
  type PageDisplayList,
  type PrintJob,
  type PrintTarget,
} from '@ecad/core/contracts';

export interface PrintRequest {
  readonly jobs: readonly PrintJob[];
  readonly target: PrintTarget;
  /** Baut das Blatt zum Eingabeindex des Plans (`PlannedPrintSheet.index`). */
  readonly build: (index: number) => PageDisplayList;
  readonly imageHashes: readonly string[];
}

export type PrintOutcome =
  | { readonly status: 'done'; readonly printedSheets: number; readonly brokenImages?: number }
  /** `printedSheets`: schon an den Drucker übergeben, nur wenn größer als 0. */
  | { readonly status: 'cancelled'; readonly printedSheets?: number }
  | { readonly status: 'error'; readonly error: EcadError };

export interface PrintRunOptions {
  readonly isCancelled: () => boolean;
  /** Meldet den Abbruch, auch während Main schon druckt. */
  readonly signal?: AbortSignal;
  readonly onProgress: (done: number, total: number) => void;
  /** Gibt die Oberfläche frei. */
  readonly pause?: () => Promise<void>;
}

const nextTask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

export async function runPrint(
  api: EcadPrintApi,
  request: PrintRequest,
  options: PrintRunOptions,
): Promise<PrintOutcome> {
  const { isCancelled, signal, onProgress, pause = nextTask } = options;
  const indices = request.jobs.flatMap((job) => job.sheets.map((sheet) => sheet.index));
  const total = indices.length;
  const begun = await api.beginPrint({
    jobs: request.jobs,
    target: request.target,
    imageHashes: request.imageHashes,
  });
  if (!begun.ok) {
    return begun.error.code === 'CANCELLED'
      ? { status: 'cancelled' }
      : { status: 'error', error: begun.error };
  }
  const { token } = begun.value;
  const abort = async (outcome: PrintOutcome): Promise<PrintOutcome> => {
    await api.cancelPrint({ token });
    return outcome;
  };
  try {
    let done = 0;
    let carried: PageDisplayList | null = null;
    onProgress(0, total);
    while (done < total) {
      await pause();
      if (isCancelled()) return await abort({ status: 'cancelled' });
      const pages: PageDisplayList[] = [];
      let commands = 0;
      while (pages.length < ExportJobLimits.maxPagesPerAppend && done + pages.length < total) {
        const page: PageDisplayList = carried ?? request.build(indices[done + pages.length] ?? 0);
        carried = null;
        const size = page.items.reduce((sum, item) => sum + item.commands.length, 0);
        if (pages.length > 0 && commands + size > ExportJobLimits.maxCommandsPerAppend) {
          carried = page;
          break;
        }
        commands += size;
        pages.push(page);
      }
      const appended = await api.appendPrint({ token, pages });
      if (!appended.ok) {
        return await abort(
          isCancelled() ? { status: 'cancelled' } : { status: 'error', error: appended.error },
        );
      }
      done += pages.length;
      onProgress(done, total);
    }
    await pause();
    if (isCancelled()) return await abort({ status: 'cancelled' });
    const stop = (): void => {
      void api.cancelPrint({ token });
    };
    signal?.addEventListener('abort', stop);
    const finished = await api.finishPrint({ token }).finally(() => {
      signal?.removeEventListener('abort', stop);
    });
    if (!finished.ok) {
      if (finished.error.code !== 'CANCELLED') {
        return await abort({ status: 'error', error: finished.error });
      }
      const count = finished.error.params?.['count'];
      return await abort(
        typeof count === 'number' && count > 0
          ? { status: 'cancelled', printedSheets: count }
          : { status: 'cancelled' },
      );
    }
    return { status: 'done', ...finished.value };
  } catch (cause) {
    return await abort({
      status: 'error',
      error: ecadError('INTERNAL', undefined, cause instanceof Error ? cause.message : ''),
    });
  }
}
