/** Handler der Kanäle zu Bildern, Drucken, Bibliotheken und Makro-Zwischenstand (M15, contracts/outputModel.ts). */
import { ok } from '@ecad/core';
import {
  ImageIpcInvokeChannels,
  LibraryIpcInvokeChannels,
  PrintIpcInvokeChannels,
  type EcadResult,
  type OutputIpcInvokeChannel,
  type OutputIpcInvokeMap,
} from '@ecad/core/contracts';
import type { ImageService } from '../images/imageService';
import type { LibraryStore } from '../libraries/libraryStore';
import type { MacroDraftStore } from '../macros/draftStore';
import type { PrintJobs } from '../printing/printJobs';

export type OutputIpcHandlers = {
  readonly [C in OutputIpcInvokeChannel]: (
    request: OutputIpcInvokeMap[C]['request'],
  ) => Promise<EcadResult<OutputIpcInvokeMap[C]['response']>>;
};

export const outputChannels: readonly OutputIpcInvokeChannel[] = [
  ...Object.values(ImageIpcInvokeChannels),
  ...Object.values(PrintIpcInvokeChannels),
  ...Object.values(LibraryIpcInvokeChannels),
];

export function createOutputHandlers(deps: {
  readonly images: ImageService;
  readonly print: PrintJobs;
  readonly libraries: LibraryStore;
  readonly drafts: MacroDraftStore;
}): OutputIpcHandlers {
  const { images, print, libraries, drafts } = deps;
  return {
    'image:import': () => images.importImage(),
    'image:get': ({ hashes }) => images.getImages(hashes),
    'image:adopt': async (request) => {
      const adopted = await images.adopt(request.images);
      return adopted.ok ? ok(null) : adopted;
    },
    'print:printers': () => print.printers(),
    'print:begin': (request) => print.begin(request),
    'print:append': (request) => print.append(request),
    'print:finish': ({ token }) => print.finish(token),
    'print:cancel': ({ token }) => print.cancel(token),
    'user-library:list': () => libraries.list(),
    'user-library:get': ({ libraryId }) => libraries.get(libraryId),
    'user-library:pick': () => libraries.pick(),
    'user-library:store': (request) => libraries.store(request.file, request.expectedChecksum),
    'user-library:remove': ({ libraryId }) => libraries.remove(libraryId),
    'macro-draft:get': ({ macroId }) => drafts.get(macroId),
    'macro-draft:save': ({ draft }) => drafts.save(draft),
    'macro-draft:discard': ({ macroId }) => drafts.discard(macroId),
  };
}
