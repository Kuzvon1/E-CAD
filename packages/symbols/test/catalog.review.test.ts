import { describe, expect, it } from 'vitest';
import { BuiltinLibraryIds, builtinLibrary, createSymbolCatalog } from '../src/index';

describe('Katalog (Review M1)', () => {
  it('weist die reservierte ID "project" ab', () => {
    const c = createSymbolCatalog();
    const res = c.addLibrary({ ...builtinLibrary, libraryId: 'project' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.params).toEqual({ reason: 'reservedId' });
    expect(c.libraries().map((l) => l.libraryId)).toEqual([...BuiltinLibraryIds]);
  });
});
