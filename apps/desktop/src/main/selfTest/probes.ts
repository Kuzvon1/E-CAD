/**
 * Die Prüfpunkte des Selbsttests in der laufenden App (ADR 0074): dieselben Bausteine wie im Betrieb, mit eigenem
 * temporärem Benutzerverzeichnis und nie sichtbarem Fenster.
 */
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import type { BrowserWindow, Session } from 'electron';
import { createDocumentState, getOrderedPages, planPrint } from '@ecad/core';
import type {
  EcadResult,
  Logger,
  PageDisplayList,
  PluginEndReason,
  PrintBackend,
  ProjectDocumentStore,
} from '@ecad/core/contracts';
import { measurePrintFile } from '@ecad/io';
import { buildPageDisplayList } from '@ecad/render';
import { createSandboxManager } from '../plugins/sandboxManager';
import type { CreateSandbox } from '../plugins/sandboxHost';
import { AppHost, AppIndexUrl, AppScheme } from '../protocol/appUrls';
import type { AppFileList } from '../protocol/appProtocol';
import type { MainIoClient } from '../worker/client';
import { ExpectedFuses, readFuseWire, wrongFuses } from './fuses';
import type { SelfTestProbes } from './report';

const ManualUrl = `${AppScheme}://${AppHost}/manual.html`;
/** Weniger Text ist keine aufgebaute Handbuchseite. */
const MinManualLength = 500;

export interface SelfTestDeps {
  readonly packaged: boolean;
  readonly execPath: string;
  /** Eigenes, temporäres Benutzerverzeichnis. */
  readonly workDir: string;
  readonly window: BrowserWindow;
  readonly session: Session;
  readonly files: AppFileList;
  readonly store: ProjectDocumentStore;
  readonly io: MainIoClient;
  readonly loadFont: () => Promise<Uint8Array>;
  readonly translate: (key: string) => string;
  readonly createSandbox: CreateSandbox;
  /** Nur `toPdf`: Der Selbsttest druckt nichts. */
  readonly printBackend: Pick<PrintBackend, 'toPdf'>;
  readonly hullSource: string;
  readonly logger: Logger;
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function value<T>(result: EcadResult<T>, step: string): T {
  if (!result.ok) throw new Error(`${step}: ${result.error.code}`);
  return result.value;
}

/** Länge der Prüfstrecke in 1/100 mm. */
const TestLength = 10_000;

/** Ein A4-Blatt mit je 100 mm waagerecht und senkrecht und einem Text, damit auch die Schrift geladen wird. */
function printTestPage(): PageDisplayList {
  const stroke = { color: '#000000', width: 25, lineType: 'solid' } as const;
  const line = (x2: number, y2: number) =>
    ({ op: 'line', x1: 2_000, y1: 2_000, x2, y2, stroke }) as const;
  return {
    pageId: 'self-test',
    sheetWidth: 21_000,
    sheetHeight: 29_700,
    items: [
      {
        source: { type: 'frame' },
        layerId: null,
        bounds: { minX: 2_000, minY: 2_000, maxX: 12_000, maxY: 12_000 },
        commands: [
          line(2_000 + TestLength, 2_000),
          line(2_000, 2_000 + TestLength),
          {
            op: 'text',
            x: 3_000,
            y: 3_000,
            text: '100 mm',
            height: 350,
            rotation: 0,
            hAlign: 'left',
            vAlign: 'top',
            font: 'standard',
            color: '#000000',
            scaleX: 1,
          },
        ],
      },
    ],
  };
}

const startsWith = (bytes: Uint8Array, text: string): boolean =>
  Buffer.from(bytes.subarray(0, text.length)).toString('latin1') === text;

export function createSelfTestProbes(deps: SelfTestDeps): SelfTestProbes {
  const page = <T>(script: string): Promise<T> =>
    deps.window.webContents.executeJavaScript(script, true) as Promise<T>;

  let drawing: PageDisplayList | null = null;

  /** Neues Projekt → speichern → schließen → wieder öffnen; liefert die Zeichnung der ersten Seite. */
  const roundTrip = async (): Promise<PageDisplayList> => {
    if (drawing !== null) return drawing;
    const created = value(await deps.store.createNew({ name: 'Selbsttest' }), 'createNew');
    const file = join(deps.workDir, 'self-test.ecad');
    value(await created.saveAs(file), 'saveAs');
    await created.close();
    const { session } = value(await deps.store.open(file), 'open');
    try {
      const snapshot = value(await session.loadDocument(), 'loadDocument');
      const state = value(createDocumentState(snapshot), 'state');
      const first = getOrderedPages(state)[0];
      if (first === undefined) throw new Error('keine Seite');
      drawing = buildPageDisplayList(first.id, {
        state,
        projectInfo: value(await session.getInfo(), 'getInfo'),
        translate: deps.translate,
        language: 'de',
        purpose: 'screen',
      });
      return drawing;
    } finally {
      await session.close();
    }
  };

  const blocked = async (url: string): Promise<void> => {
    try {
      await deps.session.fetch(url);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      expect(message.includes('ERR_BLOCKED_BY_CLIENT'), `nicht von der App gesperrt: ${message}`);
      return;
    }
    throw new Error(`erreichbar: ${url.split(':')[0] ?? ''}`);
  };

  return {
    packaged: () => {
      expect(deps.packaged, 'nicht paketiert');
      return Promise.resolve('paketiert');
    },

    fuses: async () => {
      const wire = await readFuseWire(deps.execPath);
      if (wire === null || wire.length < ExpectedFuses.length) throw new Error('nicht lesbar');
      const wrong = wrongFuses(wire);
      expect(wrong.length === 0, `abweichend: ${wrong.join(', ')}`);
      return `${String(ExpectedFuses.length)} Fuses wie festgelegt`;
    },

    renderer: async () => {
      // Die Oberfläche meldet sich über `window.ecad`; damit ist auch die Absenderprüfung durchlaufen.
      const url = await page<string>(`new Promise((resolve, reject) => {
        const until = Date.now() + 15000;
        const look = () => {
          if (document.querySelector('[data-testid=placeholder]') && window.ecad) {
            window.ecad.project.getState().then(
              (state) => (state.ok ? resolve(location.href) : reject(new Error(state.error.code))),
              reject,
            );
          } else if (Date.now() > until) reject(new Error('Oberfläche baut sich nicht auf'));
          else setTimeout(look, 100);
        };
        look();
      })`);
      expect(url === AppIndexUrl, `falsche Adresse: ${url}`);
      return AppIndexUrl;
    },

    database: async () => {
      await roundTrip();
      return 'angelegt, gespeichert, geöffnet';
    },

    worker: async () => {
      const files = value(await deps.io.run('writeSvg', { pages: [await roundTrip()] }), 'worker');
      expect(files[0] !== undefined && startsWith(files[0], '<'), 'kein Ergebnis');
      return 'SVG im Worker erzeugt';
    },

    font: async () => {
      const bytes = await deps.loadFont();
      expect(bytes.length > 100_000, 'Schriftdatei unvollständig');
      const loaded = await page<number>(
        `document.fonts.load("16px 'ECAD Standard'").then((faces) => faces.length)`,
      );
      expect(loaded > 0, 'Schrift in der Oberfläche nicht geladen');
      return `${String(bytes.length)} Bytes`;
    },

    pdf: async () => {
      const list = await roundTrip();
      value(
        await deps.io.run('pdfBegin', {
          metadata: {
            title: 'Selbsttest',
            author: '',
            subject: 'Selbsttest',
            creator: 'ECAD Studio',
            creationDate: null,
          },
          font: await deps.loadFont(),
        }),
        'pdfBegin',
      );
      value(await deps.io.run('pdfAppend', { pages: [list] }), 'pdfAppend');
      const pdf = value(await deps.io.run('pdfFinish', { bookmarks: [] }), 'pdfFinish');
      expect(startsWith(pdf, '%PDF-'), 'keine PDF-Datei');
      return `${String(pdf.length)} Bytes`;
    },

    // Druckdatei erzeugen und nachmessen (ADR 0092); an einen Drucker geht nichts.
    print: async () => {
      const list = printTestPage();
      const [job] = planPrint([{ width: list.sheetWidth, height: list.sheetHeight }], {
        mode: 'actual',
        paper: 'A4',
      });
      if (job === undefined) throw new Error('kein Auftrag');
      const html = value(
        await deps.io.run('buildPrintDocument', { job, pages: [list] }),
        'buildPrintDocument',
      );
      const pdf = value(await deps.printBackend.toPdf(job, html, () => null), 'toPdf');
      const sheets = value(
        measurePrintFile(pdf, (data, maxOutputLength) => inflateSync(data, { maxOutputLength })),
        'measurePrintFile',
      );
      const [sheet] = sheets;
      if (sheet === undefined || sheets.length !== 1) throw new Error('nicht genau ein Blatt');
      expect(
        Math.abs(sheet.width - list.sheetWidth) <= 50 &&
          Math.abs(sheet.height - list.sheetHeight) <= 50,
        `Blattmaß ${String(sheet.width)} × ${String(sheet.height)}`,
      );
      const lengths = sheet.lines.map((l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1));
      const found = lengths.filter((l) => Math.abs(l - TestLength) <= 10);
      expect(found.length >= 2, `keine Strecke von 100 mm in ${String(lengths.length)} Strecken`);
      return `100 mm gemessen: ${found.map((l) => (l / 100).toFixed(2)).join(' und ')} mm`;
    },

    pluginSandbox: () =>
      new Promise((resolve, reject) => {
        let error: string | null | undefined;
        let logged = false;
        const manager = createSandboxManager({
          createSandbox: deps.createSandbox,
          hullSource: deps.hullSource,
          sharedMemoryBytes: () => 0,
          emitMessage: ({ message }) => {
            if (message.type === 'log') logged = message.text === 'undefined';
            if (message.type === 'runDone') error = message.error;
          },
          emitEnded: ({ reason }: { readonly reason: PluginEndReason }) => {
            if (reason === 'finished' && error === null && logged) {
              resolve('Skript lief abgeschottet');
            } else reject(new Error(`Sandbox: ${reason} ${error ?? ''}`));
          },
          logger: deps.logger,
        });
        const started = manager.start({
          source: 'script',
          id: 'self-test',
          permissions: [],
          commands: null,
          code: 'ecad.log(typeof require);',
          language: 'de',
        });
        if (!started.ok) {
          reject(new Error(started.error.code));
          return;
        }
        const sent = manager.send(started.value.instanceId, {
          type: 'run',
          runId: 1,
          commandId: 'main',
        });
        if (!sent.ok) reject(new Error(sent.error.code));
      }),

    // Die Seite gehört ins Paket und muss sich aufbauen.
    manual: async () => {
      expect(deps.files.has('/manual.html'), 'Handbuchseite fehlt im Paket');
      await deps.window.loadURL(ManualUrl);
      const found = await page<{ headings: number; length: number }>(`new Promise((resolve) => {
        const until = Date.now() + 10000;
        const look = () => {
          const headings = document.querySelectorAll('h1, h2').length;
          const length = document.body ? document.body.innerText.trim().length : 0;
          if ((headings > 0 && length >= ${String(MinManualLength)}) || Date.now() > until) {
            resolve({ headings, length });
          } else setTimeout(look, 100);
        };
        look();
      })`);
      expect(
        found.headings > 0 && found.length >= MinManualLength,
        `Handbuch ohne Inhalt: ${String(found.headings)} Überschriften, ${String(found.length)} Zeichen`,
      );
      return `${String(found.headings)} Überschriften, ${String(found.length)} Zeichen`;
    },

    licenses: () => {
      const own = ['LICENSE', 'NOTICE', 'NotoSans-OFL', 'THIRD-PARTY'].map((name) => {
        const file = deps.files.get(`/licenses/${name}.txt`);
        if (file === undefined || statSync(file).size === 0) throw new Error(`fehlt: ${name}`);
        return name;
      });
      // Electron und Chromium liegen neben der EXE (nur in der Auslieferung).
      const beside = deps.packaged ? ['LICENSE.electron.txt', 'LICENSES.chromium.html'] : [];
      for (const name of beside) {
        expect(existsSync(join(dirname(deps.execPath), name)), `fehlt: ${name}`);
      }
      return Promise.resolve([...own, ...beside].join(', '));
    },

    network: async () => {
      // `.invalid` ist nie auflösbar; gesperrt wird schon vor jeder Namensauflösung.
      await blocked('https://self-test.invalid/');
      await blocked(pathToFileURL(deps.execPath).href);
      const reached = await page<boolean>(
        `fetch('https://self-test.invalid/').then(() => true, () => false)`,
      );
      expect(!reached, 'Netz aus der Oberfläche erreichbar');
      return 'Netz und file: gesperrt';
    },
  };
}
