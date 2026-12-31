/**
 * M12 Gesamtabnahme (docs/plans/M12.md): Lasttest mit 500 Seiten und 76 500 Objekten. Ablauf: öffnen, blättern,
 * zoomen, 50-mal verschieben, prüfen, Stückliste, PDF, freigeben, speichern, hart beenden, wiederherstellen mit
 * Inhaltsvergleich. Alle Budgets werden weich geprüft, damit ein Lauf alle Werte liefert.
 *
 * Allein ausführen. `ECAD_LOAD_PAGES=1000`: dieselben Messungen ohne Grenzen.
 * `ECAD_LOAD_VARIANT=none|functions|freeContacts` (M14, Abnahme B7): Vorgabe `functions`, also Artikel mit Funktionen an
 * allen Betriebsmitteln; `freeContacts` zeigt dazu freie Kontakte im Spiegel, `none` ist der Aufbau bis M13.
 * `ECAD_LOAD_OUT=<Datei>`: Messwerte zusätzlich als JSON.
 * M15 (C6): Das Projekt-PDF mit Berichten trägt Sprünge; Dauer, Größe und Speicher werden gemessen, die Ziele mit
 * `m12-load-pdf` geprüft. `ECAD_LOAD_PDF=<Datei>` behält die Datei.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { LoadVariants, writeLoadProject, type LoadProject } from './m12-load.fixture';
import { checkLoadPdf, watchMemory } from './m12-load-pdf';
import { measureGesture } from './perfGesture';

const Pages = Number(process.env['ECAD_LOAD_PAGES'] ?? 500);
const Budgeted = Pages === 500;
const Variant =
  LoadVariants.find((v) => v === process.env['ECAD_LOAD_VARIANT']) ?? ('functions' as const);
const Moves = 50;

let root = '';
let project: LoadProject;
const values: Record<string, unknown> = {};

function record(name: string, value: unknown): void {
  values[name] = value;
  // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
  console.log(`M12-Last ${String(Pages)} ${Variant} ${name}: ${JSON.stringify(value)}`);
}

function budget(name: string, actual: number, limit: number): void {
  record(name, Math.round(actual * 10) / 10);
  if (Budgeted) expect.soft(actual, name).toBeLessThanOrEqual(limit);
}

test.beforeAll(async () => {
  test.setTimeout(900_000);
  root = mkdtempSync(join(tmpdir(), 'ecad-m12load-'));
  const t0 = Date.now();
  project = await writeLoadProject(root, Pages, Variant);
  record('Aufbau der Datei (s)', Math.round((Date.now() - t0) / 1000));
  record('Seiten/Objekte', [project.pages, project.objects]);
  record('Inhalt', project.counts);
  record('Dateigröße (MB)', Math.round(statSync(project.file).size / 1024 / 1024));
});

test.afterAll(() => {
  const out = process.env['ECAD_LOAD_OUT'];
  if (out !== undefined && out !== '') writeFileSync(out, JSON.stringify(values, null, 2));
  if (root !== '') rmSync(root, { recursive: true, force: true });
});

async function observeLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { __long?: number[] };
    if (g.__long !== undefined) return;
    const long: number[] = [];
    g.__long = long;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) long.push(entry.duration);
    }).observe({ entryTypes: ['longtask'] });
  });
}

/** Längste Aufgabe im Renderer seit dem letzten Aufruf. */
function longest(page: Page): Promise<number> {
  return page.evaluate(() => {
    const long = (globalThis as unknown as { __long: number[] }).__long;
    return Math.round(Math.max(0, ...long.splice(0)));
  });
}

/** Misst die längste Pause der Ereignisschleife in Main während `run`. */
async function mainPause(app: ElectronApplication, run: () => Promise<void>): Promise<number> {
  await app.evaluate(() => {
    const g = globalThis as unknown as { __probe: { max: number; timer: NodeJS.Timeout } };
    let last = performance.now();
    const probe = {
      max: 0,
      timer: setInterval(() => {
        const now = performance.now();
        probe.max = Math.max(probe.max, now - last);
        last = now;
      }, 5),
    };
    g.__probe = probe;
  });
  await run();
  return app.evaluate(() => {
    const g = globalThis as unknown as { __probe: { max: number; timer: NodeJS.Timeout } };
    clearInterval(g.__probe.timer);
    return g.__probe.max;
  });
}

const distribution = (values_: readonly number[]) => {
  const sorted = [...values_].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { median: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1) ?? 0) };
};

/** Ein Ziehen der Auswahl (zwei Schritte) samt Loslassen. */
function move(page: Page, from: { x: number; y: number }, dx: number) {
  return page.evaluate(
    async ({ start, delta }) => {
      const canvas = document.querySelector('[data-testid=overlay-canvas]');
      if (canvas === null) throw new Error('canvas fehlt');
      const task = (): Promise<void> =>
        new Promise((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            done();
          };
          channel.port2.postMessage(null);
        });
      const frame = async () => {
        await new Promise((done) => requestAnimationFrame(done));
        await task();
      };
      const fire = (type: string, x: number, y: number, buttons: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            clientX: x,
            clientY: y,
            button: type === 'pointermove' ? -1 : 0,
            buttons,
          }),
        );
      fire('pointerdown', start.x, start.y, 1);
      await frame();
      fire('pointermove', start.x + delta, start.y, 1);
      await frame();
      const t0 = performance.now();
      fire('pointermove', start.x + 2 * delta, start.y, 1);
      await task();
      const step = performance.now() - t0;
      await frame();
      const t1 = performance.now();
      fire('pointerup', start.x + 2 * delta, start.y, 0);
      await task();
      const release = performance.now() - t1;
      await frame();
      await new Promise((done) => setTimeout(done, 100));
      return { step, release };
    },
    { start: from, delta: dx },
  );
}

/** Prüfsumme je Teil des Dokuments (Schlüssel sortiert), ohne Sitzungskennung und Sitzungszähler. */
function fingerprint(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const result = await window.ecad.document.getSnapshot();
    if (!result.ok) throw new Error('getSnapshot');
    const canonical = (value: unknown): unknown => {
      if (Array.isArray(value)) {
        const items = value.map(canonical);
        const id = (v: unknown) => (v as { id?: unknown } | null)?.id;
        return items.every((i) => typeof id(i) === 'string')
          ? items.sort((a, b) => String(id(a)).localeCompare(String(id(b))))
          : items;
      }
      if (value === null || typeof value !== 'object') return value;
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
      );
    };
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(result.value)) {
      // Sitzungskennung und Änderungszähler der Sitzung beginnen nach der Wiederherstellung neu.
      if (key === 'sessionId' || key === 'revision') continue;
      const bytes = new TextEncoder().encode(JSON.stringify(canonical(value)));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const length = Array.isArray(value) ? `${String(value.length)}:` : '';
      out[key] =
        length +
        Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return out;
  });
}

async function kill(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const gone = new Promise((done) => child.once('exit', done));
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else child.kill('SIGKILL');
  await gone;
}

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

test(`Lasttest ${String(Pages)} Seiten`, async () => {
  test.setTimeout(1_500_000);
  const long = { timeout: 600_000 };
  let t0 = Date.now();
  const first = await launchApp();
  budget('Start bis Fenster (s)', (Date.now() - t0) / 1000, 3);
  const { app, page, userDataDir } = first;
  let killed = false;
  let expected: Record<string, string>;
  let revisionLabel: string;
  let saved: string;
  try {
    await setContentSize(app, 1600, 1000);
    await observeLongTasks(page);

    // --- Öffnen ---
    await stubOpenPath(app, project.file);
    t0 = Date.now();
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText(/Objekte: [1-9]/, long);
    await waitForRender(page);
    budget('Öffnen bis gezeichnete Seite (s)', (Date.now() - t0) / 1000, 5);
    await page.waitForTimeout(8000);
    record('Öffnen längste Aufgabe (ms)', await longest(page));

    // --- Blättern ---
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().click();
    const turns: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('ArrowDown');
      const start = Date.now();
      await page.keyboard.press('Enter');
      await waitForRender(page);
      turns.push(Date.now() - start);
    }
    record('Blättern je Seite (ms, mit Testweg)', distribution(turns));
    record('Blättern längste Aufgabe (ms)', await longest(page));

    // --- Zoomen und Verschieben ---
    const gesture = await measureGesture(page, false);
    record('Zoom/Pan Lastprojekt Bildabstand (ms)', gesture.interval);
    if (Budgeted) {
      expect.soft(gesture.interval.median, 'Bildabstand Median').toBeLessThanOrEqual(33.3);
      expect.soft(gesture.interval.p95, 'Bildabstand p95').toBeLessThanOrEqual(50);
    }
    await page.getByTestId('zoom-fit').click();
    await waitForRender(page);

    // --- Ein einzelnes Objekt verschieben (Messwert) ---
    {
      const point = await grabPoint(page);
      await page.getByTestId('tool-select').click();
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(1000);
      const releases: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        const delta = i % 2 === 0 ? 12 : -12;
        const x = point.x + (i % 2 === 0 ? 0 : 24);
        releases.push((await move(page, { x, y: point.y }, delta)).release);
      }
      record('Einzelnes Objekt: Loslassen (ms)', distribution(releases));
      await longest(page);
    }

    // --- 50-mal verschieben ---
    await clickMenu(app, 'edit.selectAll');
    await page.waitForTimeout(1500);
    const grab = await grabPoint(page);
    await longest(page);
    const steps: number[] = [];
    const releases: number[] = [];
    let offset = 0;
    for (let i = 0; i < Moves; i += 1) {
      const delta = i % 2 === 0 ? 12 : -12;
      const result = await move(page, { x: grab.x + offset, y: grab.y }, delta);
      offset += 2 * delta;
      steps.push(result.step);
      releases.push(result.release);
    }
    record('Verschieben: Schritt (ms)', distribution(steps));
    record('Verschieben: Loslassen (ms)', distribution(releases));
    budget('Ziehen: längster Schritt (ms)', Math.max(...steps), 33);
    budget('Loslassen: längste Pause (ms)', Math.max(...releases), 100);
    record('Verschieben längste Aufgabe (ms)', await longest(page));

    // --- Prüfen ---
    t0 = Date.now();
    await clickMenu(app, 'tools.checkProject');
    await expect(page.getByTestId('rule-message').first()).toBeVisible(long);
    record('Prüfen (s)', (Date.now() - t0) / 1000);
    record('Prüfen längste Aufgabe (ms)', await longest(page));

    // --- PDF der Seiten (noch ohne Berichte) ---
    const exportPdf = async (name: string): Promise<string> => {
      const pdf = join(root, `${name}.pdf`);
      await stubSavePath(app, pdf);
      const memory = await watchMemory(app);
      const began = Date.now();
      let text = '';
      const blocked = await mainPause(app, async () => {
        await clickMenu(app, 'file.export.projectPdf');
        const message = page.getByTestId('message').filter({
          hasText: /Export fertig|ungültig|fehl|nicht/,
        });
        await expect(message).toBeVisible(long);
        text = await message.innerText();
      });
      const seconds = (Date.now() - began) / 1000;
      record(`${name}: Speicher MB (Ausgang, Spitze)`, await memory());
      record(`${name}: Meldung`, text);
      record(`${name}: Dauer (s)`, seconds);
      // M15 (C6): Budget für das Projekt-PDF mit allen Blättern und Sprüngen.
      if (name === 'PDF mit Berichten' && Budgeted) {
        expect.soft(seconds, `${name}: Dauer (s)`).toBeLessThanOrEqual(30);
        expect
          .soft(statSync(pdf).size / 1024 / 1024, `${name}: Größe (MB)`)
          .toBeLessThanOrEqual(80);
      }
      record(`${name}: längste Pause Main (ms)`, Math.round(blocked));
      record(`${name}: längste Aufgabe (ms)`, await longest(page));
      const size = statSync(pdf, { throwIfNoEntry: false })?.size ?? 0;
      record(`${name}: Größe (MB)`, Math.round(size / 1024 / 1024));
      await page.getByTestId('message').click();
      return text;
    };
    expect(await exportPdf('PDF Seiten')).toContain('Export fertig');

    // --- Stückliste und Berichte ---
    await longest(page);
    t0 = Date.now();
    await clickMenu(app, 'reports.createDefaults');
    await expect(page.getByTestId('report-tree-def').first()).toBeVisible(long);
    record('Standardberichte anlegen (s)', (Date.now() - t0) / 1000);
    budget('Standardberichte anlegen: längste Aufgabe (ms)', await longest(page), 100);
    await page.waitForTimeout(20_000);
    budget('Berichtsseiten im Hintergrund: längste Aufgabe (ms)', await longest(page), 100);
    // Ein Commit, der die Berichte veralten lässt: gemessen wird die Berechnung in Stücken.
    await page.getByTestId('zoom-fit').click();
    await clickMenu(app, 'edit.selectAll');
    await page.waitForTimeout(1500);
    const again_ = await grabPoint(page);
    await longest(page); // der Testweg (getSnapshot) zählt nicht
    await move(page, again_, 12);
    budget('Verschieben mit Berichten: längste Aufgabe (ms)', await longest(page), 100);
    await page.waitForTimeout(20_000);
    record('Neuberechnung nach Änderung: längste Aufgabe (ms)', await longest(page));
    t0 = Date.now();
    await clickMenu(app, 'reports.show');
    await expect(page.getByTestId('report-window')).toBeVisible(long);
    budget('Berichtsfenster öffnen: längste Aufgabe (ms)', await longest(page), 100);
    await page.getByTestId('report-kind').selectOption('billOfMaterials');
    await expect(page.getByTestId('report-page-title')).toHaveAttribute(
      'data-page-count',
      /[1-9]/,
      long,
    );
    record('Stückliste sichtbar (s)', (Date.now() - t0) / 1000);
    record(
      'Stückliste Blätter',
      await page.getByTestId('report-page-title').getAttribute('data-page-count'),
    );
    record('Stückliste wählen: längste Aufgabe (ms)', await longest(page));
    await page.getByTestId('report-close').click();

    // --- PDF mit allen Berichten ---
    expect
      .soft(await exportPdf('PDF mit Berichten'), 'PDF mit Berichten')
      .toContain('Export fertig');

    // --- Freigeben ---
    await clickMenu(app, 'tools.manageRevisions');
    const revisions = page.getByTestId('revision-window');
    await revisions.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await start.getByTestId('revision-author').fill('QA');
    await start.getByTestId('revision-description').fill('Lasttest');
    await start.getByTestId('revision-description').press('Enter');
    await expect(start).toBeHidden(long);
    await page.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible(long);
    await longest(page);
    t0 = Date.now();
    const pause = await mainPause(app, async () => {
      await release.getByTestId('sign-name').press('Enter');
      await expect(revisions.getByTestId('revision-row')).toHaveAttribute(
        'data-status',
        'released',
        long,
      );
    });
    record('Freigeben (s)', (Date.now() - t0) / 1000);
    budget('Freigeben: Main angehalten (ms)', pause, 100);
    record('Freigeben längste Aufgabe in der Oberfläche (ms)', await longest(page));
    await page.keyboard.press('Escape');
    await expect(revisions).toBeHidden();

    // --- Speichern ---
    const target = join(root, 'gespeichert.ecad');
    await stubSavePath(app, target);
    t0 = Date.now();
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('gespeichert.ecad', long);
    await expect(page.getByTestId('status-dirty')).toHaveCount(0, long);
    record('Speichern unter (s)', (Date.now() - t0) / 1000);
    // Ein Speichern mit Änderung.
    await page.evaluate(() => window.ecad.project.updateInfo({ description: 'Lasttest' }));
    await expect(page.getByTestId('status-dirty')).toHaveCount(1, long);
    t0 = Date.now();
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0, long);
    budget('Speichern (s)', (Date.now() - t0) / 1000, 2);
    saved = sha(target);

    // --- Änderungen nach der Freigabe, dann hart beenden ---
    await page.getByTestId('zoom-fit').click();
    await waitForRender(page);
    await clickMenu(app, 'edit.selectAll');
    await page.waitForTimeout(1500);
    await clickMenu(app, 'edit.delete');
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toBeVisible(long);
    await prompt.getByTestId('revision-description').fill('nach Freigabe');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0', long);
    await expect(page.getByTestId('status-dirty')).toHaveCount(1);
    revisionLabel = await page.getByTestId('status-revision').innerText();
    await page.waitForTimeout(3000);
    expected = await fingerprint(page);
    await kill(app);
    killed = true;
  } finally {
    if (!killed) await closeApp(app);
  }

  process.env['ECAD_E2E_STARTUP_GATE'] = '1';
  let again;
  try {
    again = await launchApp(userDataDir);
  } finally {
    delete process.env['ECAD_E2E_STARTUP_GATE'];
  }
  try {
    await stubMessageBox(again.app, 0);
    t0 = Date.now();
    await again.app.evaluate(() => {
      (globalThis as unknown as { ecadStartupContinue: () => void }).ecadStartupContinue();
    });
    await expect(again.page.getByTestId('status-file')).toContainText('gespeichert.ecad', long);
    await waitForRender(again.page);
    record('Wiederherstellen (s)', (Date.now() - t0) / 1000);
    await expect(again.page.getByTestId('status-dirty')).toHaveCount(1);
    await expect(again.page.getByTestId('status-revision')).toHaveText(revisionLabel);
    const actual = await fingerprint(again.page);
    record(
      'Inhalt nach Wiederherstellung gleich',
      JSON.stringify(actual) === JSON.stringify(expected),
    );
    expect(actual, 'Inhalt nach Wiederherstellung').toEqual(expected);
    expect(sha(join(root, 'gespeichert.ecad')), 'Datei unverändert').toBe(saved);
    // Die freigegebene Revision A und ihr Stand sind noch da.
    await clickMenu(again.app, 'tools.manageRevisions');
    const revisions = again.page.getByTestId('revision-window');
    await revisions.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await revisions.getByTestId('compare-run').click();
    await expect(revisions.getByTestId('compare-change').first()).toBeVisible(long);
    await expect(revisions.getByTestId('revision-states-missing')).toBeHidden();

    // --- M15, C6: die Datei mit Berichten lesen und gegen das Modell prüfen (Stand wie beim Export) ---
    const pdf = join(root, 'PDF mit Berichten.pdf');
    const keep = process.env['ECAD_LOAD_PDF'];
    if (keep !== undefined && keep !== '') copyFileSync(pdf, keep);
    const copy = join(root, 'stand.ecad');
    copyFileSync(join(root, 'gespeichert.ecad'), copy);
    await checkLoadPdf(pdf, copy, record);
  } finally {
    await closeApp(again.app);
    rmSync(userDataDir, { recursive: true, force: true });
  }
});

/** Lage des ersten Symbols der angezeigten Seite (Fensterkoordinaten). */
async function grabPoint(page: Page): Promise<{ x: number; y: number }> {
  const position = await page.evaluate(async () => {
    const current = document.querySelector('[data-testid=nav-page][aria-current=page]');
    const pageId = current?.getAttribute('data-page-id');
    const result = await window.ecad.document.getSnapshot();
    if (!result.ok) throw new Error('getSnapshot');
    const symbol = result.value.pageObjects.find((o) => o.pageId === pageId && o.kind === 'symbol');
    return symbol?.kind === 'symbol' ? symbol.position : null;
  });
  if (position === null) throw new Error('kein Symbol auf der Seite');
  return pagePoint(page, position.x / 100, position.y / 100);
}
