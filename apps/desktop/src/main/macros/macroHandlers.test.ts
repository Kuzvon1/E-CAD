import { expect, it, vi } from 'vitest';
import { ok } from '@ecad/core';
import { macro } from '../../../test/macroFixtures';
import { createMacroHandlers } from './macroHandlers';

it('macro:save legt die ersetzte Fassung in den Papierkorb (ADR 0098)', async () => {
  const save = vi.fn(() => Promise.resolve(ok(null)));
  const handlers = createMacroHandlers({ save } as never, {} as never);
  const value = macro();
  expect(await handlers['macro:save']({ macro: value })).toEqual(ok(null));
  expect(save).toHaveBeenCalledWith(value, { trashPrevious: true });
});
