import { createDevice, createDocumentEditor, createDocumentState, createPage } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { DrawCommand } from '@ecad/core/contracts';
import { buildSymbolPreview } from '@ecad/render';
import { builtinLibrary } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { devicePreviewTexts } from './previewTexts';

const contact = builtinLibrary.symbols.find((s) => s.key === 'contact.no');
const texts = (commands: readonly DrawCommand[]): string[] =>
  commands.flatMap((c) => (c.op === 'text' ? [c.text] : []));

function withDevice(productCode: string) {
  const state = createDocumentState(buildEmptySnapshot());
  if (!state.ok) throw new Error('state');
  const editor = createDocumentEditor(state.value, {
    generateId: createSequentialIdGenerator('p'),
    now: () => 0,
  });
  editor.execute(createPage({ title: 'S' }));
  const made = editor.execute(
    createDevice({
      functionNodeId: null,
      locationNodeId: null,
      productCode,
      description: 'Pumpe',
      properties: {},
    }),
  );
  const id = made.ok ? made.value.changes[0]?.id : undefined;
  if (id === undefined || contact === undefined) throw new Error('Gerät');
  return { state: editor.getState(), id, contact };
}

describe('Kennzeichen am Zeiger (M14 T8b)', () => {
  it('zeigt das Kennzeichen des Geräts statt -K?', () => {
    const { state, id, contact: def } = withDevice('K1');
    const values = devicePreviewTexts(state, id, null, def);
    const shown = texts(buildSymbolPreview(def, { textValues: values }).commands);
    expect(shown).toContain('-K1');
    expect(shown).toContain('Pumpe');
    expect(shown).not.toContain('-K?');
  });

  it('behält den Platzhalter ohne Kennzeichen und ohne Gerät', () => {
    const { state, id, contact: def } = withDevice('');
    const shown = texts(
      buildSymbolPreview(def, { textValues: devicePreviewTexts(state, id, null, def) }).commands,
    );
    expect(shown).toContain('-K?');
    expect(devicePreviewTexts(state, 'fehlt', null, def)).toBeUndefined();
    expect(devicePreviewTexts(null, id, null, def)).toBeUndefined();
  });
});
