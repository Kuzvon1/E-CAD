import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { canonicalJson } from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  QualityDataKeys,
  type ArchivedState,
} from '@ecad/core/contracts';
import { buildEveryKindDocument } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { packContent, unpackState } from './stateArchive';

const snapshot = { ...buildEveryKindDocument(), revisions: [], sessionId: '', revision: 0 };
const state: ArchivedState = {
  documentVersion: ProjectJsonDocumentVersion,
  content: { name: 'P', description: 'D', snapshot },
};
const limits = { maxPackedBytes: 10_000_000, maxUnpackedBytes: 10_000_000 };

/** Entpacken, das gelingen muss. */
function content(input: Parameters<typeof unpackState>[0]): unknown {
  const result = unpackState(input);
  if (!result.ok) throw new Error(result.error.detail);
  return JSON.parse(result.value.contentJson);
}

function packed(value: ArchivedState = state) {
  const result = packContent(value);
  if (!result.ok) throw new Error(result.error.detail);
  return result.value;
}

/** Beliebiger Text mit passender Prüfsumme, wie ihn eine manipulierte Datei enthalten kann. */
function forged(text: string) {
  return {
    packed: new Uint8Array(gzipSync(text)),
    checksum: createHash('sha256').update(text).digest('hex'),
  };
}

const rejected = (reason: string) => ({
  ok: false,
  error: { code: 'VALIDATION_FAILED', params: { reason } },
});

describe('Revisionsstand packen und entpacken (ADR 0060)', () => {
  it('Prüfsumme über canonicalJson, Ergebnis gleich dem Inhalt', async () => {
    const io = createInlineIoClient();
    const result = packContent(state);
    if (!result.ok) throw new Error(result.error.detail);
    expect(result.value.checksum).toBe(
      createHash('sha256').update(canonicalJson(state)).digest('hex'),
    );
    expect(packed().checksum).toBe(result.value.checksum);
    expect((await io.run('unpackState', result.value)).ok).toBe(true);
    expect(content(result.value)).toEqual(state.content);
  });

  it('falsche Prüfsumme, abgeschnitten, verfälscht, übergroß → Fehlerwert', () => {
    const good = packed();
    expect(unpackState({ ...good, checksum: '0'.repeat(64) })).toMatchObject(
      rejected('stateChecksum'),
    );
    const cut = good.packed.subarray(0, good.packed.length >> 1);
    expect(unpackState({ ...good, packed: cut })).toMatchObject(rejected('stateCorrupt'));
    expect(unpackState({ ...good, packed: new Uint8Array([1, 2, 3]) })).toMatchObject(
      rejected('stateCorrupt'),
    );
    expect(unpackState(good, { ...limits, maxUnpackedBytes: 100 })).toMatchObject(
      rejected('stateTooLarge'),
    );
    expect(unpackState(good, { ...limits, maxPackedBytes: 10 })).toMatchObject(
      rejected('stateTooLarge'),
    );
    expect(packContent(state, { ...limits, maxUnpackedBytes: 100 })).toMatchObject(
      rejected('stateTooLarge'),
    );
  });

  it('gepackte Nullen (Bombe) werden beim Entpacken abgebrochen', () => {
    const bomb = {
      packed: new Uint8Array(gzipSync(Buffer.alloc(20_000_000))),
      checksum: '0'.repeat(64),
    };
    expect(unpackState(bomb, limits)).toMatchObject(rejected('stateTooLarge'));
  });

  it('richtige Prüfsumme, aber unbrauchbarer Inhalt → Fehlerwert', () => {
    const wrap = (value: unknown) => forged(JSON.stringify(value));
    const body = (s: unknown) => ({ name: 'P', description: '', snapshot: s });
    for (const bad of [
      forged('kein JSON'),
      wrap(null),
      wrap([]),
      wrap({ documentVersion: 'x', content: {} }),
      wrap({ documentVersion: 10, content: body(null) }),
      wrap({ documentVersion: 10, content: body({ settings: {} }) }),
      wrap({ documentVersion: 8, content: body(snapshot) }),
      forged('{"documentVersion":10,"content":{"name":"","description":"","__proto__":{}}}'),
      forged(`${'['.repeat(100_000)}${']'.repeat(100_000)}`),
    ]) {
      expect(unpackState(bad)).toMatchObject(rejected('stateInvalid'));
    }
    expect(unpackState(wrap({ documentVersion: 99, content: body({}) }))).toMatchObject(
      rejected('stateTooNew'),
    );
  });

  it('älterer Stand (9) wird umgesetzt, die Bytes bleiben', () => {
    const without = (value: object, keys: readonly string[]) =>
      Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
    const old = {
      ...without(snapshot, QualityDataKeys),
      settings: {
        ...without(snapshot.settings, ['ruleCheck', 'revisions', 'languages']),
        crossReferences: without(snapshot.settings.crossReferences, ['contactMirrorFreeContacts']),
      },
    };
    const stored = forged(
      canonicalJson({ documentVersion: 9, content: { name: 'P', description: '', snapshot: old } }),
    );
    const before = stored.packed.slice();
    expect(content(stored)).toMatchObject({
      snapshot: {
        translations: [],
        settings: {
          languages: { source: 'de' },
          crossReferences: { contactMirrorFreeContacts: false },
        },
      },
    });
    expect(stored.packed).toEqual(before);
  });
});
