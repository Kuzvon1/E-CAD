/**
 * Ein Sandbox-Prozess je Instanz (ADR 0068): unsichtbares Fenster mit eigener Sitzung im Arbeitsspeicher, eigenem
 * Schema `ecad-plugin:`, ohne Netz; der Fremdcode läuft nur im Web Worker darin. Die Einstellungen aus ADR 0004
 * gelten unverändert.
 */
import { randomUUID } from 'node:crypto';
import { app, BrowserWindow, ipcMain, protocol, session, type Session } from 'electron';
import { PluginSandboxChannel, type Logger } from '@ecad/core/contracts';
import { hardenSession } from '../window';
import type { CreateSandbox } from './sandboxHost';

export const PluginScheme = 'ecad-plugin';
const Origin = `${PluginScheme}://host/`;
const StartUrl = `${Origin}index.html`;

export const PluginContentSecurityPolicy = [
  "default-src 'none'",
  `script-src ${PluginScheme}:`,
  `worker-src ${PluginScheme}:`,
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Der Worker selbst darf keine weiteren Worker starten: Nur so bleibt wirksam, was die Hülle vor dem Laden des
 * Fremdcodes entfernt (WebGL u. a.); ein neuer Worker hätte alles wieder.
 */
export const PluginWorkerContentSecurityPolicy = PluginContentSecurityPolicy.replace(
  `worker-src ${PluginScheme}:`,
  "worker-src 'none'",
);

/** WebGPU für das ganze Programm abschalten (die App nutzt es nicht); vor `app.whenReady`. */
export function disableUnusedGraphics(): void {
  const present = app.commandLine.getSwitchValue('disable-features');
  app.commandLine.appendSwitch(
    'disable-features',
    [present, 'WebGPUService'].filter(Boolean).join(','),
  );
}

const HostPage =
  '<!doctype html><meta charset="utf-8"><title></title><script src="host.js"></script>';

/** Muss vor `app.whenReady` laufen. Nur die Sandbox-Sitzungen bedienen das Schema. */
export function registerPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: PluginScheme, privileges: { standard: true, secure: true } },
  ]);
}

/** Alle Prozesse außer den Fenstern: Dort liegen Blob- und Speicherdaten eines Workers (ADR 0068). */
export function sharedProcessMemoryBytes(): number {
  return app
    .getAppMetrics()
    .filter((entry) => entry.type !== 'Tab')
    .reduce((sum, entry) => sum + entry.memory.workingSetSize * 1024, 0);
}

export function createElectronSandbox(deps: {
  readonly preloadPath: string;
  /** Quelltext der Startseite (`src/plugin-sandbox/host.js`). */
  readonly hostSource: string;
  readonly logger: Logger;
}): CreateSandbox {
  const receivers = new Map<number, (raw: unknown) => void>();
  const ignore = (): void => undefined;
  ipcMain.on(PluginSandboxChannel, (event, raw: unknown) => {
    const receive = receivers.get(event.sender.id);
    if (receive === ignore) return;
    const frame = event.senderFrame;
    // Nur das Hauptframe der eigenen Startseite eines lebenden Sandbox-Fensters.
    if (
      receive === undefined ||
      frame === null ||
      frame !== event.sender.mainFrame ||
      frame.url !== StartUrl
    ) {
      deps.logger.warn('sandbox message from unknown sender dropped');
      return;
    }
    receive(raw);
  });

  const serve = (ses: Session, files: ReadonlyMap<string, readonly [string, string]>): void => {
    ses.protocol.handle(PluginScheme, (request) => {
      const file = request.method === 'GET' ? files.get(request.url) : undefined;
      if (file === undefined) return new Response('', { status: 404 });
      return new Response(file[1], {
        headers: {
          'content-type': `${file[0]}; charset=utf-8`,
          'content-security-policy':
            request.url === `${Origin}worker.js`
              ? PluginWorkerContentSecurityPolicy
              : PluginContentSecurityPolicy,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        },
      });
    });
  };

  return (spec, events) => {
    let win: BrowserWindow | null = null;
    let ses: Session | null = null;
    let destroyed = false;
    let contentsId: number | null = null;

    return {
      async load() {
        // Ohne `persist:` nur im Arbeitsspeicher, je Start neu.
        const own = session.fromPartition(`ecad-plugin-${randomUUID()}`, { cache: false });
        ses = own;
        hardenSession(own, undefined, deps.logger, (url) => url.startsWith(Origin));
        own.setDevicePermissionHandler(() => false);
        own.on('will-download', (event) => {
          event.preventDefault();
        });
        // Proxy ins Leere: auch was an `webRequest` vorbeiginge, erreicht nichts.
        await own.setProxy({
          mode: 'fixed_servers',
          proxyRules: 'http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9',
          proxyBypassRules: '<-loopback>',
        });
        serve(
          own,
          new Map([
            [StartUrl, ['text/html', HostPage]],
            [`${Origin}host.js`, ['text/javascript', deps.hostSource]],
            [`${Origin}worker.js`, ['text/javascript', spec.workerSource]],
            [`${Origin}main.js`, ['text/javascript', spec.code]],
          ]),
        );
        if (destroyed) return;
        const created = new BrowserWindow({
          show: false,
          focusable: false,
          skipTaskbar: true,
          webPreferences: {
            session: own,
            preload: deps.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            nodeIntegrationInWorker: false,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
            webviewTag: false,
            spellcheck: false,
            backgroundThrottling: false,
            disableDialogs: true,
            // Wirkt nur auf die Startseite; den Worker sichern Hülle und CSP.
            webgl: false,
          },
        });
        win = created;
        const contents = created.webContents;
        contentsId = contents.id;
        receivers.set(contents.id, events.onMessage);
        contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        contents.on('render-process-gone', (_event, details) => {
          if (!destroyed) events.onGone(details.reason === 'oom' ? 'memory' : 'crashed');
        });
        await created.loadURL(StartUrl);
      },
      post(message) {
        if (!destroyed && win !== null && !win.isDestroyed()) {
          win.webContents.send(PluginSandboxChannel, message);
        }
      },
      memoryBytes() {
        if (win === null || win.isDestroyed()) return null;
        const pid = win.webContents.getOSProcessId();
        const metric = app.getAppMetrics().find((entry) => entry.pid === pid);
        return metric === undefined ? null : metric.memory.workingSetSize * 1024;
      },
      cpuSeconds() {
        if (win === null || win.isDestroyed()) return null;
        const pid = win.webContents.getOSProcessId();
        const metric = app.getAppMetrics().find((entry) => entry.pid === pid);
        return metric?.cpu.cumulativeCPUUsage ?? null;
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        // Noch unterwegs befindliche Nachrichten still verwerfen, nicht je Stück protokollieren.
        if (contentsId !== null) receivers.set(contentsId, ignore);
        if (win !== null && !win.isDestroyed()) {
          win.webContents.forcefullyCrashRenderer();
          win.destroy();
        }
        if (ses !== null) {
          const own = ses;
          own.protocol.unhandle(PluginScheme);
          void own.clearStorageData().catch(() => undefined);
        }
      },
    };
  };
}
