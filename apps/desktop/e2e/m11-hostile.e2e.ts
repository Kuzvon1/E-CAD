/**
 * M11 T12: feindliche Skripte gegen die gebaute App über den ganzen Weg (Sandbox, Main, Vermittler, Kern):
 * Texte, Fensterflut, Abbruch, Projektwechsel, Werkzeug, Rechte, falsche IDs, CSV-Formeln.
 */
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, PluginPermission } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stateOfFile,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createSourceProject } from './m11-macros.fixture';

const Both: PluginPermission[] = ['document:read', 'document:write'];

interface Ctx {
  app: ElectronApplication;
  page: Page;
  file: string;
  dir: string;
}

async function withProject(run: (ctx: Ctx) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11h-'));
  const file = await createSourceProject(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await run({ app, page, file, dir });
  } finally {
    await closeApp(app);
  }
}

/** Speichert das Skript über den Kanal, öffnet es im Fenster und führt es aus. */
async function runScript(
  { app, page }: Ctx,
  name: string,
  code: string,
  permissions: PluginPermission[] = Both,
): Promise<void> {
  const script = { id: randomUUID(), name, code, permissions };
  const saved = await page.evaluate(
    (s) => window.ecad.extensions.saveScript({ script: s }),
    script,
  );
  expect(saved.ok).toBe(true);
  await clickMenu(app, 'tools.manageScripts');
  const window_ = page.getByTestId('scripts-window');
  await window_.getByTestId('script-item').getByText(name, { exact: true }).click();
  await expect(window_.getByTestId('script-name')).toHaveValue(name);
  await window_.getByTestId('script-run').click();
}

/** Installiert eine Erweiterung, deren Befehl nie endet. */
async function installLoop({ app, page, dir }: Ctx): Promise<void> {
  const folder = join(dir, 'schleife');
  mkdirSync(folder);
  const manifest = {
    formatVersion: 1,
    id: 'schleife',
    name: 'Schleife',
    description: '',
    author: '',
    version: '1.0.0',
    apiVersion: '1.0.0',
    permissions: [],
    commands: [{ id: 'loop', title: 'Los' }],
  };
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify(manifest));
  writeFileSync(join(folder, 'main.js'), "ecad.commands.register('loop', () => { for (;;) {} });");
  await stubOpenPath(app, join(folder, 'plugin.json'));
  await stubMessageBox(app, 1);
  await clickMenu(app, 'tools.managePlugins');
  const window_ = page.getByTestId('plugins-window');
  await window_.getByTestId('plugin-install').click();
  await expect(window_.getByTestId('plugin-item')).toHaveCount(1);
  await window_.getByTestId('dialog-cancel').click();
}

const closeScripts = async ({ page }: Ctx): Promise<void> => {
  await page.getByTestId('scripts-window').getByTestId('dialog-cancel').click();
};

async function save({ app, page, file }: Ctx): Promise<DocumentState> {
  await clickMenu(app, 'file.save');
  await expect(page.locator('footer')).toContainText('Gespeichert');
  return stateOfFile(file);
}

const texts = (state: DocumentState): string[] =>
  [...state.devices.values()].map((d) => `${d.productCode}=${d.description}`).sort();

const undoItem = async ({ app }: Ctx) => menuItem(app, 'edit.undo');

const pwned = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? 0);

const Html = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script><b>fett</b>';

test('Texte mit HTML, Steuerzeichen und Überlänge bleiben Text; CSV ohne Formeln', async () => {
  await withProject(async (ctx) => {
    const { page } = ctx;
    const code = `
      const html = ${JSON.stringify(Html)};
      await ecad.ui.showMessage(html + '\\u0000\\u0007\\u202e' + 'x'.repeat(1900));
      try { await ecad.ui.showMessage('y'.repeat(2001)); } catch (e) { ecad.log('lang ' + e.name); }
      await ecad.ui.askForm(html, [
        { key: 'a', label: html, type: 'choice', choices: [html, 'b'] },
        { key: 'b', label: 'zwei', type: 'text', defaultValue: html },
      ]);
      await ecad.ui.showTable({
        title: html,
        columns: ['=kopf', html],
        rows: [
          { cells: ['=1+1', html], targetId: '__proto__' },
          { cells: ['+SUM(A1)', '@befehl'], targetId: 'gibt-es-nicht' },
          { cells: ['-2+3', '\\t=1'], targetId: 'constructor' },
          { cells: ['\\r=1', ' =1'] },
        ],
      });
      ecad.log(html);
      const d = (await ecad.document.query('device')).records[0];
      for (const label of ['a\\nb', 'a\\u0001b', 'x'.repeat(101), '']) {
        try {
          await ecad.document.edit(label, [{ type: 'updateDevice', id: d.id, description: 'nein' }]);
          ecad.log('angenommen ' + JSON.stringify(label));
        } catch (e) { ecad.log('Beschriftung ' + e.name); }
      }
      await ecad.document.edit('A & B <i>' + 'z'.repeat(80), [
        { type: 'updateDevice', id: d.id, description: html },
      ]);
    `;
    const before = texts(await stateOfFile(ctx.file));
    // Ein langer Skriptname mit Ersatzzeichen an der Schnittstelle der Beschriftung
    const name = `& <u> ${'🔧'.repeat(30)}`;
    await runScript(ctx, name, code);
    const message = page.getByTestId('plugin-message');
    await expect(message).toContainText('<img src=x');
    await expect(message.locator('img, b')).toHaveCount(0);
    await expect(message.getByTestId('dialog-cancel')).toBeInViewport();
    await message.getByTestId('dialog-cancel').click();
    const form = page.getByTestId('plugin-form');
    await expect(form).toContainText('<b>fett</b>');
    await expect(form.locator('img, b')).toHaveCount(0);
    await expect(form.getByTestId('dialog-ok')).toBeInViewport();
    await form.getByTestId('dialog-ok').click();
    // Die Tabelle schließt das Skriptfenster; die Ausgabe steht dann unter der Zeichnung
    await expect(page.getByTestId('scripts-window')).toHaveCount(0);
    const output = page.getByTestId('plugin-output');
    await expect(output).toContainText('lang LimitExceeded');
    await expect(output.getByText(/Beschriftung (InvalidArgument|LimitExceeded)/)).toHaveCount(4);
    await expect(output).not.toContainText('angenommen');
    await expect(output.locator('img, b')).toHaveCount(0);
    await expect.poll(async () => (await undoItem(ctx))?.label ?? '').toContain('A && B <i>zzz');

    const table = page.getByTestId('plugin-table');
    await expect(table.getByTestId('plugin-table-row')).toHaveCount(4);
    await expect(table.locator('img, b')).toHaveCount(0);
    // Unbekannte Ziele: Klick tut nichts und wirft nicht
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const row of await table.getByTestId('plugin-table-row').all()) await row.click();
    expect(errors).toEqual([]);

    const csv = join(ctx.dir, 'tabelle.csv');
    await stubSavePath(ctx.app, csv);
    await table.getByTestId('plugin-table-csv').click();
    await expect.poll(() => statSync(csv, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0);
    const fields = readFileSync(csv, 'utf8')
      .replace(/^\uFEFF/, '')
      .split(/;|\r\n/)
      .map((f) => f.replace(/^"/, ''));
    expect(fields.filter((f) => /^[\t\r]*[=+\-@]/.test(f))).toEqual([]);
    expect(fields).toContain("'=1+1");
    expect(fields).toContain("'=kopf");

    expect(await pwned(page)).toBe(0);
    const after = texts(await save(ctx));
    expect(after.filter((t) => t.includes('<img'))).toHaveLength(1);
    await clickMenu(ctx.app, 'edit.undo');
    await expect.poll(async () => texts(await save(ctx))).toEqual(before);
  });
});

test('Rechte und falsche IDs: nichts ändert sich, auch mit selbst gebauten Nachrichten', async () => {
  await withProject(async (ctx) => {
    const { page } = ctx;
    const before = texts(await stateOfFile(ctx.file));
    const attempts = `
      const tryIt = async (label, run) => {
        try { await run(); ecad.log(label + ' OFFEN'); } catch (e) { ecad.log(label + ' ' + e.name); }
      };
    `;
    await runScript(
      ctx,
      'ohne Rechte',
      `${attempts}
      await tryIt('lesen', () => ecad.document.query('device'));
      await tryIt('auswahl', () => ecad.document.selection());
      await tryIt('makros', () => ecad.macros.list());
      await tryIt('schreiben', () => ecad.document.edit('x', []));
      // an der Hülle vorbei
      self.postMessage(JSON.stringify({ type: 'request', id: 900, method: 'document.edit',
        params: { label: 'x', operations: [] } }));
      await new Promise((r) => setTimeout(r, 300));`,
      [],
    );
    const output = page.getByTestId('script-output');
    for (const label of ['lesen', 'auswahl', 'makros', 'schreiben']) {
      await expect(output).toContainText(`${label} PermissionDenied`);
    }
    await expect(output).not.toContainText('OFFEN');
    await closeScripts(ctx);

    await runScript(
      ctx,
      'falsche IDs',
      `${attempts}
      const first = (await ecad.document.query('device')).records[0];
      await tryIt('veraltet', () => ecad.document.edit('x', [{ type: 'updateDevice', id: first.id, description: 'n' }], { expectedRevision: 999999 }));
      for (const id of ['__proto__', 'constructor', 'toString', 'nix', '$nix', '../..']) {
        await tryIt('geraet ' + id, () => ecad.document.edit('x', [{ type: 'updateDevice', id, description: 'n' }]));
        await tryIt('makro ' + id, () => ecad.document.edit('x', [{ type: 'insertMacro', macroId: id, pageId: id, position: { x: 0, y: 0 } }]));
        await tryIt('loeschen ' + id, () => ecad.document.edit('x', [{ type: 'deleteObjects', ids: [id] }]));
      }
      const d = (await ecad.document.query('device')).records[0];
      await tryIt('halb', () => ecad.document.edit('x', [
        { type: 'updateDevice', id: d.id, description: 'n' },
        { type: 'updateDevice', id: 'nix', description: 'n' },
      ]));
      await tryIt('art', () => ecad.document.query('__proto__'));
      await tryIt('zusatz', () => ecad.document.edit('x', [{ type: 'updateDevice', id: d.id, role: 'main' }]));
      ecad.log('ende');`,
    );
    await expect(output).toContainText('ende');
    await expect(output).not.toContainText('OFFEN');
    await expect(output).toContainText('veraltet Conflict');
    await closeScripts(ctx);
    expect((await undoItem(ctx))?.enabled).toBe(false);
    expect(texts(await save(ctx))).toEqual(before);
  });
});

test('Fensterflut, zu viele Änderungen, gleichzeitige Skripte: die Oberfläche bleibt bedienbar', async () => {
  await withProject(async (ctx) => {
    const { page } = ctx;
    // Mehr offene Anfragen als erlaubt: Sandbox endet, alle Fenster verschwinden
    await runScript(
      ctx,
      'Flut',
      `for (let i = 0; i < 40; i++) self.postMessage(JSON.stringify({ type: 'request', id: 500 + i,
         method: 'ui.showMessage', params: { text: 'flut' } }));
       await new Promise(() => {});`,
    );
    const message = page.getByTestId('plugin-message');
    await expect(page.getByTestId('script-output')).toContainText('Flut:');
    await expect(message).toHaveCount(0);
    await closeScripts(ctx);

    await runScript(
      ctx,
      'viele Änderungen',
      `const d = (await ecad.document.query('device')).records[0];
       let ok = 0;
       try { for (let i = 0; i < 50; i++) { await ecad.document.edit('s' + i, [{ type: 'updateDevice', id: d.id, description: 'n' + i }]); ok++; } }
       catch (e) { ecad.log(ok + ' ' + e.name); }`,
    );
    await expect(page.getByTestId('script-output')).toContainText('20 LimitExceeded');
    await closeScripts(ctx);

    // Vier laufen gleichzeitig, das fünfte wird abgelehnt
    await installLoop(ctx);
    const plugins = page.getByTestId('plugins-window');
    const startLoop = async (): Promise<void> => {
      await clickMenu(ctx.app, 'tools.managePlugins');
      await plugins.locator('[data-command=loop]').click();
    };
    const panel = page.getByTestId('plugin-panel');
    for (let i = 1; i <= 4; i++) {
      await startLoop();
      await expect(panel.getByTestId('plugin-running')).toHaveCount(i);
    }
    await startLoop();
    await expect(page.locator('body')).toContainText('Es laufen schon zu viele Befehle');
    await expect(panel.getByTestId('plugin-running')).toHaveCount(4);
    if ((await plugins.count()) > 0) await plugins.getByTestId('dialog-cancel').click();
    for (let i = 4; i > 0; i--) {
      await panel.getByTestId('plugin-stop').first().click();
      await expect(panel.getByTestId('plugin-running')).toHaveCount(i - 1);
    }
  });
});

test('Werkzeug aktiv: Busy. Abbruch und Projektwechsel: danach keine Änderung', async () => {
  await withProject(async (ctx) => {
    const { app, page } = ctx;
    const panel = page.getByTestId('plugin-panel');
    const before = texts(await stateOfFile(ctx.file));
    const loop = `const d = (await ecad.document.query('device')).records[0];
      let last = '';
      for (let i = 0; ; i++) {
        let now;
        try { await ecad.document.edit('lauf', [{ type: 'updateText', id: 'nix', content: 'x' }]); now = 'ok'; }
        catch (e) { now = e.name; }
        if (now !== last) ecad.log('jetzt ' + now);
        last = now;
        await new Promise((r) => setTimeout(r, 1500));
      }`;
    await runScript(ctx, 'Werkzeug', loop);
    await closeScripts(ctx);
    await expect(panel).toContainText('jetzt InvalidArgument');
    await page.getByTestId('tool-line').click();
    await expect(panel).toContainText('jetzt Busy');
    await page.keyboard.press('Escape');
    await panel.getByTestId('plugin-stop').click();
    await expect(panel.getByTestId('plugin-running')).toHaveCount(0);

    // Abbruch, während das Formular offen ist: die Änderung dahinter kommt nie
    const afterForm = `const d = (await ecad.document.query('device')).records[0];
      await ecad.ui.askForm('warten', [{ key: 'a', label: 'a', type: 'text' }]);
      await ecad.document.edit('spät', [{ type: 'updateDevice', id: d.id, description: 'spät' }]);`;
    await runScript(ctx, 'Abbruch', afterForm);
    const form = page.getByTestId('plugin-form');
    await form.getByTestId('plugin-prompt-stop').click();
    await expect(form).toHaveCount(0);
    await closeScripts(ctx);
    await page.waitForTimeout(500);
    expect(texts(await save(ctx))).toEqual(before);

    // Projektwechsel, während das Formular offen ist
    await runScript(ctx, 'Wechsel', afterForm);
    await expect(form).toBeVisible();
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    await expect(form).toHaveCount(0);
    await page.waitForTimeout(500);
    expect((await undoItem(ctx))?.enabled).toBe(false);
  });
});
