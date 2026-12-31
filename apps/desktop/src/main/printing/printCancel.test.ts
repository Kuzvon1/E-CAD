// M15-Review W2: Abbruch beendet das laufende Druckfenster; der Auftrag endet mit `CANCELLED`.
import { describe, expect, it, vi } from 'vitest';
import type { PrintBackend, PrintJob, PrintTarget } from '@ecad/core/contracts';
import { createElectronPrintBackend } from './backend';
import { createLogger, createMemorySink } from '../logging/logger';
import { createPrintJobs } from './printJobs';

const state = vi.hoisted(() => ({
  windows: [] as { destroyed: boolean }[],
  prints: 0,
  /** So viele Teilaufträge gelingen, der nächste antwortet nie. */
  succeed: 0,
}));

vi.mock('electron', () => ({
  BrowserWindow: class {
    destroyed = false;
    constructor() {
      state.windows.push(this);
    }
    loadURL = () => Promise.resolve();
    destroy = () => {
      this.destroyed = true;
    };
    isDestroyed = () => this.destroyed;
    webContents = {
      print: (_options: unknown, done: (success: boolean, reason: string) => void) => {
        if (state.prints++ < state.succeed) done(true, '');
      },
    };
  },
  session: {
    fromPartition: () => ({
      setDevicePermissionHandler: () => undefined,
      setProxy: () => Promise.resolve(),
      on: () => undefined,
      protocol: { handle: () => undefined },
    }),
  },
}));
vi.mock('../window', () => ({ hardenSession: () => undefined }));

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'print' });

const sheet = { items: [] } as never;
const part = {
  paper: 'A4',
  orientation: 'landscape',
  sheets: [{ index: 0 }],
} as unknown as PrintJob;
const target = {
  type: 'printer',
  printerName: 'P',
  color: true,
  copies: 1,
  duplex: 'simplex',
} as unknown as PrintTarget;

function setup() {
  state.windows.length = 0;
  state.prints = 0;
  const backend: PrintBackend = {
    ...createElectronPrintBackend({
      listContents: () => null,
      loadFont: () => Promise.resolve(new Uint8Array()),
      suppressPrinting: false,
      logger,
    }),
    printers: () => Promise.resolve([{ name: 'P', displayName: 'P' }]),
  };
  return createPrintJobs({
    backend: () => backend,
    dialogs: { pickPrintFilePath: () => Promise.resolve(null) },
    io: { run: () => Promise.resolve({ ok: true, value: '<html></html>' }) } as never,
    images: () => Promise.resolve({ ok: true, value: [] }),
    logger,
  });
}

describe('Druckauftrag abbrechen', () => {
  it('zerstört das hängende Druckfenster, schickt nichts Weiteres und nennt die Zahl', async () => {
    state.succeed = 1;
    const jobs = setup();
    const begun = await jobs.begin({ jobs: [part, part, part], target, imageHashes: [] });
    if (!begun.ok) throw new Error(begun.error.code);
    const { token } = begun.value;
    await jobs.append({ token, pages: [sheet, sheet, sheet] });
    const finishing = jobs.finish(token);
    await vi.waitFor(() => {
      expect(state.prints).toBe(2);
    });
    await jobs.cancel(token);
    expect(await finishing).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED', params: { count: 1 } },
    });
    expect(state.windows.map((w) => w.destroyed)).toEqual([true, true]);
    expect(state.prints).toBe(2);
    // Die Warteschlange ist frei: ein neuer Auftrag läuft durch.
    state.succeed = 99;
    const again = await jobs.begin({ jobs: [part], target, imageHashes: [] });
    if (!again.ok) throw new Error(again.error.code);
    await jobs.append({ token: again.value.token, pages: [sheet] });
    expect(await jobs.finish(again.value.token)).toEqual({ ok: true, value: { printedSheets: 1 } });
  });
});
