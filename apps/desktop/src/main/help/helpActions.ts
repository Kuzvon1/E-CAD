/** Menü „Hilfe“ (M12 T4): Protokollordner, Diagnosepaket mit Vorschau, Lizenzen, Über. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { app, dialog, screen, shell, type BrowserWindow } from 'electron';
import type { DocumentSnapshot, EcadResult, Logger } from '@ecad/core/contracts';
import { listCrashDumps } from '../crash/crashDumps';
import type { DeliveryDialogs } from '../deliveryDialogs';
import { buildDiagnosticsReport, countProject, readLogEntries } from '../diagnostics/report';
import type { MainI18n } from '../i18n/mainI18n';
import { showTextWindow } from './textWindow';

export interface HelpDeps {
  readonly getWindow: () => BrowserWindow | null;
  readonly i18n: MainI18n;
  readonly dialogs: DeliveryDialogs;
  readonly getSnapshot: () => Promise<EcadResult<DocumentSnapshot>>;
  readonly logDir: string;
  readonly crashDumpDir: string;
  /** `out/renderer/licenses`. */
  readonly licenseDir: string;
  readonly background: boolean;
  readonly logger: Logger;
}

export interface HelpActions {
  openLogs(): Promise<void>;
  saveDiagnostics(): Promise<void>;
  showLicenses(): Promise<void>;
  showAbout(): Promise<void>;
}

/** Alle beigelegten Lizenztexte, dazu die Lizenz von Electron neben dem Programm. */
export function licenseText(licenseDir: string, programDir: string): string {
  const files = readdirSync(licenseDir)
    .sort()
    .map((name) => join(licenseDir, name));
  const electron = join(programDir, 'LICENSE.electron.txt');
  if (existsSync(electron)) files.push(electron);
  return files
    .map(
      (path) =>
        `===== ${path.slice(dirname(path).length + 1)} =====\n\n${readFileSync(path, 'utf8')}`,
    )
    .join('\n\n');
}

export function createHelpActions(deps: HelpDeps): HelpActions {
  const { i18n, dialogs, logger } = deps;
  const t = i18n.t;
  const window = () => ({ parent: deps.getWindow(), background: deps.background });
  let busy = false;
  /** Ein Fenster der Hilfe zur Zeit; Fehler nur ins Protokoll. */
  const once = (action: () => Promise<void>) => async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await action();
    } catch (cause) {
      logger.error('help action failed', { cause });
    } finally {
      busy = false;
    }
  };

  const collect = async () => {
    const snapshot = await deps.getSnapshot();
    return buildDiagnosticsReport({
      createdAt: new Date().toISOString(),
      app: { version: app.getVersion(), packaged: app.isPackaged, language: i18n.language },
      system: {
        platform: process.platform,
        release: release(),
        arch: process.arch,
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        memoryMb: Math.round(totalmem() / (1024 * 1024)),
        displays: screen.getAllDisplays().map((display) => ({
          width: display.size.width,
          height: display.size.height,
          scaleFactor: display.scaleFactor,
        })),
        gpu: { ...app.getGPUFeatureStatus() },
      },
      project: snapshot.ok ? countProject(snapshot.value) : null,
      crashDumps: listCrashDumps(deps.crashDumpDir).map((dump) => ({
        time: new Date(dump.mtimeMs).toISOString(),
        bytes: dump.bytes,
      })),
      log: readLogEntries(deps.logDir),
    });
  };

  return {
    async openLogs() {
      mkdirSync(deps.logDir, { recursive: true });
      const failure = await shell.openPath(deps.logDir);
      if (failure !== '') logger.warn('could not open log folder', { detail: failure });
    },
    saveDiagnostics: once(async () => {
      const text = `${JSON.stringify(await collect(), null, 2)}\n`;
      const chosen = await showTextWindow(window(), {
        title: t('delivery.diagnostics.title'),
        intro: t('delivery.diagnostics.intro'),
        text,
        buttons: [
          { id: 'save', label: t('delivery.diagnostics.save') },
          { id: 'cancel', label: t('delivery.diagnostics.cancel') },
        ],
      });
      if (chosen !== 'save') return;
      const options = {
        title: t('delivery.diagnostics.saveTitle'),
        defaultPath: `ecad-studio-diagnose-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: t('delivery.diagnostics.filter'), extensions: ['json'] }],
      };
      const parent = deps.getWindow();
      const result = await (parent === null
        ? dialog.showSaveDialog(options)
        : dialog.showSaveDialog(parent, options));
      if (result.canceled || result.filePath === '') return;
      try {
        writeFileSync(result.filePath, text, 'utf8');
      } catch (cause) {
        logger.warn('diagnostics not written', { cause });
        await dialogs.showMessage(
          t('delivery.diagnostics.saveTitle'),
          t('delivery.diagnostics.failed'),
        );
      }
    }),
    showLicenses: once(async () => {
      const programDir = dirname(process.execPath);
      const chosen = await showTextWindow(window(), {
        title: t('delivery.licenses.title'),
        intro: t('delivery.licenses.intro'),
        text: licenseText(deps.licenseDir, programDir),
        buttons: [
          { id: 'folder', label: t('delivery.licenses.openFolder') },
          { id: 'close', label: t('delivery.licenses.close') },
        ],
      });
      if (chosen === 'folder') shell.showItemInFolder(process.execPath);
    }),
    showAbout: once(() =>
      dialogs.showMessage(
        t('delivery.about.title'),
        t('delivery.about.message', { version: app.getVersion() }),
        t('delivery.about.detail', {
          electron: process.versions.electron,
          chromium: process.versions.chrome,
        }),
      ),
    ),
  };
}
