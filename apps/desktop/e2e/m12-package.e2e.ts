/**
 * M12 T3: `app://` (ADR 0072) und das Paket (ADR 0071, 0074). Die Paketprüfungen brauchen `pnpm dist:e2e` und werden
 * ohne `release/` übersprungen. Die übrigen laufen gegen den Build und, mit `ECAD_E2E_EXE`, gegen die Testfassung.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { expect, test } from '@playwright/test';
import type * as Fuses from '@electron/fuses';
import { SelfTestChecks, type SelfTestReport } from '@ecad/core/contracts';
import { closeApp, launchApp } from './helpers';

// CommonJS: benannte Importe gehen aus ESM nicht.
const { FuseV1Options, getCurrentFuseWire } = createRequire(import.meta.url)(
  '@electron/fuses',
) as typeof Fuses;

const Release = resolve(import.meta.dirname, '../release');
const Delivery = join(Release, 'win-unpacked');
const Exe = join(Delivery, 'ECAD Studio.exe');
const Asar = join(Delivery, 'resources/app.asar');
const TestAsar = join(Release, 'e2e/resources/app.asar');

test.describe('app://', () => {
  test('liefert nur die Dateiliste; fremde Pfade, Methoden und file: werden abgewiesen', async () => {
    const { app, page } = await launchApp();
    try {
      expect(page.url()).toBe('app://ecad/index.html');
      const answers = await app.evaluate(async ({ session }) => {
        const ask = async (url: string, method = 'GET') => {
          try {
            const response = await session.defaultSession.fetch(url, { method });
            return {
              status: response.status,
              csp: response.headers.get('content-security-policy') ?? '',
              sniff: response.headers.get('x-content-type-options') ?? '',
            };
          } catch (cause) {
            return { status: String(cause), csp: '', sniff: '' };
          }
        };
        return {
          index: await ask('app://ecad/index.html'),
          unknown: await ask('app://ecad/fehlt.html'),
          up: await ask('app://ecad/../../package.json'),
          encodedUp: await ask('app://ecad/%2e%2e/%2e%2e/package.json'),
          slash: await ask('app://ecad/..%2f..%2fpackage.json'),
          backslash: await ask('app://ecad/..%5c..%5cpackage.json'),
          post: await ask('app://ecad/index.html', 'POST'),
          host: await ask('app://fremd/index.html'),
          file: await ask('file:///C:/Windows/win.ini'),
          net: await ask('https://example.invalid/'),
        };
      });
      expect(answers.index.status).toBe(200);
      expect(answers.index.csp).toContain("frame-ancestors 'none'");
      expect(answers.index.csp).toContain("form-action 'none'");
      expect(answers.index.csp).toContain("default-src 'self'");
      expect(answers.index.sniff).toBe('nosniff');
      for (const key of ['unknown', 'up', 'encodedUp', 'slash', 'backslash'] as const) {
        expect(answers[key].status, key).toBe(404);
      }
      expect(answers.post.status).toBe(405);
      for (const key of ['host', 'file', 'net'] as const) {
        expect(String(answers[key].status), key).toContain('ERR_BLOCKED_BY_CLIENT');
      }
      const fromPage = await page.evaluate(() =>
        fetch('file:///C:/Windows/win.ini').then(
          () => 'geladen',
          () => 'gesperrt',
        ),
      );
      expect(fromPage).toBe('gesperrt');
    } finally {
      await closeApp(app);
    }
  });
});

interface Entry {
  readonly path: string;
  readonly content: Buffer;
}

/** Inhalt eines Archivs (Kopf: Pickle mit JSON; Daten dahinter). */
function asarEntries(file: string): Entry[] {
  const data = readFileSync(file);
  const header = JSON.parse(data.toString('utf8', 16, 16 + data.readUInt32LE(12))) as Node;
  const base = 8 + data.readUInt32LE(4);
  const entries: Entry[] = [];
  const walk = (node: Node, prefix: string): void => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      if (child.files !== undefined) walk(child, `${prefix}${name}/`);
      else {
        const start = base + Number(child.offset);
        const content = data.subarray(start, start + (child.size ?? 0));
        entries.push({ path: `${prefix}${name}`, content });
      }
    }
  };
  walk(header, '');
  return entries;
}

interface Node {
  readonly files?: Record<string, Node>;
  readonly offset?: string;
  readonly size?: number;
}

const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

/** Startet eine EXE mit `--self-test`; `temp` nimmt auch deren temporäres Benutzerverzeichnis auf. */
function selfTest(
  exe: string,
  temp: string,
  env: Record<string, string> = {},
  args: readonly string[] = [],
): { code: number | null; report: SelfTestReport | null; output: string } {
  const target = join(temp, 'ergebnis.json');
  rmSync(target, { force: true });
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE'),
  );
  const run = spawnSync(exe, [`--self-test=${target}`, ...args], {
    env: { ...base, TEMP: temp, TMP: temp, ...env },
    timeout: 60_000,
    encoding: 'utf8',
  });
  const report = existsSync(target)
    ? (JSON.parse(readFileSync(target, 'utf8')) as SelfTestReport)
    : null;
  return { code: run.status, report, output: `${run.stdout}${run.stderr}` };
}

const PackageMissing = !existsSync(Exe) || !existsSync(TestAsar);

// Ohne Paket scheitert `pnpm e2e` nicht, sagt aber in der Testliste, dass nichts davon geprüft ist.
if (PackageMissing) {
  test('ACHTUNG: Paketprüfungen NICHT gelaufen, release/ fehlt (`pnpm dist:e2e`)', () => {
    process.stdout.write(
      '\n*** ACHTUNG: Paket, Fuses, Archiv und Selbsttest sind NICHT geprüft. ' +
        'Erst `pnpm --filter @ecad/desktop dist:e2e`, dann m12-package. ***\n\n',
    );
  });
}

/** Fragt die DevTools über `--remote-debugging-pipe` (Deskriptor 3 hinein, 4 heraus) nach ihrer Fassung. */
function answersOnPipe(exe: string, temp: string): Promise<boolean> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE'),
  );
  const run = spawn(exe, [`--self-test=${join(temp, 'pipe.json')}`, '--remote-debugging-pipe'], {
    env: { ...env, TEMP: temp, TMP: temp },
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
  });
  let answer = '';
  (run.stdio[4] as Readable).on('data', (chunk: Buffer) => (answer += chunk.toString('utf8')));
  const command = run.stdio[3] as Writable;
  command.on('error', () => undefined);
  command.write('{"id":1,"method":"Browser.getVersion"}\0');
  const limit = setTimeout(() => run.kill(), 60_000);
  return new Promise((done, failed) => {
    run.on('error', failed);
    run.on('close', () => {
      clearTimeout(limit);
      done(answer.includes('"id":1'));
    });
  });
}

test.describe('Paket', () => {
  test.skip(PackageMissing, 'NICHT GEPRÜFT: erst `pnpm dist:e2e` bauen');

  test('beide Ausgaben haben dasselbe Archiv', () => {
    expect(sha256(TestAsar)).toBe(sha256(Asar));
  });

  test('das Archiv enthält nur out/** und package.json, ohne Spuren dieses Rechners', () => {
    const entries = asarEntries(Asar);
    const paths = entries.map((entry) => entry.path);
    expect(paths.filter((path) => path !== 'package.json' && !path.startsWith('out/'))).toEqual([]);
    expect(paths.filter((path) => /\.(tsx?|map)$|\.test\.|node_modules/.test(path))).toEqual([]);

    const repo = resolve(import.meta.dirname, '../../..');
    const traces = [homedir(), repo, 'E-CAD', 'sourceMappingURL', userInfo().username].flatMap(
      (text) => [text, text.replaceAll('\\', '/'), text.replaceAll('\\', '\\\\')],
    );
    const mail = /[A-Za-z0-9._%+-]+@[A-Za-z][A-Za-z0-9-]*\.[A-Za-z]{2,}/;
    const found: string[] = [];
    for (const { path, content } of entries) {
      if (path.endsWith('.ttf')) continue;
      const text = content.toString('utf8');
      const lower = text.toLowerCase();
      for (const trace of traces) {
        if (lower.includes(trace.toLowerCase())) found.push(`${path}: ${trace}`);
      }
      // Lizenztexte Dritter bleiben unverändert.
      const address = path.endsWith('/THIRD-PARTY.txt') ? null : mail.exec(text);
      if (address !== null) found.push(`${path}: ${address[0]}`);
    }
    expect(found).toEqual([]);

    // Kein Personenname als Rechteinhaber, auch auf einem anderen Rechner als dem des Anwenders.
    const notice = entries.find((entry) => entry.path.endsWith('/NOTICE.txt'));
    expect(notice?.content.toString('utf8')).toMatch(/^Copyright \d{4} ECAD Studio\r?$/m);

    const manifest = entries.find((entry) => entry.path === 'package.json');
    expect(JSON.parse(manifest?.content.toString('utf8') ?? '{}')).toMatchObject({
      author: 'ECAD Studio',
      productName: 'ECAD Studio',
    });
  });

  test('Electrons Vorgabeprogramm liegt nicht im Paket', () => {
    expect(existsSync(join(Delivery, 'resources/default_app.asar'))).toBe(false);
    expect(existsSync(Asar)).toBe(true);
  });

  test('Lizenzen liegen bei', () => {
    const paths = asarEntries(Asar);
    const third = paths.find((e) => e.path === 'out/renderer/licenses/THIRD-PARTY.txt');
    for (const name of ['react ', 'react-dom ', 'i18next ', 'react-i18next ', 'scheduler ']) {
      expect(third?.content.toString('utf8')).toContain(`\n${name}`);
    }
    for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
      expect(existsSync(join(Delivery, name)), name).toBe(true);
    }
  });

  test('die Fuses der Auslieferung stehen wie in ADR 0071', async () => {
    const wire = await getCurrentFuseWire(Exe);
    // Zeichen der Fuse: `1` = an.
    const state = (fuse: Fuses.FuseV1Options): string => (Number(wire[fuse]) === 49 ? 'an' : 'aus');
    expect({
      runAsNode: state(FuseV1Options.RunAsNode),
      cookie: state(FuseV1Options.EnableCookieEncryption),
      nodeOptions: state(FuseV1Options.EnableNodeOptionsEnvironmentVariable),
      inspect: state(FuseV1Options.EnableNodeCliInspectArguments),
      integrity: state(FuseV1Options.EnableEmbeddedAsarIntegrityValidation),
      onlyAsar: state(FuseV1Options.OnlyLoadAppFromAsar),
      snapshot: state(FuseV1Options.LoadBrowserProcessSpecificV8Snapshot),
      fileProtocol: state(FuseV1Options.GrantFileProtocolExtraPrivileges),
    }).toEqual({
      runAsNode: 'aus',
      cookie: 'aus',
      nodeOptions: 'aus',
      inspect: 'aus',
      integrity: 'an',
      onlyAsar: 'an',
      snapshot: 'aus',
      fileProtocol: 'aus',
    });
  });

  test('Selbsttest ok, auch mit ELECTRON_RUN_AS_NODE, NODE_OPTIONS und --inspect', () => {
    const temp = mkdtempSync(join(tmpdir(), 'ecad-pkg-'));
    const userData = join(process.env['APPDATA'] ?? '', 'ECAD Studio');
    const hadUserData = existsSync(userData);
    const marker = join(temp, 'eingeschleust');
    const hook = join(temp, 'hook.cjs');
    writeFileSync(hook, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');\n`);
    try {
      for (const hostile of [false, true]) {
        const run = selfTest(
          Exe,
          temp,
          hostile
            ? {
                ELECTRON_RUN_AS_NODE: '1',
                NODE_OPTIONS: `--require ${hook.replaceAll('\\', '/')}`,
              }
            : {},
          hostile ? ['--inspect=127.0.0.1:0'] : [],
        );
        expect(run.report?.checks.filter((check) => !check.ok)).toEqual([]);
        expect(run.report?.checks.map((check) => check.check)).toEqual([...SelfTestChecks]);
        expect(run.code).toBe(0);
        expect(run.output).not.toContain('Debugger listening');
      }
      // Gegenprobe: ohne gesetzte Fuses reagiert dasselbe Archiv auf `--inspect`.
      const open = selfTest(join(Release, 'e2e/electron.exe'), temp, {}, ['--inspect=127.0.0.1:0']);
      expect(open.output).toContain('Debugger listening');
      expect(open.report?.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual([
        'packaged',
        'fuses',
      ]);
      expect(existsSync(marker)).toBe(false);
      expect(existsSync(userData)).toBe(hadUserData);
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  test('die Auslieferung lässt sich nicht per Remote-Debugging steuern', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'ecad-pkg-'));
    try {
      // Nur mit Selbsttest, damit nie ein Fenster erscheint.
      const port = selfTest(Exe, temp, {}, ['--remote-debugging-port=0']);
      expect(port.output).not.toContain('DevTools listening');
      expect(port.code).toBe(0);
      expect(await answersOnPipe(Exe, temp)).toBe(false);
      // Gegenprobe: Die Testfassung behält beides, sonst könnte Playwright sie nicht steuern.
      const open = join(Release, 'e2e/electron.exe');
      expect(selfTest(open, temp, {}, ['--remote-debugging-port=0']).output).toContain(
        'DevTools listening',
      );
      expect(await answersOnPipe(open, temp)).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  test('ein geändertes Byte im Archiv: das Programm startet nicht', () => {
    test.setTimeout(300_000);
    const temp = mkdtempSync(join(tmpdir(), 'ecad-pkg-'));
    const copy = join(temp, 'app');
    try {
      mkdirSync(copy);
      cpSync(Delivery, copy, { recursive: true });
      const archive = join(copy, 'resources/app.asar');
      const original = readFileSync(archive);
      const inside = (path: string): number => {
        const entry = asarEntries(Asar).find((e) => e.path.startsWith(path));
        if (entry === undefined) throw new Error(path);
        return original.indexOf(entry.content) + Math.floor(entry.content.length / 2);
      };
      const places = {
        Kopf: original.indexOf('"offset"') + 2,
        Main: inside('out/main/index.js'),
        Oberfläche: inside('out/renderer/assets/index-'),
      };
      for (const [name, at] of Object.entries(places)) {
        const changed = Buffer.from(original);
        changed[at] = (changed[at] ?? 0) ^ 1;
        writeFileSync(archive, changed);
        const run = selfTest(join(copy, 'ECAD Studio.exe'), temp);
        expect(run.report, name).toBeNull();
        expect(run.code, name).not.toBe(0);
      }
      writeFileSync(archive, original);
      expect(selfTest(join(copy, 'ECAD Studio.exe'), temp).code).toBe(0);
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
