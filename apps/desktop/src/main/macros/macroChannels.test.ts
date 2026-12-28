import { ExtensionIpcInvokeChannels as C } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { macro } from '../../../test/macroFixtures';
import { extensionRequestValidators as v } from '../ipc/extensionValidators';
import { createMainI18n } from '../i18n/mainI18n';
import { createMacroDialogs } from './macroDialogs';

const electron = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
  showMessageBox: vi.fn(),
}));
vi.mock('electron', () => ({ dialog: electron }));

const id = '11111111-2222-3333-4444-555555555555';
const accepts = (channel: keyof typeof v, payload: unknown) => v[channel](payload).ok;

describe('Kanäle macro:*', () => {
  it('list und import: ohne Nutzlast', () => {
    for (const channel of [C.listMacros, C.importMacros]) {
      expect(accepts(channel, undefined)).toBe(true);
      expect(accepts(channel, {})).toBe(true);
      expect(accepts(channel, { path: 'C:\\x' })).toBe(false);
      expect(accepts(channel, 'x')).toBe(false);
    }
  });

  it('get, delete, export: nur eine UUID, keine Pfadteile', () => {
    for (const channel of [C.getMacro, C.deleteMacro, C.exportMacro]) {
      expect(accepts(channel, { id })).toBe(true);
      for (const bad of [`../${id}`, `${id}/..`, '..', 'a\\b', '', 5]) {
        expect(accepts(channel, { id: bad })).toBe(false);
      }
      expect(accepts(channel, { id, path: 'x' })).toBe(false);
      expect(accepts(channel, undefined)).toBe(false);
    }
  });

  it('save: strenge Hülle', () => {
    expect(accepts(C.saveMacro, { macro: macro() })).toBe(true);
    expect(accepts(C.saveMacro, { macro: macro(), path: 'x' })).toBe(false);
    expect(accepts(C.saveMacro, { macro: { ...macro(), extra: 1 } })).toBe(false);
    expect(accepts(C.saveMacro, { macro: macro({ id: '..\\x' }) })).toBe(false);
    expect(accepts(C.saveMacro, { macro: { ...macro(), content: null } })).toBe(false);
    expect(accepts(C.saveMacro, { macro: macro({ name: 'x'.repeat(101) }) })).toBe(false);
    expect(accepts(C.saveMacro, {})).toBe(false);
  });
});

describe('Makrodialoge', () => {
  it('Mehrfachauswahl; Vorgabe und Esc überspringen; „für alle“ nur bei weiteren Dateien', async () => {
    const dialogs = createMacroDialogs(() => null, createMainI18n('de'));
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['a', 'b'] });
    expect(await dialogs.pickMacroImportPaths()).toEqual(['a', 'b']);
    expect(electron.showOpenDialog.mock.calls[0]?.[0]).toMatchObject({
      title: 'Makros importieren',
      properties: ['openFile', 'multiSelections'],
    });

    electron.showMessageBox.mockResolvedValueOnce({ response: 2, checkboxChecked: true });
    expect(
      await dialogs.confirmMacroConflict({
        name: 'N',
        existingName: 'A',
        fileName: 'f',
        offerAll: true,
      }),
    ).toEqual({ choice: 'copy', applyToAll: true });
    expect(electron.showMessageBox.mock.calls[0]?.[0]).toMatchObject({
      message: 'Die Datei enthält „N“. Das ist eine Fassung Ihres Makros „A“.',
      buttons: ['Überspringen', 'Ersetzen', 'Als Kopie'],
      defaultId: 0,
      cancelId: 0,
    });
    electron.showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: true });
    expect(
      await dialogs.confirmMacroConflict({
        name: 'N',
        existingName: 'A',
        fileName: 'f',
        offerAll: false,
      }),
    ).toEqual({ choice: 'skip', applyToAll: false });
    expect(electron.showMessageBox.mock.calls[1]?.[0]).not.toHaveProperty('checkboxLabel');

    electron.showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: '' });
    expect(await dialogs.pickMacroExportPath('x.ecadmacro.json')).toBeNull();
  });
});
