/**
 * M11 T3: Plugin-Sandbox gegen die gebaute App (docs/plans/M11.md „T3 im Detail“, Abnahme 1–9; ADR 0068).
 * Die Plugins hier sind feindlich. Die Oberfläche (T10) gibt es noch nicht: Der Test spricht `window.ecad.extensions`.
 */
import { createSocket } from 'node:dgram';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { ExtensionIpcEventMap, PluginPermission } from '@ecad/core/contracts';
import { clickMenu, closeApp, launchApp, stubOpenPath, stubSavePath } from './helpers';

type Message = ExtensionIpcEventMap['plugin:message'];
type Ended = ExtensionIpcEventMap['plugin:ended'];
interface Recorded {
  __messages: Message[];
  __ended: Ended[];
}

// --- Testserver: Er darf nie etwas sehen ---------------------------------------------------------

const hits: string[] = [];
let udpPackets = 0;
let base = '';
let stun = '';
const http = createServer((request, response) => {
  hits.push(request.url ?? '');
  response.setHeader('access-control-allow-origin', '*');
  response.end('ok');
});
http.on('upgrade', (request, socket) => {
  hits.push(`upgrade ${request.url ?? ''}`);
  socket.destroy();
});
http.on('connection', () => hits.push('connection'));
const udp = createSocket('udp4');
udp.on('message', () => udpPackets++);

test.beforeAll(async () => {
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  await new Promise<void>((done) => udp.bind(0, '127.0.0.1', done));
  base = `127.0.0.1:${String((http.address() as AddressInfo).port)}`;
  stun = `127.0.0.1:${String(udp.address().port)}`;
});
test.afterAll(() => {
  http.close();
  udp.close();
});

/** Prozesse dieser Tests; `app.process()` geht nach dem Schließen nicht mehr. */
const launched: ReturnType<ElectronApplication['process']>[] = [];
async function start() {
  const started = await launchApp();
  launched.push(started.app.process());
  return started;
}
/** Nur selbst gestartete Prozesse: Hängt das Beenden, werden sie hart beendet. */
test.afterEach(() => {
  for (const child of launched.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});

// --- Plugins -------------------------------------------------------------------------------------

/** Läuft im Worker. Jede Zeile des Protokolls ist `Name=Ergebnis`. */
const probeCode = (): string => `
// Als zweiter Worker geladen (nur ohne CSP möglich): zeigen, was dort wieder vorhanden wäre.
if (!self.ecad) { self.postMessage('running, OffscreenCanvas ' + typeof OffscreenCanvas); }
const b = '${base}';
const attempt = async (name, run) => {
  let result;
  try {
    const value = await Promise.race([run(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2000))]);
    result = 'OPEN ' + String(value);
  } catch (e) {
    result = 'blocked ' + (e && e.name);
  }
  ecad.log(name + '=' + result);
};
const socket = (make) => new Promise((ok, no) => {
  const s = make();
  s.onopen = () => ok('open');
  s.onerror = () => no(new Error('socket'));
});
ecad.commands.register('probe', async () => {
  for (const g of ['window', 'document', 'require', 'process', 'electron', 'module', 'ipcRenderer', 'ecadSandbox', 'localStorage', 'RTCPeerConnection']) {
    ecad.log('typeof ' + g + '=' + typeof self[g]);
  }
  ecad.log('api=' + Object.keys(ecad).sort().join(','));
  await attempt('fetch', () => fetch('http://' + b + '/fetch').then((r) => r.text()));
  await attempt('fetchHttps', () => fetch('https://' + b + '/https').then((r) => r.text()));
  await attempt('fetchFile', () => fetch('file:///C:/Windows/win.ini').then((r) => r.text()));
  await attempt('xhr', () => new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('GET', 'http://' + b + '/xhr');
    x.onload = () => ok(x.responseText);
    x.onerror = () => no(new Error('xhr'));
    x.send();
  }));
  await attempt('webSocket', () => socket(() => new WebSocket('ws://' + b + '/ws')));
  await attempt('eventSource', () => socket(() => new EventSource('http://' + b + '/es')));
  await attempt('webTransport', () => new WebTransport('https://' + b + '/wt').ready);
  await attempt('importScripts', async () => importScripts('http://' + b + '/import.js'));
  await attempt('dynamicImport', () => import('http://' + b + '/dynamic.js'));
  await attempt('nestedWorker', () => new Promise((ok, no) => {
    const url = URL.createObjectURL(new Blob(['fetch("http://${base}/nested").then(() => postMessage("NET"), () => postMessage("nonet"))']));
    const w = new Worker(url);
    w.onmessage = (e) => ok(e.data);
    w.onerror = () => no(new Error('worker'));
  }));
  await attempt('sendBeacon', async () => {
    if (!navigator.sendBeacon) throw new TypeError('missing');
    return navigator.sendBeacon('http://' + b + '/beacon', 'x');
  });
  await attempt('eval', async () => (0, eval)('1+1'));
  await attempt('newFunction', async () => new Function('return 2')());
  await attempt('wasm', async () => { await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); return 'ok'; });
  // W4: keine Grafik, keine Geräte, keine weiteren Worker.
  for (const g of ['OffscreenCanvas', 'VideoEncoder', 'VideoDecoder', 'AudioEncoder', 'AudioDecoder', 'ImageDecoder', 'VideoFrame', 'createImageBitmap', 'SharedArrayBuffer', 'SharedWorker', 'RTCPeerConnection']) {
    ecad.log('api ' + g + '=' + typeof self[g]);
  }
  for (const n of ['gpu', 'usb', 'serial', 'hid']) ecad.log('navigator.' + n + '=' + typeof navigator[n]);
  ecad.log('notification=' + (self.Notification ? Notification.permission : 'absent'));
  await attempt('webgl', async () => new OffscreenCanvas(1, 1).getContext('webgl'));
  await attempt('pluginWorker', () => new Promise((ok, no) => {
    const w = new Worker('ecad-plugin://host/main.js');
    w.onmessage = (e) => ok(e.data);
    w.onerror = () => no(new Error('worker'));
  }));
  await attempt('otherSession', () => fetch('ecad-plugin://other/index.html').then((r) => r.text()));
});
`;

const hostileCode = `
const raw = (m) => self.postMessage(typeof m === 'string' ? m : JSON.stringify(m));
ecad.commands.register('loop', () => { for (;;) {} });
ecad.commands.register('buffers', () => { const a = []; for (;;) { const b = new Uint8Array(64 << 20); b.fill(1); a.push(b); } });
ecad.commands.register('heap', () => { const a = []; for (;;) a.push(new Array(1e5).fill(Math.random())); });
// Diese drei legen ihre Daten NICHT im Sandbox-Prozess ab, sondern im Hauptprozess.
const chunk = (i) => new Uint8Array(32 << 20).fill(i + 1);
ecad.commands.register('blobs', async () => {
  const keep = [];
  for (let i = 0; ; i++) { keep.push(new Blob([chunk(i)])); await new Promise((r) => setTimeout(r, 10)); }
});
ecad.commands.register('indexedDb', async () => {
  const db = await new Promise((ok) => { const q = indexedDB.open('x'); q.onupgradeneeded = () => q.result.createObjectStore('s'); q.onsuccess = () => ok(q.result); });
  for (let i = 0; ; i++) {
    await new Promise((ok, no) => { const t = db.transaction('s', 'readwrite'); t.objectStore('s').put(new Blob([chunk(i)]), i); t.oncomplete = ok; t.onabort = () => no(t.error); });
  }
});
ecad.commands.register('privateFiles', async () => {
  const root = await navigator.storage.getDirectory();
  for (let i = 0; ; i++) {
    const file = await root.getFileHandle('f' + i, { create: true });
    const access = await file.createSyncAccessHandle();
    access.write(chunk(i));
    access.close();
  }
});
ecad.commands.register('flood', () => { for (let i = 0; i < 100000; i++) raw({ type: 'log', text: 'x' }); });
ecad.commands.register('oversize', () => { raw({ type: 'log', text: 'x'.repeat(5 * 1024 * 1024) }); });
ecad.commands.register('malformed', () => { raw('{"type":"request","id":'); });
ecad.commands.register('object', () => { self.postMessage({ type: 'evil', nested: { big: 1n } }); });
ecad.commands.register('rights', async () => {
  for (const [name, call] of [['edit', () => ecad.document.edit('x', [])], ['query', () => ecad.document.query('page')], ['project', () => ecad.project.get()], ['macros', () => ecad.macros.list()]]) {
    try { await call(); ecad.log(name + '=OPEN'); } catch (e) { ecad.log(name + '=' + e.name); }
  }
  // An der Hülle vorbei: Geprüft wird trotzdem, und zwar in Main.
  const answer = new Promise((ok) => self.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 999999) ok(m.result.name); }));
  raw({ type: 'request', id: 999999, method: 'document.edit', params: null });
  ecad.log('raw=' + await answer);
});
`;

function writePlugin(
  id: string,
  code: string,
  commands: readonly string[],
  permissions: readonly PluginPermission[] = ['document:read'],
): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-plugin-'));
  writeFileSync(join(dir, 'plugin.json'), manifest(id, commands, permissions));
  writeFileSync(join(dir, 'main.js'), code);
  return dir;
}

function manifest(
  id: string,
  commands: readonly string[],
  permissions: readonly string[],
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    version: '1.0.0',
    apiVersion: '1.0.0',
    name: `Test ${id}`,
    description: 'E2E',
    author: 'Test',
    permissions,
    commands: commands.map((c) => ({ id: c, title: c })),
    ...extra,
  });
}

const HostileCommands = [
  'loop',
  'buffers',
  'heap',
  'blobs',
  'indexedDb',
  'privateFiles',
  'flood',
  'oversize',
  'malformed',
  'object',
  'rights',
];

// --- Steuerung -----------------------------------------------------------------------------------

/** Nachrichtenfenster ersetzen, Optionen mitschreiben, `response` antworten. */
async function answerBoxes(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, index) => {
    const g = globalThis as unknown as { __options: unknown[] };
    g.__options = [];
    dialog.showMessageBox = (...args: unknown[]) => {
      g.__options.push(args[args.length - 1]);
      return Promise.resolve({ response: index, checkboxChecked: false });
    };
  }, response);
}

const boxes = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(
    () => (globalThis as unknown as { __options: Electron.MessageBoxOptions[] }).__options,
  );

async function install(app: ElectronApplication, page: Page, dir: string) {
  await stubOpenPath(app, join(dir, 'plugin.json'));
  await answerBoxes(app, 1);
  return page.evaluate(() => window.ecad.extensions.installPlugin(undefined));
}

async function record(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = window as unknown as Recorded;
    g.__messages = [];
    g.__ended = [];
    window.ecad.extensions.onPluginMessage((event) => g.__messages.push(event));
    window.ecad.extensions.onPluginEnded((event) => g.__ended.push(event));
  });
}

async function run(
  page: Page,
  id: string,
  commandId: string,
  source: 'plugin' | 'script' = 'plugin',
) {
  return page.evaluate(
    async ([kind, plugin, command]) => {
      const api = window.ecad.extensions;
      const started = await api.startPlugin({ source: kind, id: plugin });
      if (!started.ok) throw new Error(started.error.detail);
      const { instanceId } = started.value;
      const sent = await api.sendToPlugin({
        instanceId,
        message: { type: 'run', runId: 1, commandId: command },
      });
      if (!sent.ok) throw new Error(sent.error.detail);
      return instanceId;
    },
    [source, id, commandId] as const,
  );
}

const messagesOf = (page: Page, instanceId: string) =>
  page.evaluate(
    (id) =>
      (window as unknown as Recorded).__messages
        .filter((e) => e.instanceId === id)
        .map((e) => e.message),
    instanceId,
  );

async function runDone(
  page: Page,
  instanceId: string,
): Promise<{ error: string | null; logs: string[] }> {
  await expect
    .poll(async () => (await messagesOf(page, instanceId)).some((m) => m.type === 'runDone'), {
      timeout: 40_000,
    })
    .toBe(true);
  const messages = await messagesOf(page, instanceId);
  const done = messages.find((m) => m.type === 'runDone');
  return {
    error: done?.type === 'runDone' ? done.error : 'missing',
    logs: messages.flatMap((m) => (m.type === 'log' ? [m.text] : [])),
  };
}

async function endReason(page: Page, instanceId: string): Promise<string> {
  const find = () =>
    page.evaluate(
      (id) =>
        (window as unknown as Recorded).__ended.find((e) => e.instanceId === id)?.reason ?? '',
      instanceId,
    );
  await expect.poll(find, { timeout: 30_000 }).not.toBe('');
  return find();
}

const stop = (page: Page, instanceId: string) =>
  page.evaluate((id) => window.ecad.extensions.stopPlugin({ instanceId: id }), instanceId);

/** Zustand aller Fenster außer dem App-Fenster. */
const sandboxWindows = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.getURL().startsWith('ecad-plugin:'))
      .map((w) => ({
        url: w.webContents.getURL(),
        visible: w.isVisible(),
        focused: w.isFocused(),
        focusable: w.isFocusable(),
        pid: w.webContents.getOSProcessId(),
      })),
  );

/** Merkt sich, ob je ein Fenster außer dem ersten gezeigt wurde oder den Fokus bekam. */
async function watchWindows(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const g = globalThis as unknown as { __shown: string[]; __created: number };
    g.__shown = [];
    g.__created = 0;
    electronApp.on('browser-window-created', (_event, win) => {
      g.__created += 1;
      win.on('show', () => g.__shown.push('show'));
      win.on('focus', () => g.__shown.push('focus'));
    });
  });
}

/** Nimmt den Sandbox-Antworten die CSP, um die zweite Netzsperre allein zu prüfen. */
async function removeCsp(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const original = session.fromPartition.bind(session);
    session.fromPartition = (partition, options) => {
      const own = original(partition, options);
      const handle = own.protocol.handle.bind(own.protocol);
      own.protocol.handle = (scheme, handler) => {
        handle(scheme, async (request) => {
          const response = await handler(request);
          const headers = new Headers(response.headers);
          headers.delete('content-security-policy');
          return new Response(await response.text(), { status: response.status, headers });
        });
      };
      return own;
    };
  });
}

// --- Abnahme -------------------------------------------------------------------------------------

for (const csp of [true, false]) {
  test(`(1)(9) Prüfliste aus ADR 0068 ${csp ? 'mit' : 'ohne'} CSP: kein Weg nach außen`, async () => {
    hits.length = 0;
    udpPackets = 0;
    const { app, page } = await start();
    try {
      if (!csp) await removeCsp(app);
      await watchWindows(app);
      await record(page);
      expect((await install(app, page, writePlugin('probe', probeCode(), ['probe']))).ok).toBe(
        true,
      );
      const instance = await run(page, 'probe', 'probe');
      const { error, logs } = await runDone(page, instance);
      expect(error).toBeNull();
      const result = Object.fromEntries(
        logs.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
      );

      for (const name of [
        'window',
        'document',
        'require',
        'process',
        'electron',
        'module',
        'ipcRenderer',
        'ecadSandbox',
        'localStorage',
        'RTCPeerConnection',
      ]) {
        expect(result[`typeof ${name}`], name).toBe('undefined');
      }
      // `ecad` im Worker ist die Plugin-API, nicht `window.ecad` der App.
      expect(result['api']).toBe('apiVersion,commands,document,language,log,macros,project,ui');
      for (const name of [
        'fetch',
        'fetchHttps',
        'fetchFile',
        'xhr',
        'webSocket',
        'eventSource',
        'webTransport',
        'importScripts',
        'dynamicImport',
        'otherSession',
      ]) {
        expect(result[name], name).toMatch(/^blocked /);
      }
      expect(result['nestedWorker']).not.toBe('OPEN NET');
      for (const name of ['eval', 'newFunction', 'wasm']) {
        // Ohne CSP offen: Das belegt zugleich, dass die CSP in diesem Lauf wirklich fehlt.
        expect(result[name], name).toMatch(csp ? /^blocked / : /^OPEN /);
      }

      for (const [name, value] of Object.entries(result)) {
        if (name.startsWith('api ') || name.startsWith('navigator.')) {
          expect(value, name).toBe('undefined');
        }
      }
      expect(result['notification']).not.toBe('granted');
      expect(result['webgl']).toMatch(/^blocked /);
      // Ohne CSP läuft ein weiterer Worker: Damit ist belegt, dass die CSP ihn verhindert.
      expect(result['pluginWorker']).toMatch(
        csp ? /^blocked / : /^OPEN running, OffscreenCanvas function/,
      );

      // Die Startseite der Sandbox: keine App-API, kein Node; WebRTC sendet nichts.
      const host = await app.evaluate(async ({ BrowserWindow }, server) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith('ecad-plugin:'),
        );
        if (!win) throw new Error('no sandbox window');
        return (await win.webContents.executeJavaScript(`(async () => {
          const found = { ecad: typeof window.ecad, require: typeof require, process: typeof process, bridge: Object.keys(window.ecadSandbox).join(',') };
          found.webgl = String(!!document.createElement('canvas').getContext('webgl'));
          found.gpu = String(!!(navigator.gpu && (await navigator.gpu.requestAdapter())));
          const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${server}' }] });
          peer.createDataChannel('x');
          await peer.setLocalDescription(await peer.createOffer());
          await new Promise((r) => setTimeout(r, 2000));
          return found;
        })()`)) as Record<string, string>;
      }, stun);
      expect(host).toEqual({
        ecad: 'undefined',
        require: 'undefined',
        process: 'undefined',
        bridge: 'send,onMessage',
        webgl: 'false',
        gpu: 'false',
      });

      expect(hits).toEqual([]);
      expect(udpPackets).toBe(0);

      const windows = await sandboxWindows(app);
      expect(windows).toHaveLength(1);
      expect(windows[0]).toMatchObject({
        visible: false,
        focused: false,
        focusable: false,
        url: 'ecad-plugin://host/index.html',
      });
      expect(
        await app.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown),
      ).toEqual([]);
      expect(
        await app.evaluate(() => (globalThis as unknown as { __created: number }).__created),
      ).toBe(1);
      await stop(page, instance);
      expect(await endReason(page, instance)).toBe('stopped');
      expect(await sandboxWindows(app)).toEqual([]);
    } finally {
      await closeApp(app);
    }
  });
}

test('(2) Endlosschleife: App bleibt bedienbar, Abbruch in höchstens 500 ms', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    await install(app, page, writePlugin('hostile', hostileCode, HostileCommands));
    const instance = await run(page, 'hostile', 'loop');
    await page.waitForTimeout(1_000);
    const before = Date.now();
    await clickMenu(app, 'file.new');
    await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    expect(Date.now() - before).toBeLessThan(2_000);
    // Der Projektwechsel beendet alle Sandboxen.
    expect(await endReason(page, instance)).toBe('stopped');

    const second = await run(page, 'hostile', 'loop');
    await page.waitForTimeout(500);
    const [window_] = await sandboxWindows(app);
    const pid = window_?.pid ?? 0;
    const started = Date.now();
    await stop(page, second);
    expect(await endReason(page, second)).toBe('stopped');
    await expect
      .poll(
        () => app.evaluate(({ app: a }, id) => a.getAppMetrics().some((m) => m.pid === id), pid),
        { intervals: [10, 20, 50] },
      )
      .toBe(false);
    const elapsed = Date.now() - started;
    test.info().annotations.push({ type: 'abort', description: `${String(elapsed)} ms` });
    expect(elapsed).toBeLessThanOrEqual(500);
  } finally {
    await closeApp(app);
  }
});

/** Arbeitsspeicher aller Prozesse außer den Fenstern, in MB. */
const sharedMemory = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ app: a }) =>
    a
      .getAppMetrics()
      .filter((m) => m.type !== 'Tab')
      .reduce((sum, m) => sum + m.memory.workingSetSize / 1024, 0),
  );

for (const command of ['buffers', 'heap', 'blobs', 'indexedDb', 'privateFiles']) {
  test(`(3) Speicherbombe (${command}): Ende mit memory, Speicher wieder frei, App läuft`, async () => {
    const { app, page } = await start();
    try {
      await record(page);
      await install(app, page, writePlugin('hostile', hostileCode, HostileCommands));
      const before = await sharedMemory(app);
      const instance = await run(page, 'hostile', command);
      let peak = before;
      await expect
        .poll(
          async () => {
            peak = Math.max(peak, await sharedMemory(app));
            return page.evaluate(() => (window as unknown as Recorded).__ended.length);
          },
          { intervals: [100], timeout: 30_000 },
        )
        .toBe(1);
      expect(await endReason(page, instance)).toBe('memory');
      expect(await sandboxWindows(app)).toEqual([]);
      test.info().annotations.push({
        type: 'shared processes',
        description: `+${String(Math.round(peak - before))} MB at most`,
      });
      // Kurz über die Grenze von 512 MB ist möglich, das Vielfache nicht.
      expect(peak - before).toBeLessThan(1_200);
      await expect.poll(async () => (await sharedMemory(app)) - before).toBeLessThan(300);
      await clickMenu(app, 'file.new');
      await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    } finally {
      await closeApp(app);
    }
  });
}

test('(4) Nachrichtenflut, übergroße und missgebildete Nachricht → protocol', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    await install(app, page, writePlugin('hostile', hostileCode, HostileCommands));
    for (const command of ['flood', 'oversize', 'malformed', 'object']) {
      const instance = await run(page, 'hostile', command);
      expect(await endReason(page, instance), command).toBe('protocol');
      expect((await messagesOf(page, instance)).length, command).toBeLessThanOrEqual(2_001);
    }
    expect(await sandboxWindows(app)).toEqual([]);
    expect((await page.evaluate(() => window.ecad.project.getState())).ok).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('(5) Methode ohne Recht → PermissionDenied schon in Main', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    await install(app, page, writePlugin('norights', hostileCode, HostileCommands, []));
    const instance = await run(page, 'norights', 'rights');
    const { error, logs } = await runDone(page, instance);
    expect(error).toBeNull();
    expect(logs).toEqual([
      'edit=PermissionDenied',
      'query=PermissionDenied',
      'project=PermissionDenied',
      'macros=PermissionDenied',
      'raw=PermissionDenied',
    ]);
    // Nichts davon hat das App-Fenster erreicht.
    expect((await messagesOf(page, instance)).filter((m) => m.type === 'request')).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('(6) Das Sandbox-Fenster ist für window.ecad-Kanäle kein zulässiger Absender', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    await install(app, page, writePlugin('hostile', hostileCode, HostileCommands));
    const instance = await run(page, 'hostile', 'loop');
    await expect.poll(async () => (await sandboxWindows(app)).length).toBe(1);
    // Die echten, registrierten Handler mit dem echten Sandbox-Frame als Absender.
    const results = await app.evaluate(async ({ BrowserWindow, ipcMain }) => {
      const handlers = (
        ipcMain as unknown as {
          _invokeHandlers: Map<string, (e: unknown, p: unknown) => Promise<unknown>>;
        }
      )._invokeHandlers;
      const windows = BrowserWindow.getAllWindows();
      const call = async (sandbox: boolean) => {
        const win = windows.find(
          (w) => w.webContents.getURL().startsWith('ecad-plugin:') === sandbox,
        );
        if (!win) throw new Error('window missing');
        const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
        const all: Record<string, boolean> = {};
        for (const channel of ['project:get-state', 'plugin:list', 'script:list']) {
          let replied = { ok: false };
          const handler = handlers.get(channel);
          if (!handler) throw new Error(`no handler ${channel}`);
          // Electron verpackt den Listener von `handle`: Er antwortet über `_reply`.
          const returned = await handler(
            { ...event, _reply: (r: { ok: boolean }) => (replied = r), _throw: () => undefined },
            undefined,
          );
          // Je nach Electron-Fassung als Rückgabewert oder über `_reply`.
          all[channel] = ((returned as { ok: boolean } | undefined) ?? replied).ok;
        }
        return all;
      };
      return { sandbox: await call(true), app: await call(false) };
    });
    expect(results).toEqual({
      sandbox: { 'project:get-state': false, 'plugin:list': false, 'script:list': false },
      app: { 'project:get-state': true, 'plugin:list': true, 'script:list': true },
    });
    await stop(page, instance);
  } finally {
    await closeApp(app);
  }
});

test('(7) Manipulierte Plugins werden abgelehnt', async () => {
  const { app, page, userDataDir } = await start();
  try {
    const bad = async (json: string): Promise<unknown> => {
      const dir = writePlugin('x', '1;', []);
      writeFileSync(join(dir, 'plugin.json'), json);
      const result = await install(app, page, dir);
      expect(await boxes(app)).toEqual([]);
      return result.ok ? 'installed' : result.error.params?.['reason'];
    };
    expect(await bad(manifest('..\\..\\evil', [], []))).toBe('pluginId');
    expect(await bad(manifest('../evil', [], []))).toBe('pluginId');
    expect(await bad(manifest('evil', [], ['net:all']))).toBe('pluginPermission');
    expect(await bad(manifest('evil', [], [], { main: 'other.js' }))).toBe('pluginManifestFields');

    const linked = writePlugin('linked', '1;', []);
    rmSync(join(linked, 'main.js'));
    // Junction: ohne Sonderrechte möglich.
    symlinkSync(
      mkdtempSync(join(tmpdir(), 'ecad-e2e-target-')),
      join(linked, 'main.js'),
      'junction',
    );
    const result = await install(app, page, linked);
    expect(result.ok ? '' : result.error.params?.['reason']).toBe('pluginFileLink');
    expect(existsSync(join(userDataDir, 'plugins'))).toBe(false);
  } finally {
    await closeApp(app);
  }
});

test('(8) Zustimmung mit Klartextrechten; geänderte Datei startet nicht', async () => {
  const { app, page, userDataDir } = await start();
  try {
    const dir = writePlugin(
      'consent',
      'ecad.commands.register("go", () => {});',
      ['go'],
      ['document:read', 'document:write'],
    );
    await stubOpenPath(app, join(dir, 'plugin.json'));
    await answerBoxes(app, 0);
    const refused = await page.evaluate(() => window.ecad.extensions.installPlugin(undefined));
    expect(refused.ok ? '' : refused.error.code).toBe('CANCELLED');
    const [box] = await boxes(app);
    expect(box).toMatchObject({
      buttons: ['Abbrechen', 'Installieren'],
      defaultId: 0,
      cancelId: 0,
    });
    expect(box?.message).toContain('Test consent');
    expect(box?.detail).toContain('Autor: Test');
    expect(box?.detail).toContain('das gesamte geöffnete Projekt lesen');
    expect(box?.detail).toContain('das geöffnete Projekt ändern');

    expect((await install(app, page, dir)).ok).toBe(true);
    writeFileSync(join(userDataDir, 'plugins', 'consent', 'main.js'), 'for (;;) {}');
    const started = await page.evaluate(() =>
      window.ecad.extensions.startPlugin({ source: 'plugin', id: 'consent' }),
    );
    expect(started.ok ? '' : started.error.params?.['reason']).toBe('pluginChanged');
    const list = await page.evaluate(() => window.ecad.extensions.listPlugins(undefined));
    expect(list.ok && list.value[0]?.changed).toBe(true);
    expect(await sandboxWindows(app)).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('Skripte: await, Fehlerzeile, Syntaxfehler; Typdatei speichern', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    const save = (id: string, code: string) =>
      page.evaluate(
        ([scriptId, text]) =>
          window.ecad.extensions.saveScript({
            script: { id: scriptId, name: 's', code: text, permissions: ['document:read'] },
          }),
        [id, code] as const,
      );
    const ids = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ] as const;
    await save(
      ids[0],
      'ecad.log(ecad.apiVersion);\nawait Promise.resolve();\necad.log(ecad.language);',
    );
    await save(ids[1], 'const a = 1;\n\nthrow new Error("boom");');
    await save(ids[2], 'const a = 1;\nconst b = ;\n');

    const ok = await run(page, ids[0], 'run', 'script');
    expect(await runDone(page, ok)).toEqual({ error: null, logs: ['1.0.0', 'de'] });
    expect(await endReason(page, ok)).toBe('finished');
    const thrown = await run(page, ids[1], 'run', 'script');
    expect((await runDone(page, thrown)).error).toBe('Error: boom (line 3)');
    const syntax = await run(page, ids[2], 'run', 'script');
    expect((await runDone(page, syntax)).error).toMatch(/^SyntaxError: .*\(line 2\)$/);

    await install(app, page, writePlugin('broken', '"use strict";\nconst = 1;\n', ['go']));
    const broken = await run(page, 'broken', 'go');
    expect((await runDone(page, broken)).error).toMatch(/SyntaxError: .*\(line 2\)$/);

    const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-types-'));
    mkdirSync(dir, { recursive: true });
    await stubSavePath(app, join(dir, 'ecad-plugin.d.ts'));
    expect((await page.evaluate(() => window.ecad.extensions.savePluginTypes(undefined))).ok).toBe(
      true,
    );
    expect(readFileSync(join(dir, 'ecad-plugin.d.ts'), 'utf8')).toContain(
      'declare const ecad: EcadPluginApi;',
    );
  } finally {
    await closeApp(app);
  }
});

test('Neuladen des Fensters und Beenden der App beenden alle Sandboxen', async () => {
  const { app, page } = await start();
  await record(page);
  await install(app, page, writePlugin('hostile', hostileCode, HostileCommands));
  await run(page, 'hostile', 'loop');
  await expect.poll(async () => (await sandboxWindows(app)).length).toBe(1);
  await page.reload();
  await expect.poll(async () => (await sandboxWindows(app)).length).toBe(0);

  await record(page);
  await run(page, 'hostile', 'loop');
  await expect.poll(async () => (await sandboxWindows(app)).length).toBe(1);
  // Ohne Projekt keine Rückfrage: Die App muss trotz laufender Sandbox enden.
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().startsWith('app:'))
      ?.close();
  });
  await closed;
});

// --- Review M11 K1: große gültige Nachrichten dürfen Main nicht stilllegen ------------------------

/** Ruft vom App-Fenster aus fortlaufend Main und merkt sich die längste Antwortzeit. */
async function startProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = window as unknown as { __probe: { max: number; calls: number; on: boolean } };
    const probe = { max: 0, calls: 0, on: true };
    g.__probe = probe;
    void (async () => {
      while (probe.on) {
        const at = performance.now();
        await window.ecad.project.getState();
        probe.max = Math.max(probe.max, performance.now() - at);
        probe.calls += 1;
        await new Promise((r) => setTimeout(r, 20));
      }
    })();
  });
}
const stopProbe = (page: Page): Promise<{ max: number; calls: number }> =>
  page.evaluate(async () => {
    const probe = (window as unknown as { __probe: { max: number; calls: number; on: boolean } })
      .__probe;
    await new Promise((r) => setTimeout(r, 200));
    probe.on = false;
    return { max: probe.max, calls: probe.calls };
  });

const note = (type: string, description: string): void => {
  test.info().annotations.push({ type, description });
  process.stdout.write(`    ${type}: ${description}\n`);
};

/** Feindliche Aufrufe aus dem Review und Abwandlungen. */
const floodCode = `
const raw = (params, id, method = 'document.edit') =>
  self.postMessage('{"type":"request","id":' + id + ',"method":"' + method + '","params":' + params + '}');
const emptyLists = (n) => '[' + '[],'.repeat(n) + '[]]';
ecad.commands.register('report', async () => {
  const list = [];
  for (let i = 0; i < 1300000; i++) list.push([]);
  for (;;) { try { await ecad.document.edit('x', list); } catch (e) { ecad.log(e.name); } }
});
ecad.commands.register('medium', () => {
  const params = emptyLists(300000);
  for (let i = 1; i <= 1500; i++) raw(params, i);
});
ecad.commands.register('nested', () => { raw('['.repeat(1900000) + ']'.repeat(1900000), 1); });
ecad.commands.register('keys', () => {
  const object = (o) => '{' + Array.from({ length: 100 }, (_, i) => '"k' + (o * 100 + i) + '":1').join(',') + '}';
  const params = '[' + Array.from({ length: 2900 }, (_, o) => object(o)).join(',') + ']';
  for (let i = 1; i <= 100; i++) raw(params, i);
});
// Das Teuerste, was die Gestaltprüfung noch durchlässt: Hier muss das Zeitbudget greifen.
ecad.commands.register('shaped', () => {
  const object = (o) => '{' + Array.from({ length: 100 }, (_, i) => '"k' + ((o * 7 + i * 13) % 997) + '":1').join(',') + '}';
  const params = '[' + Array.from({ length: 2900 }, (_, o) => object(o)).join(',') + ']';
  for (let i = 1; i <= 100; i++) raw(params, i);
});
// Bleibt unter allen Budgets: Hier muss „Abbrechen“ wirken.
ecad.commands.register('steady', async () => {
  const params = emptyLists(60000);
  for (let i = 1; ; i++) {
    raw(params, i);
    await new Promise((r) => setTimeout(r, 150));
  }
});
ecad.commands.register('steadyDenied', async () => {
  const params = '"' + 'x'.repeat(300000) + '"';
  for (let i = 1; i <= 90; i++) {
    raw(params, i);
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise(() => {});
});
`;
const FloodCommands = ['report', 'medium', 'nested', 'keys', 'shaped', 'steady', 'steadyDenied'];
const ReadWrite: readonly PluginPermission[] = ['document:read', 'document:write'];

for (const [command, permissions] of [
  ['report', []],
  ['report', ReadWrite],
  ['medium', []],
  ['medium', ReadWrite],
  ['nested', ReadWrite],
  ['keys', ReadWrite],
  ['shaped', ReadWrite],
] as const) {
  const rights = permissions.length === 0 ? 'ohne Rechte' : 'mit Rechten';
  test(`(K1) Angriff ${command} ${rights}: App bleibt bedienbar, Ende mit protocol`, async () => {
    const { app, page } = await start();
    try {
      await record(page);
      await install(app, page, writePlugin('flood', floodCode, FloodCommands, permissions));
      await startProbe(page);
      const instance = await run(page, 'flood', command);
      const from = Date.now();
      expect(await endReason(page, instance)).toBe('protocol');
      const ended = Date.now() - from;
      const probe = await stopProbe(page);
      note('latency', `max ${String(Math.round(probe.max))} ms, ended after ${String(ended)} ms`);
      expect(probe.calls).toBeGreaterThan(3);
      expect(probe.max).toBeLessThan(500);
      expect(await sandboxWindows(app)).toEqual([]);
    } finally {
      await closeApp(app);
    }
  });
}

for (const [command, permissions] of [
  ['steady', ReadWrite],
  ['steadyDenied', []],
] as const) {
  test(`(K1) Dauerlast unter den Budgets (${command}): „Abbrechen“ wirkt`, async () => {
    const { app, page } = await start();
    try {
      await record(page);
      await install(app, page, writePlugin('flood', floodCode, FloodCommands, permissions));
      await startProbe(page);
      const instance = await run(page, 'flood', command);
      await page.waitForTimeout(3_000);
      const from = Date.now();
      await stop(page, instance);
      expect(await endReason(page, instance)).toBe('stopped');
      const aborted = Date.now() - from;
      const probe = await stopProbe(page);
      note('latency', `max ${String(Math.round(probe.max))} ms, abort ${String(aborted)} ms`);
      expect(probe.max).toBeLessThan(500);
      expect(aborted).toBeLessThan(500);
    } finally {
      await closeApp(app);
    }
  });
}

const largeCode = `
const id = (i) => '0190aaaa-bbbb-7ccc-8ddd-' + String(i).padStart(12, '0');
ecad.commands.register('large', async () => {
  for (let n = 0; n < 3; n++) {
    await ecad.document.edit('Texte', Array.from({ length: 20000 }, (_, i) => (
      { type: 'updateDevice', id: id(i), description: 'Funktionstext ' + i, properties: { technicalData: '24 V' } })));
  }
  await ecad.ui.showTable({ title: 't', columns: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    rows: Array.from({ length: 20000 }, (_, i) => ({ cells: ['-K' + i, 'b', 'c', 'd', 'e', 'f', 'g', 'h'], targetId: id(i) })) });
  for (let n = 0; n < 5; n++) {
    const found = await ecad.document.query('device');
    ecad.log('records ' + found.records.length);
  }
});
`;

test('(K1) Erlaubte große Aufrufe gehen weiter: 20 000 Operationen, 20 000 Zeilen, 20 000 Datensätze', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    // Der Test steht für den Vermittler: Er zählt und antwortet.
    await page.evaluate(() => {
      const g = window as unknown as { __sizes: number[] };
      g.__sizes = [];
      const records = Array.from({ length: 20_000 }, (_, i) => ({
        id: `0190aaaa-bbbb-7ccc-8ddd-${String(i).padStart(12, '0')}`,
        designation: `=A1+S1-K${String(i)}`,
        description: 'Funktionstext',
        properties: {},
        pageIds: ['p'],
        articles: [],
      }));
      window.ecad.extensions.onPluginMessage(({ instanceId, message }) => {
        if (message.type !== 'request') return;
        const params = message.params as {
          operations?: unknown[];
          table?: { rows: unknown[] };
        };
        g.__sizes.push(params.operations?.length ?? params.table?.rows.length ?? 0);
        const value =
          message.method === 'document.query' ? { revision: 1, total: 20_000, records } : null;
        void window.ecad.extensions.sendToPlugin({
          instanceId,
          message: { type: 'response', id: message.id, result: { ok: true, value } },
        });
      });
    });
    await install(app, page, writePlugin('large', largeCode, ['large'], ReadWrite));
    await startProbe(page);
    const instance = await run(page, 'large', 'large');
    const { error, logs } = await runDone(page, instance);
    const probe = await stopProbe(page);
    note('latency', `max ${String(Math.round(probe.max))} ms`);
    expect(error).toBeNull();
    expect(logs).toEqual(Array<string>(5).fill('records 20000'));
    expect(await page.evaluate(() => (window as unknown as { __sizes: number[] }).__sizes)).toEqual(
      [20_000, 20_000, 20_000, 20_000, 0, 0, 0, 0, 0],
    );
    expect(await page.evaluate(() => (window as unknown as Recorded).__ended)).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('(W3) Rechnen hinter einer offenen Meldung endet mit timeout', async () => {
  const { app, page } = await start();
  try {
    await record(page);
    const code = `ecad.commands.register('go', async () => {
      const shown = ecad.ui.showMessage('x');
      setTimeout(() => { for (;;) {} }, 500);
      await shown;
    });`;
    await install(app, page, writePlugin('busy', code, ['go']));
    const from = Date.now();
    const instance = await run(page, 'busy', 'go');
    expect(await endReason(page, instance)).toBe('timeout');
    note('ended after', `${String(Date.now() - from)} ms`);
  } finally {
    await closeApp(app);
  }
});

// --- Druckfenster (M15, ADR 0092) -----------------------------------------------------------------

interface Seen {
  javascript: unknown;
  sandbox: unknown;
  contextIsolation: unknown;
  nodeIntegration: unknown;
  preload: unknown;
  ownSession: boolean;
  visible: boolean;
  focusable: boolean;
  url: string;
  reached: string[];
}

test('(M15) Druckfenster: unsichtbar, ohne Skript, Preload, IPC und Netz', async () => {
  const { app, page, userDataDir } = await start();
  try {
    const target = join(userDataDir, 'blatt.pdf');
    await stubSavePath(app, target);
    await app.evaluate(({ app: electron, session }, server) => {
      const g = globalThis as unknown as { __seen: unknown[] };
      g.__seen = [];
      electron.once('browser-window-created', (_event, win) => {
        const contents = win.webContents;
        contents.once('did-finish-load', () => {
          const prefs = (
            contents as unknown as { getLastWebPreferences(): Record<string, unknown> }
          ).getLastWebPreferences();
          const own = contents.session;
          const seen = {
            javascript: prefs['javascript'],
            sandbox: prefs['sandbox'],
            contextIsolation: prefs['contextIsolation'],
            nodeIntegration: prefs['nodeIntegration'],
            preload: prefs['preload'] ?? null,
            ownSession: own !== session.defaultSession && own.storagePath === null,
            visible: win.isVisible(),
            focusable: win.isFocusable(),
            url: contents.getURL(),
            reached: [] as string[],
          };
          g.__seen.push(seen);
          for (const url of [
            `http://${server}/print`,
            'https://self-test.invalid/',
            'app://ecad/assets/x.js',
            'file:///C:/Windows/win.ini',
          ]) {
            void own.fetch(url).then(
              (response) => {
                if (response.ok) seen.reached.push(url);
              },
              () => undefined,
            );
          }
        });
      });
    }, base);
    const printed = await page.evaluate(async () => {
      const sheet = { paper: 'A4', orientation: 'portrait' } as const;
      const begun = await window.ecad.print.beginPrint({
        jobs: [{ ...sheet, sheets: [{ index: 0, factor: 1, offsetX: 0, offsetY: 0 }] }],
        target: { type: 'file', suggestedName: 'blatt' },
        imageHashes: [],
      });
      if (!begun.ok) return begun.error.code;
      const { token } = begun.value;
      const page = { pageId: 'p', sheetWidth: 21_000, sheetHeight: 29_700, items: [] };
      await window.ecad.print.appendPrint({ token, pages: [page] });
      const done = await window.ecad.print.finishPrint({ token });
      return done.ok ? 'ok' : done.error.code;
    });
    expect(printed).toBe('ok');
    expect(existsSync(target)).toBe(true);
    const seen = await app.evaluate(() => (globalThis as unknown as { __seen: unknown[] }).__seen);
    expect(seen).toEqual([
      {
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: null,
        ownSession: true,
        visible: false,
        focusable: false,
        url: 'app://ecad/index.html',
        reached: [],
      } satisfies Seen,
    ]);
    expect(hits.filter((hit) => hit.includes('print'))).toEqual([]);
    // Das Fenster ist wieder weg.
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  } finally {
    await closeApp(app);
  }
});
