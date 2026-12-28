/**
 * Fenster des Handbuchs (ADR 0080): eigene Seite, kein Preload, keine Navigation nach außen (gilt für jedes
 * WebContents). Die Seite `manual.html` liefert die Oberfläche.
 */
import { BrowserWindow } from 'electron';
import type { Logger } from '@ecad/core/contracts';
import { AppHost, AppScheme } from '../protocol/appUrls';
import { showUnseen } from '../testWindow';

export const ManualUrl = `${AppScheme}://${AppHost}/manual.html`;

export interface ManualWindowDeps {
  /** false, solange die Seite nicht ausgeliefert wird. */
  readonly available: boolean;
  readonly showMissing: () => Promise<void>;
  readonly title: () => string;
  readonly background: boolean;
  readonly logger: Logger;
}

export interface ManualWindow {
  open(topic: string | null): void;
  close(): void;
}

export function createManualWindow(deps: ManualWindowDeps): ManualWindow {
  let win: BrowserWindow | null = null;
  return {
    open(topic) {
      if (!deps.available) {
        void deps.showMissing();
        return;
      }
      const url = topic === null ? ManualUrl : `${ManualUrl}#${topic}`;
      if (win === null) {
        const created = new BrowserWindow({
          width: 980,
          height: 760,
          show: false,
          title: deps.title(),
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false,
            spellcheck: false,
          },
        });
        created.removeMenu();
        created.once('ready-to-show', () => {
          if (deps.background) showUnseen(created);
          else created.show();
        });
        created.on('closed', () => {
          win = null;
        });
        win = created;
      } else {
        if (win.isMinimized()) win.restore();
        if (!deps.background) win.focus();
        // Ohne Thema bleibt die gelesene Stelle stehen.
        if (topic === null) return;
      }
      win.loadURL(url).catch((cause: unknown) => {
        deps.logger.error('manual failed to load', { cause });
      });
    },
    close() {
      win?.destroy();
    },
  };
}
