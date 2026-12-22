import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDocumentState, toDocumentSnapshot } from '@ecad/core';
import { buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { buildPageDisplayList, fontAdvances, fontTextMetrics } from '../src/index';

/** M9 T6: Breitentabelle der gebündelten Schrift und Stauchen der Schriftfeldfelder. */

const fontFile = join(
  import.meta.dirname,
  '../../../apps/desktop/src/renderer/assets/fonts/NotoSans-Regular.ttf',
);

/** Liest `cmap` (Format 4 oder 12) und `hmtx` der TrueType-Datei. */
function readAdvances(bytes: Buffer): Map<number, number> {
  const table = (tag: string): number => {
    for (let i = 0; i < bytes.readUInt16BE(4); i++) {
      const at = 12 + 16 * i;
      if (bytes.toString('latin1', at, at + 4) === tag) return bytes.readUInt32BE(at + 8);
    }
    throw new Error(tag);
  };
  const metrics = bytes.readUInt16BE(table('hhea') + 34);
  const hmtx = table('hmtx');
  const advance = (glyph: number): number =>
    bytes.readUInt16BE(hmtx + 4 * Math.min(glyph, metrics - 1));
  const cmap = table('cmap');
  let sub = 0;
  for (let i = 0; i < bytes.readUInt16BE(cmap + 2); i++) {
    const at = cmap + 4 + 8 * i;
    const platform = bytes.readUInt16BE(at);
    const encoding = bytes.readUInt16BE(at + 2);
    if (platform === 3 && (encoding === 10 || (encoding === 1 && sub === 0))) {
      sub = cmap + bytes.readUInt32BE(at + 4);
    }
  }
  const out = new Map<number, number>();
  const put = (code: number, glyph: number): void => {
    if (glyph !== 0 && code >= 32) out.set(code, advance(glyph));
  };
  if (bytes.readUInt16BE(sub) === 12) {
    for (let i = 0; i < bytes.readUInt32BE(sub + 12); i++) {
      const at = sub + 16 + 12 * i;
      const start = bytes.readUInt32BE(at);
      for (let code = start; code <= bytes.readUInt32BE(at + 4); code++) {
        put(code, bytes.readUInt32BE(at + 8) + code - start);
      }
    }
    return out;
  }
  const segments = bytes.readUInt16BE(sub + 6) / 2;
  for (let i = 0; i < segments; i++) {
    const end = bytes.readUInt16BE(sub + 14 + 2 * i);
    const start = bytes.readUInt16BE(sub + 16 + 2 * segments + 2 * i);
    const delta = bytes.readInt16BE(sub + 16 + 4 * segments + 2 * i);
    const rangeAt = sub + 16 + 6 * segments + 2 * i;
    const range = bytes.readUInt16BE(rangeAt);
    for (let code = start; code <= end && code !== 0xffff; code++) {
      if (range === 0) put(code, (code + delta) & 0xffff);
      else {
        const glyph = bytes.readUInt16BE(rangeAt + range + 2 * (code - start));
        put(code, glyph === 0 ? 0 : (glyph + delta) & 0xffff);
      }
    }
  }
  return out;
}

const LongTitle = 'Hauptstromkreis Förderbandantrieb WWWWWWWW '.repeat(3).trim();

describe('Breitentabelle', () => {
  it('entspricht cmap und hmtx der gebündelten Schrift', () => {
    const expected = readAdvances(readFileSync(fontFile));
    expect(expected.size).toBeGreaterThan(2000);
    expect([...fontAdvances()].sort((a, b) => a[0] - b[0])).toEqual(
      [...expected].sort((a, b) => a[0] - b[0]),
    );
  });
});

describe('langer Seitentitel im Schriftfeld', () => {
  it('wird auf die Feldbreite gestaucht, gemessen mit der wirklichen Schrift', () => {
    const base = createDocumentState(buildGoldenCabinetDocument());
    if (!base.ok) throw new Error('state');
    const snapshot = toDocumentSnapshot(base.value, '', 0);
    const page = snapshot.pages.find((p) => p.templateId !== null);
    if (page === undefined) throw new Error('page with title block');
    const state = createDocumentState({
      ...snapshot,
      pages: snapshot.pages.map((p) => (p.id === page.id ? { ...p, title: LongTitle } : p)),
    });
    if (!state.ok) throw new Error(JSON.stringify(state.error));
    const template = state.value.titleBlockTemplates.get(page.templateId ?? '');
    const titleField = template?.definition.titleBlock.fields.find(
      (f) => f.source === 'page.title',
    );
    const maxWidth = titleField?.maxWidth ?? 0;
    expect(maxWidth).toBeGreaterThan(0);

    const list = buildPageDisplayList(page.id, {
      state: state.value,
      projectInfo: {
        projectId: '',
        name: '',
        description: '',
        createdAt: '',
        modifiedAt: '',
        createdWithAppVersion: '',
      },
      translate: (key) => key,
      language: 'de',
      purpose: 'print',
    });
    const command = list.items
      .flatMap((item) => item.commands)
      .find((c) => c.op === 'text' && c.text === LongTitle);
    if (command?.op !== 'text') throw new Error('title command');
    const width = fontTextMetrics.measureLine(command.text, command.height, command.font);
    expect(width).toBeGreaterThan(maxWidth);
    // `scaleX` ist auf vier Stellen gerundet.
    expect(width * command.scaleX).toBeLessThanOrEqual(maxWidth * 1.001);
    expect(width * command.scaleX).toBeGreaterThan(maxWidth * 0.99);
  });
});
