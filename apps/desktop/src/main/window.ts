import { BrowserWindow, screen, type Session } from 'electron';
import type { Logger } from '@ecad/core/contracts';
import { isAllowedRequestUrl } from './ipc/trust';
import { AppIndexUrl } from './protocol/appUrls';

export interface RendererTarget {
  /** Nur in der Entwicklung; sonst lädt die Oberfläche über `app://` (ADR 0072). */
  readonly devServerUrl?: string | undefined;
}

/** Sitzungsweite Sperren: Berechtigungen verweigern, Netzwerkzugriffe außerhalb der App blockieren. */
export function hardenSession(
  target: Session,
  devServerUrl: string | undefined,
  logger: Logger,
  /** Sandbox-Sitzungen (ADR 0068) erlauben nur ihr eigenes Schema. */
  isAllowed: (url: string) => boolean = (url) => isAllowedRequestUrl(url, devServerUrl),
): void {
  target.setPermissionRequestHandler((_contents, permission, callback) => {
    logger.warn('permission request denied', { permission });
    callback(false);
  });
  target.setPermissionCheckHandler(() => false);
  target.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowed(details.url);
    if (!allowed) logger.warn('blocked request', { url: details.url });
    callback({ cancel: !allowed });
  });
}

/** Globale Sperren für jedes WebContents: keine Navigation, keine neuen Fenster, keine Webviews. */
export function lockDownWebContents(contents: Electron.WebContents, logger: Logger): void {
  contents.on('will-navigate', (event) => {
    logger.warn('navigation blocked', { url: event.url });
    event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    logger.warn('window.open blocked', { url });
    return { action: 'deny' };
  });
}

export interface CreateWindowOptions {
  readonly preloadPath: string;
  readonly target: RendererTarget;
  readonly title: string;
  readonly logger: Logger;
  /**
   * Nur für E2E (nicht paketiert, Umgebungsvariable `ECAD_E2E_WINDOW=background`): Fenster ohne Fokus
   * zeigen (`showInactive`) und, falls vorhanden, auf einen Nebenmonitor legen, damit Testläufe den
   * Anwender am selben PC nicht stören.
   */
  readonly background?: boolean;
  /** Selbsttest (ADR 0074): das Fenster wird nie gezeigt. */
  readonly hidden?: boolean;
}

/** Arbeitsbereich eines Nebenmonitors (nicht der Hauptmonitor) oder `null`, wenn es keinen gibt. */
function secondaryWorkArea(): Electron.Rectangle | null {
  const primary = screen.getPrimaryDisplay();
  const other = screen.getAllDisplays().find((d) => d.id !== primary.id);
  return other === undefined ? null : other.workArea;
}

export function createMainWindow(options: CreateWindowOptions): BrowserWindow {
  // Lage nur beim Erzeugen setzen (nicht in `ready-to-show`), damit spätere Größenänderungen der
  // E2E-Tests (`setContentSize`) nicht überschrieben werden.
  const area = options.background === true ? secondaryWorkArea() : null;
  const win = new BrowserWindow({
    ...(area === null ? {} : { x: area.x + 10, y: area.y + 10 }),
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: options.title,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  // Der Titel kommt aus Main (Projektname, Dirty-Markierung), nicht aus dem HTML.
  win.on('page-title-updated', (event) => {
    event.preventDefault();
  });
  win.once('ready-to-show', () => {
    if (options.hidden === true) return;
    if (options.background === true) {
      win.showInactive();
      return;
    }
    win.show();
  });
  win.loadURL(options.target.devServerUrl ?? AppIndexUrl).catch((cause: unknown) => {
    options.logger.error('renderer failed to load', { cause });
  });
  return win;
}
