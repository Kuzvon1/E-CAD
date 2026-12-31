// M15-Review G3: Die Bildmeldungen nennen die Grenzen und sagen, was zu tun ist.
import { describe, expect, it } from 'vitest';
import { ImageLimits } from '@ecad/core';
import { createI18n } from '../shared/i18n';
import { describeError } from './errors';

const mb = (bytes: number): string => String(bytes / 1024 / 1024);

const text = (language: 'de' | 'en', reason: string): string => {
  const i18n = createI18n(language);
  return describeError(
    (key, params) => i18n.t(key, params ?? {}),
    (key) => i18n.exists(key),
    { code: 'VALIDATION_FAILED', messageKey: 'errors.VALIDATION_FAILED', params: { reason } },
  );
};

describe.each(['de', 'en'] as const)('Bildmeldungen (%s)', (language) => {
  const dots = (value: number): string =>
    value.toLocaleString(language === 'de' ? 'de-DE' : 'en-US');

  it('nennen die Grenzen', () => {
    for (const bytes of [ImageLimits.maxSourceBytes, ImageLimits.maxStoredBytes]) {
      expect(text(language, 'imageTooLarge')).toContain(`${mb(bytes)} MB`);
    }
    expect(text(language, 'imageTooManyPixels')).toContain(dots(ImageLimits.maxEdgePixels));
    expect(text(language, 'imageTooManyPixels')).toContain(String(ImageLimits.maxPixels / 1e6));
    expect(text(language, 'imageLimitReached')).toContain(String(ImageLimits.maxImages));
    expect(text(language, 'imageLimitReached')).toContain(`${mb(ImageLimits.maxTotalBytes)} MB`);
  });

  it('nennen den Weg', () => {
    expect(text(language, 'imageLimitReached')).toMatch(/speichern|save/i);
    expect(text(language, 'imageMissing')).toMatch(/ersetzen Sie|replace/i);
    expect(text(language, 'imageMissing')).toMatch(/löschen|delete/i);
  });
});
