import type {
  EcadResult,
  IoWorkerRequest,
  IoWorkerTask,
  IoWorkerTaskMap,
} from '@ecad/core/contracts';
import { createPdfSlot, type MainIoClient } from '../../src/main/worker/client';
import { createIoTaskHandler, type IoTaskOptions } from '../../src/main/worker/tasks';

/** Führt die Worker-Aufgaben im Testthread aus; Eingaben und Ergebnisse werden wie beim Thread kopiert. */
export function createInlineIoClient(options: IoTaskOptions = {}): MainIoClient {
  const handle = createIoTaskHandler(options);
  let id = 0;
  return {
    pdfSlot: createPdfSlot(),
    run<T extends IoWorkerTask>(task: T, input: IoWorkerTaskMap[T]['input']) {
      const request = { id: ++id, task, input: structuredClone(input) };
      const result = handle(request as unknown as IoWorkerRequest);
      return Promise.resolve(structuredClone(result) as EcadResult<IoWorkerTaskMap[T]['output']>);
    },
    dispose: () => Promise.resolve(),
  };
}
