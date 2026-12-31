// M15-Review G2: Scheitert die PDF-Ausgabe, ist nicht der Drucker schuld.
import { describe, expect, it, vi } from 'vitest';
import type { PrintJob } from '@ecad/core/contracts';
import { createI18n } from '../../shared/i18n';
import { describeError } from '../../renderer/errors';
import { createLogger, createMemorySink } from '../logging/logger';
import { createElectronPrintBackend } from './backend';

vi.mock('electron', () => ({
  BrowserWindow: class {
    loadURL = () => Promise.resolve();
    destroy = () => undefined;
    isDestroyed = () => false;
    webContents = { printToPDF: () => Promise.reject(new Error('boom')) };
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

describe('gescheiterte PDF-Ausgabe', () => {
  it.each(['de', 'en'] as const)(
    '%s: eigener Grund, die Meldung nennt keinen Drucker',
    async (l) => {
      const backend = createElectronPrintBackend({
        listContents: () => null,
        loadFont: () => Promise.resolve(new Uint8Array()),
        suppressPrinting: false,
        logger: createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'print' }),
      });
      const result = await backend.toPdf({} as PrintJob, '<html></html>', () => null);
      if (result.ok) throw new Error('unerwartet');
      expect(result.error.params?.['reason']).toBe('printFileFailed');
      const i18n = createI18n(l);
      const text = describeError(
        (key, params) => i18n.t(key, params ?? {}),
        (key) => i18n.exists(key),
        result.error,
      );
      expect(text).toContain('PDF');
      expect(text).not.toMatch(/Drucker|printer/i);
    },
  );
});
