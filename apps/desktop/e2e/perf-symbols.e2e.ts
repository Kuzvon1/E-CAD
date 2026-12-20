import { expect, test } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { runPerfScenario } from './perfGesture';

/**
 * M2-Leistung: 2000 Symbolinstanzen, 300 Frames Pan + Zoom. Harte Grenze auf die Zeichenzeit (M3 T9),
 * Bildabstände nur Annotation; volle Darstellung ohne LOD nur Messung.
 */
test('fps: 2000 Symbolinstanzen, Zeichenzeit mit LOD (harte Grenze), volle Darstellung (nur Messung)', async () => {
  const file = process.env['ECAD_PERF_SYMBOLS_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_SYMBOLS_FILE fehlt (globalSetup)');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    await runPerfScenario(page, 'FPS-SYMBOLE');
  } finally {
    await closeApp(app);
  }
});
