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
 * M1-Leistung: 10 000 Objekte, 300 Frames Pan + Zoom. Harte Grenze auf die Zeichenzeit (M3 T9),
 * Bildabstände nur Annotation; volle Darstellung ohne LOD nur Messung.
 */
test('fps: 10 000 Objekte, Zeichenzeit mit LOD (harte Grenze), volle Darstellung (nur Messung)', async () => {
  const file = process.env['ECAD_PERF_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_FILE fehlt (globalSetup)');
  // Laden und Szenario (bis zu vier Durchläufe) dauern ohne Fremdlast schon 45–50 s; das Zeitlimit des
  // Tests ist kein Messwert (wie m3-check G7, M5 Review N12). Die harte Grenze prüft `runPerfScenario`.
  test.setTimeout(120_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 10000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    await runPerfScenario(page, 'FPS');
  } finally {
    await closeApp(app);
  }
});
