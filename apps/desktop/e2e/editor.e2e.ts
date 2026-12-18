import { expect, test } from '@playwright/test';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  setContentSize,
  waitForRender,
} from './helpers';

test('Smoke: Linie zeichnen erhöht die Objektzahl', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await page.getByTestId('tool-line').click();
    await clickPage(page, 40, 40);
    await clickPage(page, 120, 40);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
  } finally {
    await closeApp(app);
  }
});
