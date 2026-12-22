/**
 * Einstieg des Ein-/Ausgabe-Workers (`node:worker_threads`, ADR 0055). Wird von electron-vite als eigene Datei
 * gebaut (`?modulePath` in index.ts). Anfragen laufen nacheinander.
 */
import { parentPort } from 'node:worker_threads';
import type { IoWorkerRequest, IoWorkerResponse } from '@ecad/core/contracts';
import { createIoTaskHandler, transferableResult } from './tasks';

const port = parentPort;
if (port !== null) {
  const handle = createIoTaskHandler();
  port.on('message', (request: IoWorkerRequest) => {
    const { result, transfer } = transferableResult(handle(request));
    const response: IoWorkerResponse = { id: request.id, result };
    port.postMessage(response, transfer);
  });
}
