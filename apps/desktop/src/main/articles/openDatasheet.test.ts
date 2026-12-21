import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { openDatasheet } from './openDatasheet';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 't' });

function deps(confirm: boolean) {
  const confirmOpenDatasheet = vi.fn(() => Promise.resolve(confirm));
  const openExternal = vi.fn(() => Promise.resolve());
  return {
    dialogs: { confirmOpenDatasheet },
    opener: { openExternal },
    logger,
    confirmOpenDatasheet,
    openExternal,
  };
}

describe('openDatasheet', () => {
  it('fragt mit dem Host nach und öffnet dann den Link', async () => {
    const d = deps(true);
    expect(await openDatasheet('https://Example.com:8080/a.pdf?x=1', d)).toEqual({
      ok: true,
      value: null,
    });
    expect(d.confirmOpenDatasheet).toHaveBeenCalledWith(
      'example.com:8080',
      'https://example.com:8080/a.pdf?x=1',
    );
    expect(d.openExternal).toHaveBeenCalledWith('https://example.com:8080/a.pdf?x=1');
  });
  it('Abbruch in der Rückfrage öffnet nichts', async () => {
    const d = deps(false);
    expect(await openDatasheet('https://example.com/', d)).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    expect(d.openExternal).not.toHaveBeenCalled();
  });
  it('lehnt gefährliche Schemata ab, ohne zu fragen oder zu öffnen', async () => {
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,x',
      'vbscript:x',
      'https://u:p@example.com/',
      '',
      'about:blank',
    ]) {
      const d = deps(true);
      expect(await openDatasheet(url, d)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(d.confirmOpenDatasheet).not.toHaveBeenCalled();
      expect(d.openExternal).not.toHaveBeenCalled();
    }
  });
  it('meldet Fehler beim Öffnen als INTERNAL', async () => {
    const d = deps(true);
    d.openExternal.mockRejectedValueOnce(new Error('x'));
    expect(await openDatasheet('https://example.com/', d)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });
});
