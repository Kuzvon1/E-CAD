/**
 * Testläufe ohne sichtbare Fenster (nur nicht paketiert, `ECAD_E2E_WINDOW=background`): Alle Fenster sind
 * unsichtbar, lassen Mausklicks durch, bekommen nie den Fokus und stehen nicht in der Taskleiste. So arbeitet der Anwender
 * am selben PC ungestört weiter, auch an zwei Bildschirmen (Anwender, 2026-12-28).
 */
import { app, type BrowserWindow, dialog } from 'electron';
import type { Logger } from '@ecad/core/contracts';

export function isBackgroundRun(): boolean {
  return !app.isPackaged && process.env['ECAD_E2E_WINDOW'] === 'background';
}

/** Vor `ready`: Chromium hält unsichtbare Fenster sonst an, Bildwechsel und Messungen blieben stehen. */
export function keepHiddenWindowsRunning(): void {
  const present = app.commandLine.getSwitchValue('disable-features');
  app.commandLine.appendSwitch(
    'disable-features',
    [present, 'CalculateNativeWinOcclusion'].filter(Boolean).join(','),
  );
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

/**
 * Durchsichtig und für die Maus nicht vorhanden. Außerhalb der Bildschirme geht es nicht: Dort rechnet Windows den
 * Fensterrahmen nicht ein, die Oberfläche wird 16 × 39 Pixel größer und Bildvergleiche passen nicht mehr.
 */
export function showUnseen(win: BrowserWindow): void {
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setSkipTaskbar(true);
  win.setFocusable(false);
  win.showInactive();
}

/**
 * Tests ersetzen native Dialoge selbst. Einer, den kein Test ersetzt hat, stünde sonst sichtbar auf dem Bildschirm:
 * Er gilt als abgebrochen und steht im Protokoll.
 */
export function cancelNativeDialogs(logger: Logger): void {
  const note = (kind: string): void => {
    logger.warn('native dialog suppressed in test run', { kind });
  };
  const cancelledMessage = (...args: unknown[]): Promise<Electron.MessageBoxReturnValue> => {
    note('message');
    const options = args.find(
      (a): a is Electron.MessageBoxOptions => typeof a === 'object' && a !== null && 'message' in a,
    );
    return Promise.resolve({ response: options?.cancelId ?? 0, checkboxChecked: false });
  };
  dialog.showMessageBox = cancelledMessage;
  dialog.showOpenDialog = () => {
    note('open');
    return Promise.resolve({ canceled: true, filePaths: [] });
  };
  dialog.showSaveDialog = () => {
    note('save');
    return Promise.resolve({ canceled: true, filePath: '' });
  };
  dialog.showErrorBox = () => {
    note('error');
  };
}
