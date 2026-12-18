import { describe, expect, it } from 'vitest';
import { ErrorCodes } from './contracts/errors';
import { ecadError, err, ok } from './result';

describe('result helpers', () => {
  it('ok wraps a value', () => {
    expect(ok(42)).toEqual({ ok: true, value: 42 });
  });

  it('err wraps an error', () => {
    expect(err('x')).toEqual({ ok: false, error: 'x' });
  });

  it('ecadError sets the conventional messageKey and omits unset fields', () => {
    const e = ecadError('FILE_NOT_FOUND');
    expect(e).toEqual({ code: 'FILE_NOT_FOUND', messageKey: 'errors.FILE_NOT_FOUND' });
    expect('params' in e).toBe(false);
    expect('detail' in e).toBe(false);
  });

  it('ecadError carries params and detail', () => {
    const e = ecadError('SCHEMA_TOO_NEW', { fileVersion: 5, appVersion: 3 }, 'too new');
    expect(e.params).toEqual({ fileVersion: 5, appVersion: 3 });
    expect(e.detail).toBe('too new');
  });

  it('every error code yields errors.<CODE> and survives JSON serialization', () => {
    for (const code of ErrorCodes) {
      const e = ecadError(code, { a: 1, b: 'x', c: true }, 'd');
      expect(e.messageKey).toBe(`errors.${code}`);
      expect(JSON.parse(JSON.stringify(err(e)))).toEqual(err(e));
    }
  });
});
