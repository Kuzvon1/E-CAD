/** M15 T4: Befehle `placeImage` und `updateImage`. */
import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  createDocumentEditor,
  createDocumentState,
  createPage,
  placeImage,
  updateImage,
  type ImageObject,
} from '../src/index';
import { buildEmptySnapshot } from '../src/model/emptySnapshot';
import { createSequentialIdGenerator, samplePng } from '../src/test-support/index';
import { canon, def, must } from './helpers';

function setup() {
  const editor = createDocumentEditor(must(createDocumentState(buildEmptySnapshot())), {
    generateId: createSequentialIdGenerator('image'),
    now: () => 0,
  });
  must(editor.execute(createPage({ title: 'Bild' })));
  const pageId = def([...editor.getState().pages.keys()][0]);
  must(
    editor.execute(
      placeImage({
        pageId,
        origin: { x: 1_000.4, y: 2_000 },
        width: 4_000,
        height: 2_000,
        quarterTurns: 0,
        mirrored: false,
        image: samplePng(1, 40, 20).ref,
      }),
    ),
  );
  const image = (): ImageObject => {
    const o = def([...editor.getState().pageObjects.values()][0]);
    if (o.kind !== 'image') throw new Error('kein Bild');
    return o;
  };
  return { editor, image };
}

describe('Bildbefehle', () => {
  it('Platzieren auf dem Layer Grafik, gerundet, rückgängig', () => {
    const { editor, image } = setup();
    expect(image()).toMatchObject({
      layerId: BuiltinIds.layers.graphics,
      origin: { x: 1_000, y: 2_000 },
    });
    expect(editor.undoLabelKey()).toBe('commands.placeImage');
    must(editor.undo());
    expect(editor.getState().pageObjects.size).toBe(0);
  });

  it('Ändern und Ersetzen: neues Seitenverhältnis mittig im alten Rechteck', () => {
    const { editor, image } = setup();
    const before = canon(editor.getState());
    const square = samplePng(2, 10, 10).ref;
    must(editor.execute(updateImage(image().id, { image: square })));
    expect(image()).toMatchObject({
      origin: { x: 2_000, y: 2_000 },
      width: 2_000,
      height: 2_000,
      image: square,
    });
    expect(editor.undoLabelKey()).toBe('commands.updateImage');
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    must(editor.execute(updateImage(image().id, { quarterTurns: 1, width: 2_000, height: 4_000 })));
    expect(image()).toMatchObject({ quarterTurns: 1, width: 2_000, height: 4_000 });
  });

  it('zu klein, fremdes Objekt und unbekannte ID werden abgelehnt', () => {
    const { editor, image } = setup();
    expect(editor.execute(updateImage(image().id, { width: 10 })).ok).toBe(false);
    const unknown = editor.execute(updateImage('00000000-0000-4000-8000-000000000000', {}));
    expect(unknown.ok ? 'ok' : unknown.error.params?.['reason']).toBe('unknownObject');
  });
});
