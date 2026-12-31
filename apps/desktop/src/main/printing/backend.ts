/**
 * Der einzige Ort, der `webContents.print` und `printToPDF` aufruft (ADR 0092, Wächtertest). Ein unsichtbares Fenster
 * je Ausgabe, ohne Skript, Preload und IPC, mit eigener Sitzung im Arbeitsspeicher, ohne Netz. Die Sitzung liefert nur,
 * was `printFiles.ts` freigibt.
 */
import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { ecadError, err, ok } from '@ecad/core';
import {
  PageFormats,
  type EcadResult,
  type ImageBytesProvider,
  type Logger,
  type PageFormatId,
  type PrintAbortSignal,
  type PrintBackend,
  type PrintJob,
  type PrintTarget,
} from '@ecad/core/contracts';
import { createQueue } from '../plugins/files';
import { AppScheme } from '../protocol/appUrls';
import { hardenSession } from '../window';
import { PrintDocumentUrl, printFile, printResponse, type PrintContent } from './printFiles';

export const PrintPartition = 'ecad-print';
/** Ein Treiber, der nicht antwortet, hält den Auftrag nicht für immer. */
const PrintTimeoutMs = 10 * 60 * 1000;

/** Von Chromium benannt; alle anderen Formate gehen als Maß in Mikrometern. */
const NamedPaper: Partial<Record<PageFormatId, 'A3' | 'A4'>> = { A3: 'A3', A4: 'A4' };

/** Optionen eines Druckauftrags: wirkliche Größe, ohne Rand; Chromium skaliert nie. */
export function printOptions(
  job: PrintJob,
  target: Extract<PrintTarget, { type: 'printer' }>,
): Electron.WebContentsPrintOptions {
  const { width, height } = PageFormats[job.paper];
  return {
    silent: true,
    printBackground: true,
    deviceName: target.printerName,
    color: target.color,
    copies: target.copies,
    duplexMode: target.duplex,
    pageSize: NamedPaper[job.paper] ?? { width: width * 10, height: height * 10 },
    landscape: job.orientation === 'landscape',
    margins: { marginType: 'none' },
    scaleFactor: 100,
  };
}

export interface ElectronPrintBackendDeps {
  /** Fenster der App; nur zum Auflisten der Drucker. */
  readonly listContents: () => WebContents | null;
  readonly loadFont: () => Promise<Uint8Array>;
  /** Testläufe (`ECAD_E2E_WINDOW=background`) schicken nie etwas an einen Drucker. */
  readonly suppressPrinting: boolean;
  readonly logger: Logger;
}

/** `printFileFailed`: die PDF-Ausgabe, bei der kein Drucker beteiligt ist. */
type FailureReason = 'printFailed' | 'printFileFailed';

const failed = (detail: string, reason: FailureReason = 'printFailed'): EcadResult<never> =>
  err(ecadError('INTERNAL', { reason }, detail));

const cancelledResult = (): EcadResult<never> => err(ecadError('CANCELLED'));

export function createElectronPrintBackend(deps: ElectronPrintBackendDeps): PrintBackend {
  const queue = createQueue();
  let content: PrintContent | null = null;
  let own: Promise<Session> | null = null;

  const createPrintSession = async (): Promise<Session> => {
    // Ohne `persist:` nur im Arbeitsspeicher.
    const created = session.fromPartition(PrintPartition, { cache: false });
    hardenSession(created, undefined, deps.logger, (url) => printFile(content, url) !== null);
    created.setDevicePermissionHandler(() => false);
    created.on('will-download', (event) => {
      event.preventDefault();
    });
    // Proxy ins Leere: auch was an `webRequest` vorbeiginge, erreicht nichts.
    await created.setProxy({
      mode: 'fixed_servers',
      proxyRules: 'http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9',
      proxyBypassRules: '<-loopback>',
    });
    created.protocol.handle(AppScheme, (request) => printResponse(content, request));
    return created;
  };
  /** Gemerkt wird das Versprechen: Nach einem Abbruch beim Einrichten richtet der nächste Auftrag nicht doppelt ein. */
  const printSession = (): Promise<Session> =>
    (own ??= createPrintSession().catch((cause: unknown) => {
      own = null;
      throw cause;
    }));

  /**
   * Lädt das Dokument in ein neues Fenster, das danach wieder verschwindet. Nacheinander. Ein Abbruch wartet nicht
   * auf Chromium: Er beendet das Fenster und gibt die Warteschlange frei.
   */
  const withWindow = <T>(
    html: string,
    images: ImageBytesProvider,
    signal: PrintAbortSignal | undefined,
    reason: FailureReason,
    use: (contents: WebContents) => Promise<EcadResult<T>>,
  ): Promise<EcadResult<T>> =>
    queue(async () => {
      if (signal?.aborted === true) return cancelledResult();
      let win: BrowserWindow | null = null;
      /** Ergebnis steht fest: die noch laufende Arbeit darf kein Fenster mehr anlegen. */
      let over = false;
      let abort = (): void => undefined;
      const aborted = new Promise<EcadResult<T>>((resolve) => {
        abort = () => {
          resolve(cancelledResult());
        };
      });
      signal?.addEventListener('abort', abort);
      /** Als Funktion: Der Wert ändert sich, während gewartet wird. */
      const stopped = (): boolean => over || signal?.aborted === true;
      const work = async (): Promise<EcadResult<T>> => {
        const font = await deps.loadFont();
        const own = await printSession();
        if (stopped()) return cancelledResult();
        content = { html, images, font };
        win = new BrowserWindow({
          show: false,
          focusable: false,
          skipTaskbar: true,
          webPreferences: {
            session: own,
            javascript: false,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
            webviewTag: false,
            spellcheck: false,
            webgl: false,
            disableDialogs: true,
            backgroundThrottling: false,
          },
        });
        await win.loadURL(PrintDocumentUrl);
        if (stopped()) return cancelledResult();
        return use(win.webContents);
      };
      try {
        return await Promise.race([work(), aborted]);
      } catch (cause) {
        deps.logger.warn('print window failed', { cause });
        return failed('print window failed', reason);
      } finally {
        over = true;
        signal?.removeEventListener('abort', abort);
        const open = win as BrowserWindow | null;
        if (open !== null && !open.isDestroyed()) open.destroy();
        content = null;
      }
    });

  return {
    async printers() {
      const contents = deps.listContents();
      if (contents === null) return [];
      const printers = await contents.getPrintersAsync();
      return printers.map(({ name, displayName }) => ({ name, displayName: displayName || name }));
    },

    print(job, html, images, target, signal) {
      if (deps.suppressPrinting) {
        deps.logger.warn('print suppressed in test run', {});
        return Promise.resolve(err(ecadError('CANCELLED')));
      }
      return withWindow<null>(
        html,
        images,
        signal,
        'printFailed',
        (contents) =>
          new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve(failed('print timeout'));
            }, PrintTimeoutMs);
            const stop = (): void => {
              clearTimeout(timer);
            };
            signal?.addEventListener('abort', stop);
            contents.print(printOptions(job, target), (success, reason) => {
              stop();
              signal?.removeEventListener('abort', stop);
              if (success) resolve(ok(null));
              else if (reason === 'cancelled') resolve(err(ecadError('CANCELLED')));
              else resolve(failed(reason));
            });
          }),
      );
    },

    toPdf(_job, html, images, signal) {
      // Das Papiermaß steht im Dokument (`@page`), auch für verschiedene Blätter.
      return withWindow<Uint8Array>(html, images, signal, 'printFileFailed', async (contents) =>
        ok(
          new Uint8Array(
            await contents.printToPDF({
              preferCSSPageSize: true,
              printBackground: true,
              margins: { top: 0, bottom: 0, left: 0, right: 0 },
            }),
          ),
        ),
      );
    },
  };
}
