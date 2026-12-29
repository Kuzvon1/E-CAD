/**
 * M13 T5: Einsetzen in Leitungen, automatisches Verbinden und „Löschen und Leitung schließen“ auf der
 * Zeichenfläche (docs/plans/M13.md, „T5 im Detail“, Abnahme 1 bis 5).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, PlacementWiringPlan, Point } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubSavePath,
  waitForRender,
  type LaunchOptions,
} from './helpers';

const Fuse = 'Sicherung, 1-polig';
const Main3 = 'Schütz Hauptkontakte, 3-polig';

interface Session {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** Speichert und liest den Stand aus der Datei. */
  readonly state: () => Promise<DocumentState>;
}

async function start(
  run: (session: Session) => Promise<void>,
  options: LaunchOptions = {},
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13w-'));
  const file = join(dir, 'w.ecad');
  const { app, page } = await launchApp(undefined, options);
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('w.ecad');
    let saves = 0;
    const state = async (): Promise<DocumentState> => {
      // Jedes Mal in eine neue Datei: Ihr Name in der Statuszeile zeigt, dass sie den jetzigen Stand hat.
      const name = `w${String((saves += 1))}.ecad`;
      await stubSavePath(app, join(dir, name));
      await clickMenu(app, 'file.saveAs');
      await expect(page.getByTestId('status-file')).toContainText(name);
      await expect(page.getByTestId('status-dirty')).toHaveCount(0);
      return stateOfFile(join(dir, name));
    };
    await run({ app, page, state });
  } finally {
    await closeApp(app);
  }
}

const objects = (page: Page, count: number) =>
  expect(page.getByTestId('status-objects')).toHaveText(`Objekte: ${String(count)}`);

async function move(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const point = await pagePoint(page, x, y);
  await page.mouse.move(point.x, point.y);
  return point;
}

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const point = await move(page, x, y);
  await page.mouse.click(point.x, point.y);
}

async function connector(
  { app, page }: Session,
  template: string,
  x: number,
  y: number,
  turns = 0,
): Promise<void> {
  await clickMenu(app, 'insert.potentialConnector');
  const choice = page.getByTestId('potential-choice');
  const option = choice.locator('option', { hasText: template }).first();
  await choice.selectOption((await option.getAttribute('value')) ?? '');
  await page.getByTestId('dialog-ok').click();
  await move(page, x, y);
  for (let i = 0; i < turns; i += 1) await page.keyboard.press('Space');
  await clickAt(page, x, y);
  await page.keyboard.press('Escape');
}

/** Leitung von `from` zum freien Ende `to` (Rechtsklick beendet). */
async function wire(
  { app, page }: Session,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  await clickMenu(app, 'insert.wire');
  await clickAt(page, from[0], from[1]);
  const end = await move(page, to[0], to[1]);
  await page.mouse.click(end.x, end.y, { button: 'right' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

async function place(page: Page, query: string, x: number, y: number): Promise<void> {
  await startPlacing(page, query);
  await clickAt(page, x, y);
  await page.keyboard.press('Escape');
}

const preview = (page: Page): Promise<PlacementWiringPlan | null> =>
  page.evaluate(() =>
    (
      globalThis as unknown as { __ECAD_WIRING_PREVIEW__: () => PlacementWiringPlan | null }
    ).__ECAD_WIRING_PREVIEW__(),
  );

const span = (points: readonly Point[]): string =>
  [points[0], points[points.length - 1]]
    .map((p) => `${String(p?.x)},${String(p?.y)}`)
    .sort()
    .join(' – ');

/** Alle Leitungen als Endpunktpaare, sortiert. */
async function wireSpans(state: DocumentState): Promise<string[]> {
  const { wirePoints } = await import('@ecad/core');
  return [...state.pageObjects.values()]
    .flatMap((o) => (o.kind === 'wire' ? [span(wirePoints(state, o))] : []))
    .sort();
}

/** Was nach dem Klick an Leitungen da sein muss, wenn genau der Plan ausgeführt wird. */
function expected(
  before: readonly string[],
  cut: readonly string[],
  plan: PlacementWiringPlan,
): string[] {
  return [
    ...before.filter((s) => !cut.includes(s)),
    ...plan.insertions.flatMap((i) => i.pieces.map(span)),
    ...plan.connections.map((c) => span(c.points)),
  ].sort();
}

test('A3: dreipoliges Symbol in drei Leitungen, ein Strg+Z nimmt alles zurück', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    for (const [template, x] of [
      ['L1', 100],
      ['L2', 108],
      ['L3', 116],
    ] as const) {
      await connector(session, template, x, 40);
      await wire(session, [x, 40], [x, 200]);
    }
    await objects(page, 6);
    const before = await wireSpans(await state());

    await startPlacing(page, Main3);
    await move(page, 100, 100);
    const plan = await preview(page);
    expect(plan?.insertions).toHaveLength(3);
    expect(plan?.connections).toHaveLength(0);
    await page.screenshot({ path: 'test-results/m13-wiring-insert-preview.png' });
    await clickAt(page, 100, 100);
    await page.keyboard.press('Escape');
    await objects(page, 10);
    if (plan === null) throw new Error('kein Plan');
    // Die drei ursprünglichen Leitungen sind aufgetrennt, sonst nichts.
    expect(await wireSpans(await state())).toEqual(expected(before, before, plan));
    await page.screenshot({ path: 'test-results/m13-wiring-insert-done.png' });

    await clickMenu(app, 'edit.undo');
    await objects(page, 6);
    expect(await wireSpans(await state())).toEqual(before);
  });
});

test('A4: Einstiegsbeispiel ohne Leitungswerkzeug, mit eingeschaltetem Verbinden', async () => {
  test.setTimeout(180_000);
  await start(
    async (session) => {
      const { app, page, state } = session;
      await expect(page.getByTestId('toggle-auto-connect')).toHaveAttribute('aria-pressed', 'true');
      await connector(session, '24V', 100, 40);
      await connector(session, '0V', 100, 200, 2);
      await objects(page, 2);
      // Nach jedem Schritt: Zahl der Objekte (Symbol plus entstehende Leitungen) laut ADR 0083.
      const steps = [
        [Fuse, 60, 4],
        ['Drucktaster, Öffner', 92, 6],
        ['Drucktaster, Schließer', 120, 8],
      ] as const;
      for (const [query, y, count] of steps) {
        await place(page, query, 100, y);
        await objects(page, count);
      }
      await startPlacing(page, 'Schützspule');
      await move(page, 100, 160);
      const plan = await preview(page);
      expect(plan?.connections).toHaveLength(2);
      await page.screenshot({ path: 'test-results/m13-wiring-connect-preview.png' });
      await clickAt(page, 100, 160);
      await page.keyboard.press('Escape');
      await objects(page, 11);
      const spans = await wireSpans(await state());
      expect(spans).toHaveLength(5);
      for (const c of plan?.connections ?? []) expect(spans).toContain(span(c.points));

      await clickMenu(app, 'edit.undo');
      await objects(page, 8);
    },
    { autoConnect: true },
  );
});

test('Schalter und Strg: ohne Leitungen', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page } = session;
    const toggle = page.getByTestId('toggle-auto-connect');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAccessibleName('Automatisch verbinden: Aus');
    await expect(toggle).toContainText('verbinden:');
    // einzeilige Werkzeugleiste bei 1600 px
    expect((await page.getByTestId('toolbar').boundingBox())?.height).toBeLessThan(40);
    await expect(toggle).toContainText('Aus');
    await page.screenshot({ path: 'test-results/m13-wiring-toolbar-off.png' });
    await connector(session, '24V', 100, 40);
    await place(page, Fuse, 100, 60);
    await objects(page, 2);

    // per Tastatur einschalten
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toContainText('Ein');
    await expect.poll(async () => (await menuItem(app, 'view.autoConnect'))?.checked).toBe(true);
    await page.screenshot({ path: 'test-results/m13-wiring-toolbar-on.png' });
    // schmales und niedriges Fenster: der Schalter bleibt sichtbar
    for (const [width, height] of [
      [800, 700],
      [1000, 500],
    ] as const) {
      await setContentSize(app, width, height);
      await expect(toggle).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: `test-results/m13-wiring-toolbar-${String(width)}.png` });
    }
    await setContentSize(app, 1600, 1000);
    await waitForRender(page);

    await startPlacing(page, 'Schützspule');
    await move(page, 100, 100);
    await expect.poll(async () => (await preview(page))?.connections.length).toBe(1);
    // `Strg` blendet die Vorschau sofort aus und beim Loslassen wieder ein.
    await page.keyboard.down('Control');
    expect(await preview(page)).toBeNull();
    await page.keyboard.up('Control');
    expect((await preview(page))?.connections).toHaveLength(1);
    await page.keyboard.down('Control');
    await clickAt(page, 100, 100);
    await page.keyboard.up('Control');
    await page.keyboard.press('Escape');
    await objects(page, 3);
  });
});

test('Ziehen aus der Bibliothek, Tastatur, Einfügen und Verschieben', async () => {
  test.setTimeout(240_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await connector(session, '24V', 212, 28);
    await wire(session, [212, 28], [212, 260]);
    await objects(page, 2);

    // Ziehen aus der Bibliothek
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill(Fuse);
    const canvas = page.getByTestId('overlay-canvas');
    const box = await canvas.boundingBox();
    if (box === null) throw new Error('canvas');
    const at = await pagePoint(page, 212, 60);
    await page
      .getByTestId('library-symbol')
      .first()
      .dragTo(canvas, { targetPosition: { x: at.x - box.x, y: at.y - box.y } });
    await objects(page, 4);

    // Tastatur: Vorschau erscheint in der Blattmitte (212, 148); `Eingabe` setzt ab
    await startPlacing(page, Fuse);
    await canvas.focus();
    await page.getByTestId('surface').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await preview(page))?.insertions.length).toBe(1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await objects(page, 6);

    // `Strg+Eingabe` setzt ohne Leitungen ab
    await startPlacing(page, Fuse);
    await page.getByTestId('surface').focus();
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Escape');
    await objects(page, 7);
    await clickMenu(app, 'edit.undo');
    await objects(page, 6);

    // Verschieben: ein loses Symbol neben der Leitung auf sie ziehen
    await place(page, Fuse, 260, 200);
    await objects(page, 7);
    let before = await wireSpans(await state());
    await page.getByTestId('tool-select').click();
    const from = await pagePoint(page, 260, 206);
    const to = await pagePoint(page, 212, 206);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    const moving = await preview(page);
    expect(moving?.insertions).toHaveLength(1);
    await page.screenshot({ path: 'test-results/m13-wiring-move-preview.png' });
    await page.mouse.up();
    await objects(page, 8);
    if (moving === null) throw new Error('kein Plan');
    const after = await wireSpans(await state());
    const cut = before.filter((s) => !after.includes(s));
    expect(cut).toHaveLength(1);
    expect(after).toEqual(expected(before, cut, moving));
    // ein Schritt: Verschieben und Einsetzen zusammen zurück
    await clickMenu(app, 'edit.undo');
    await objects(page, 7);
    expect(await wireSpans(await state())).toEqual(before);

    // mit `Strg` beim Loslassen bleibt die Leitung ganz
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.keyboard.down('Control');
    expect(await preview(page)).toBeNull();
    await page.mouse.up();
    await page.keyboard.up('Control');
    expect(await wireSpans(await state())).toEqual(before);
    await clickMenu(app, 'edit.undo');

    // Einfügen aus der Zwischenablage
    const loose = await pagePoint(page, 260, 206);
    await page.mouse.click(loose.x, loose.y);
    await clickMenu(app, 'edit.copy');
    before = await wireSpans(await state());
    await clickMenu(app, 'edit.paste');
    // Bezugspunkt der Zwischenablage ist die linke obere Ecke: die Lage suchen, bei der die Anschlüsse treffen.
    let pasteX = 0;
    for (let x = 200; x <= 236 && pasteX === 0; x += 4) {
      await move(page, x, 232);
      if ((await preview(page))?.insertions.length === 1) pasteX = x;
    }
    expect(pasteX).toBeGreaterThan(0);
    await page.screenshot({ path: 'test-results/m13-wiring-paste-preview.png' });
    const pasting = await preview(page);
    await clickAt(page, pasteX, 232);
    await page.getByTestId('dialog-ok').click();
    await objects(page, 9);
    if (pasting === null) throw new Error('kein Plan');
    const pasted = await wireSpans(await state());
    expect(pasted).toEqual(
      expected(
        before,
        before.filter((s) => !pasted.includes(s)),
        pasting,
      ),
    );
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
  });
});

test('Löschen und Leitung schließen: Menü, Kontextmenü, Ablehnung', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await connector(session, '24V', 100, 40);
    await wire(session, [100, 40], [100, 200]);
    const whole = await wireSpans(await state());
    await place(page, Fuse, 100, 80);
    await objects(page, 4);
    const enabled = async (): Promise<boolean | undefined> =>
      (await menuItem(app, 'edit.deleteAndClose'))?.enabled;

    await page.getByTestId('tool-select').click();
    await clickAt(page, 260, 150);
    await expect.poll(enabled).toBe(false);
    await clickAt(page, 100, 86);
    await expect.poll(enabled).toBe(true);
    await clickMenu(app, 'edit.deleteAndClose');
    await objects(page, 2);
    expect(await wireSpans(await state())).toEqual(whole);
    await clickMenu(app, 'edit.undo');
    await objects(page, 4);

    // Kontextmenü
    const point = await pagePoint(page, 100, 86);
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const entry = page.getByRole('menuitem', { name: 'Löschen und Leitung schließen' });
    await expect(entry).toBeEnabled();
    await entry.click();
    await objects(page, 2);
    expect(await wireSpans(await state())).toEqual(whole);

    // ohne Leitungen an beiden Seiten ist der Eintrag ausgegraut
    await place(page, Fuse, 260, 80);
    await clickAt(page, 260, 86);
    await page.mouse.click((await pagePoint(page, 260, 86)).x, (await pagePoint(page, 260, 86)).y, {
      button: 'right',
    });
    await expect(entry).toBeDisabled();
  });
});

test('Freigegebene Revision: Sperre, Nachholen mit Leitungen', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await connector(session, '24V', 100, 40);
    await wire(session, [100, 40], [100, 200]);
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-titleblock').click();
    await expect(window.getByTestId('revision-titleblock-hint')).toContainText('jetzt');
    await window.getByTestId('revision-new').click();
    const starting = page.getByTestId('revision-start');
    await starting.getByTestId('revision-author').fill('Prüfer');
    await starting.getByTestId('revision-description').fill('Erstausgabe');
    await starting.getByTestId('revision-description').press('Enter');
    await page.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').press('Enter');
    await expect(release).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');

    await startPlacing(page, Fuse);
    await clickAt(page, 100, 80);
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toContainText('freigegeben');
    await objects(page, 2);
    await prompt.getByTestId('revision-description').fill('Sicherung ergänzt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(prompt).toBeHidden();
    await objects(page, 4);
    expect(await wireSpans(await state())).toHaveLength(2);
  });
});

test('Strg beim Ziehen aus der Bibliothek gilt auch nach der SPS-Rückfrage', async () => {
  test.setTimeout(180_000);
  await start(
    async (session) => {
      const { page } = session;
      await connector(session, '24V', 100, 40);
      await connector(session, '24V', 212, 40);
      await objects(page, 2);
      await page.getByTestId('tab-library').click();
      const canvas = page.getByTestId('overlay-canvas');
      const box = await canvas.boundingBox();
      if (box === null) throw new Error('canvas');
      const drop = async (x: number): Promise<void> => {
        const at = await pagePoint(page, x, 80);
        await page
          .locator('[data-testid=library-symbol][data-symbol-key="plc.di"]')
          .dragTo(canvas, { targetPosition: { x: at.x - box.x, y: at.y - box.y } });
      };
      const answer = async (): Promise<void> => {
        await page.getByTestId('plc-symbol-without').click();
        await expect(page.getByTestId('plc-symbol-dialog')).toHaveCount(0);
      };
      // Mit Strg: nur das Symbol.
      await page.keyboard.down('Control');
      await drop(100);
      await page.keyboard.up('Control');
      await answer();
      await objects(page, 3);
      // Ohne Strg: Symbol und Leitung.
      await drop(212);
      await answer();
      await objects(page, 5);
    },
    { autoConnect: true },
  );
});
