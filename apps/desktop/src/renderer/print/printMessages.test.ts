// M15-Review G1: Die Meldung nennt, wie viele Blätter schon beim Drucker sind.
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { describeError } from '../errors';

describe('Meldung nach gescheitertem Teilauftrag', () => {
  it.each(['de', 'en'] as const)('%s: nennt die Zahl der gesendeten Blätter', (language) => {
    const i18n = createI18n(language);
    const text = describeError(
      (key, params) => i18n.t(key, params ?? {}),
      (key) => i18n.exists(key),
      {
        code: 'INTERNAL',
        messageKey: 'errors.INTERNAL',
        params: { reason: 'printFailed', count: 7 },
      },
    );
    expect(text).toContain('7');
    expect(text).not.toContain('{{');
  });
});
