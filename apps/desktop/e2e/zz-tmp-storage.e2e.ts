import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { closeApp, launchApp, stubMessageBox, stubOpenPath } from './helpers';

const code = `
ecad.commands.register('idb', async () => {
  const est = await navigator.storage.estimate(); ecad.log('quota=' + est.quota);
  const db = await new Promise((ok) => { const q = indexedDB.open('x'); q.onupgradeneeded = () => q.result.createObjectStore('s'); q.onsuccess = () => ok(q.result); });
  for (let i = 0; i < 32; i++) {
    const b = new Uint8Array(32 << 20); for (let j = 0; j < b.length; j += 4096) b[j] = Math.random() * 255;
    try { await new Promise((ok, no) => { const t = db.transaction('s', 'readwrite'); t.objectStore('s').put(new Blob([b]), i); t.oncomplete = ok; t.onabort = () => no(t.error); }); }
    catch (e) { ecad.log('idb stop ' + i + ' ' + e.name); break; }
    ecad.log('idb ' + i);
  }
});
ecad.commands.register('opfs', async () => {
  const root = await navigator.storage.getDirectory();
  for (let i = 0; i < 32; i++) {
    const f = await root.getFileHandle('f' + i, { create: true });
    try { const h = await f.createSyncAccessHandle(); const b = new Uint8Array(32 << 20); b.fill(i + 1); h.write(b); h.flush(); h.close(); }
    catch (e) { ecad.log('opfs stop ' + i + ' ' + e.name); break; }
    ecad.log('opfs ' + i);
  }
});
`;

for (const command of ['idb', 'opfs']) {
  test(command, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-st-'));
    writeFileSync(join(dir, 'main.js'), code);
    writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ formatVersion: 1, id: 'st', version: '1.0.0', apiVersion: '1.0.0', name: 'st', description: '', author: '', permissions: [], commands: [{ id: 'idb', title: 'a' }, { id: 'opfs', title: 'b' }] }));
    const { app, page } = await launchApp();
    await stubOpenPath(app, join(dir, 'plugin.json'));
    await stubMessageBox(app, 1);
    const mem = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => `${m.type}:${String(Math.round(m.memory.workingSetSize / 1024))}`).join(' '));
    console.log(await mem());
    await page.evaluate(async (c) => {
      const w = window as unknown as { log: string[] };
      w.log = [];
      const api = window.ecad.extensions;
      api.onPluginMessage((e) => w.log.push(JSON.stringify(e.message)));
      api.onPluginEnded((e) => w.log.push(e.reason));
      await api.installPlugin(undefined);
      const s = await api.startPlugin({ source: 'plugin', id: 'st' });
      if (s.ok) await api.sendToPlugin({ instanceId: s.value.instanceId, message: { type: 'run', runId: 1, commandId: c } });
    }, command);
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(1500);
      console.log(await mem());
    }
    console.log(await page.evaluate(() => (window as unknown as { log: string[] }).log.join('\n')));
    await closeApp(app);
  });
}
