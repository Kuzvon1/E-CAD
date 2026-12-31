/** M15 T13: eine Vorlage allen Seiten zuweisen, mit Rückfrage und einem Undo-Schritt. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  stateOfFile,
  stubSavePath,
  waitForRender,
} from './helpers';

test('Allen Seiten zuweisen: Rückfrage, Standardvorlage, ein Undo', async () => {
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    const file = join(mkdtempSync(join(tmpdir(), 'ecad-e2e-zuweisen-')), 'zuweisen.ecad');
    await stubSavePath(app, file);
    const state = page.getByTestId('status-state');
    const save = async () => {
      await clickMenu(app, 'file.save');
      await expect(state).toHaveText('gespeichert', { ignoreCase: true });
      return stateOfFile(file);
    };
    const before = await save();

    await page.getByTestId('open-templates').click();
    await page.getByTestId('template-row').first().click();
    await page.getByTestId('template-copy').click();
    await page.getByRole('button', { name: 'Allen Seiten zuweisen …: Standard (Kopie)' }).click();
    const confirm = page.getByTestId('template-assign-confirm');
    await expect(confirm).toContainText(`Wirkt auf: ${String(before.pages.size)} Seite`);
    await confirm.getByTestId('dialog-ok').click();
    await expect(confirm).toHaveCount(0);
    await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();

    const after = await save();
    const copy = after.settings.defaultTemplateId;
    expect(copy).not.toBe(before.settings.defaultTemplateId);
    expect([...after.pages.values()].map((p) => p.templateId)).toEqual(
      [...before.pages.values()].map(() => copy),
    );

    await expect
      .poll(async () => (await menuItem(app, 'edit.undo'))?.label)
      .toBe('Rückgängig: Schriftfeldvorlage allen Seiten zuweisen');
    await clickMenu(app, 'edit.undo');
    await expect(state).not.toHaveText('gespeichert', { ignoreCase: true });
    const undone = await save();
    expect(undone.settings.defaultTemplateId).toBe(before.settings.defaultTemplateId);
    expect([...undone.pages.values()].map((p) => p.templateId)).toEqual(
      [...before.pages.values()].map((p) => p.templateId),
    );
  } finally {
    await closeApp(app);
  }
});
