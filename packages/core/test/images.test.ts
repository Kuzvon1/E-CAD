/** M15 T1: Bildobjekte im Modell (ADR 0094). */
import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  applyChangeSet,
  approximateTextMetrics,
  collectImageRefs,
  compareStates,
  copyToClipboard,
  createDocumentState,
  createObjects,
  getObjectBounds,
  invertChangeSet,
  newImageRefs,
  sha256Hex,
  snapCandidates,
  transformPageObject,
  validatePageObject,
  type DocumentState,
  type ImageObject,
  type PageObject,
} from '../src/index';
import { decodeBase64, encodeBase64 } from '../src/images/files';
import { buildEmptySnapshot } from '../src/model/emptySnapshot';
import { samplePng } from '../src/test-support/images';
import { canon, must } from './helpers';

const { ref } = samplePng(1, 40, 30);
const pageId = '11111111-1111-4111-8111-111111111111';
const image: ImageObject = {
  id: '22222222-2222-4222-8222-222222222222',
  pageId,
  layerId: BuiltinIds.layers.graphics,
  z: 1,
  kind: 'image',
  origin: { x: 1_000, y: 2_000 },
  width: 4_000,
  height: 3_000,
  quarterTurns: 0,
  mirrored: false,
  image: ref,
};

function emptyState(): DocumentState {
  const snapshot = buildEmptySnapshot({ sessionId: 't' });
  return must(
    createDocumentState({
      ...snapshot,
      pages: [
        {
          id: pageId,
          kind: 'schematic',
          functionNodeId: null,
          locationNodeId: null,
          number: 1,
          title: '',
          format: 'A4',
          orientation: 'landscape',
          templateId: null,
          gridSize: null,
          fieldValues: {},
        },
      ],
    }),
  );
}

describe('Bildobjekt', () => {
  it.each([
    ['gültig', {}, true],
    ['Kante zu klein', { width: 99 }, false],
    ['Vierteldrehung 4', { quarterTurns: 4 }, false],
    ['Prüfsumme falsch geformt', { image: { ...ref, hash: 'ab' } }, false],
    ['fremdes Format', { image: { ...ref, format: 'gif' } }, false],
    ['zu viele Bildpunkte', { image: { ...ref, pixelWidth: 10_000, pixelHeight: 10_000 } }, false],
    ['unbekanntes Feld', { opacity: 1 }, false],
  ])('%s', (_name, patch, valid) => {
    expect(validatePageObject({ ...image, ...patch }).ok).toBe(valid);
  });

  it('Hüllkörper ist das Rechteck, Fangpunkte wie beim Rechteck', () => {
    expect(getObjectBounds(image, approximateTextMetrics)).toEqual({
      minX: 1_000,
      minY: 2_000,
      maxX: 5_000,
      maxY: 5_000,
    });
    const points = snapCandidates(image);
    expect(points.filter((p) => p.kind === 'endpoint')).toHaveLength(4);
    expect(points.find((p) => p.kind === 'center')?.point).toEqual({ x: 3_000, y: 3_500 });
  });

  /** Lage der linken oberen Ecke der Bildpunkte auf dem Blatt: erst spiegeln, dann drehen. */
  const sourceCorner = (o: ImageObject): { x: number; y: number } => {
    let u = o.mirrored ? 0.5 : -0.5;
    let v = -0.5;
    for (let i = 0; i < o.quarterTurns; i++) [u, v] = [-v, u];
    return { x: o.origin.x + (u + 0.5) * o.width, y: o.origin.y + (v + 0.5) * o.height };
  };

  it('Drehen und Spiegeln führen die Bildpunkte mit dem Rechteck mit', () => {
    const pivot = { x: 700, y: 900 };
    const ops = [
      { type: 'rotate', quarterTurns: 1 },
      { type: 'rotate', quarterTurns: 3 },
      { type: 'mirror', axis: 'vertical' },
      { type: 'mirror', axis: 'horizontal' },
    ] as const;
    const point = (p: { x: number; y: number }): PageObject => ({
      id: image.id,
      pageId,
      layerId: image.layerId,
      z: 1,
      kind: 'circle',
      center: p,
      radius: 1,
      stroke: { color: null, width: null, lineType: null },
      fill: null,
    });
    let current = image;
    for (let i = 0; i < 40; i++) {
      const op = ops[(i * 7 + Math.floor(i / 3)) % ops.length] ?? ops[0];
      const next = transformPageObject(current, pivot, op) as ImageObject;
      const corner = transformPageObject(point(sourceCorner(current)), pivot, op);
      expect(corner.kind === 'circle' && corner.center).toEqual(sourceCorner(next));
      expect(validatePageObject(next).ok).toBe(true);
      current = next;
    }
  });

  it('Anlegen, Zwischenablage, Vergleich und Undo', () => {
    const before = emptyState();
    const { id: _id, z: _z, ...input } = image;
    const changes = must(
      createObjects([input]).prepare({
        state: before,
        generateId: () => image.id,
      }),
    );
    const after = must(applyChangeSet(before, changes));
    expect(after.pageObjects.get(image.id)).toEqual(image);
    expect(copyToClipboard(after, [image.id], 'p').objects).toEqual([image]);
    expect(compareStates(before, after).changes.length).toBeGreaterThan(0);
    expect(canon(must(applyChangeSet(after, invertChangeSet(changes))))).toBe(canon(before));
    expect(newImageRefs(changes.changes)).toEqual([ref]);
    expect(newImageRefs(invertChangeSet(changes).changes)).toEqual([]);
  });

  it('collectImageRefs: ohne Doppel, sortiert, auch aus Vorlagen', () => {
    const other = samplePng(2).ref;
    const definition = { titleBlock: { graphics: [{ kind: 'image', image: other }] } };
    const refs = collectImageRefs({
      pageObjects: [image, image],
      titleBlockTemplates: [{ definition }],
    });
    expect(refs.map((r) => r.hash)).toEqual([ref.hash, other.hash].sort());
  });
});

describe('sha256Hex und Base64', () => {
  const ascii = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

  // Vektoren aus FIPS 180-4; gegen `node:crypto` prüft db/test/m15images.test.ts.
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    ['a'.repeat(1_000_000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
  ])('Prüfsumme %#', (text, hex) => {
    expect(sha256Hex(ascii(text))).toBe(hex);
  });

  it.each([
    ['', ''],
    ['f', 'Zg=='],
    ['fo', 'Zm8='],
    ['foo', 'Zm9v'],
    ['foobar', 'Zm9vYmFy'],
  ])('Base64 %j', (plain, text) => {
    expect(encodeBase64(ascii(plain))).toBe(text);
    expect(decodeBase64(text)).toEqual(ascii(plain));
  });

  it.each(['a', 'ab=c', 'a===', 'ab\ncd', 'ab-_'])('%j ist kein Base64', (text) => {
    expect(decodeBase64(text)).toBeNull();
  });
});
