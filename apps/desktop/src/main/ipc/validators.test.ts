import { IpcInvokeChannels, IpcLimits, IpcSendChannels } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { documentSendValidators, requestValidators, sendValidators } from './validators';

const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error?.code);

describe('requestValidators', () => {
  it('deckt alle Invoke-Kanäle ab', () => {
    expect(Object.keys(requestValidators).sort()).toEqual(Object.values(IpcInvokeChannels).sort());
    expect(Object.keys(sendValidators).sort()).toEqual(Object.values(IpcSendChannels).sort());
  });

  it.each([
    'project:get-state',
    'project:open',
    'project:save',
    'project:save-as',
    'project:close',
    'settings:get',
    'settings:set-tour-seen',
  ] as const)('%s akzeptiert nur leere Payloads', (channel) => {
    const validate = requestValidators[channel];
    expect(validate(undefined).ok).toBe(true);
    expect(validate({}).ok).toBe(true);
    expect(code(validate({ a: 1 }))).toBe('VALIDATION_FAILED');
    expect(code(validate('x'))).toBe('VALIDATION_FAILED');
    expect(code(validate(null))).toBe('VALIDATION_FAILED');
  });

  describe('project:new', () => {
    const validate = requestValidators['project:new'];
    it('akzeptiert undefined, {} und Namen (getrimmt)', () => {
      expect(validate(undefined)).toEqual({ ok: true, value: undefined });
      expect(validate({})).toEqual({ ok: true, value: {} });
      expect(validate({ name: '  Anlage  ' })).toEqual({ ok: true, value: { name: 'Anlage' } });
    });
    it('lehnt leeren/zu langen Namen, Typfehler und Zusatzfelder ab', () => {
      expect(code(validate({ name: '   ' }))).toBe('VALIDATION_FAILED');
      expect(code(validate({ name: 'x'.repeat(201) }))).toBe('VALIDATION_FAILED');
      expect(validate({ name: 'x'.repeat(200) }).ok).toBe(true);
      expect(code(validate({ name: 5 }))).toBe('VALIDATION_FAILED');
      expect(code(validate({ name: 'a', path: 'C:\\x' }))).toBe('VALIDATION_FAILED');
      expect(code(validate([]))).toBe('VALIDATION_FAILED');
    });
  });

  describe('project:update-info', () => {
    const validate = requestValidators['project:update-info'];
    it('akzeptiert Teil-Patches', () => {
      expect(validate({ name: ' A ' })).toEqual({ ok: true, value: { name: 'A' } });
      expect(validate({ description: 'd' })).toEqual({ ok: true, value: { description: 'd' } });
      expect(validate({ name: undefined })).toEqual({ ok: true, value: {} });
    });
    it('prüft Limits, Typen, Zusatzfelder und fehlende Payload', () => {
      expect(validate({ description: 'x'.repeat(4000) }).ok).toBe(true);
      expect(code(validate({ description: 'x'.repeat(4001) }))).toBe('VALIDATION_FAILED');
      expect(code(validate({ description: 1 }))).toBe('VALIDATION_FAILED');
      expect(code(validate({ name: '' }))).toBe('VALIDATION_FAILED');
      expect(code(validate({ extra: 1 }))).toBe('VALIDATION_FAILED');
      expect(code(validate(undefined))).toBe('VALIDATION_FAILED');
    });
    it('lehnt Objekte mit fremdem Prototyp ab', () => {
      class Foo {
        name = 'x';
      }
      expect(code(validate(new Foo()))).toBe('VALIDATION_FAILED');
    });
  });

  describe('settings:set-language', () => {
    const validate = requestValidators['settings:set-language'];
    it('akzeptiert de/en, sonst VALIDATION_FAILED', () => {
      expect(validate({ language: 'en' })).toEqual({ ok: true, value: { language: 'en' } });
      expect(code(validate({ language: 'fr' }))).toBe('VALIDATION_FAILED');
      expect(code(validate({}))).toBe('VALIDATION_FAILED');
      expect(code(validate({ language: 'de', x: 1 }))).toBe('VALIDATION_FAILED');
    });
  });
});

describe('log:write', () => {
  const validate = sendValidators['log:write'];
  it('akzeptiert gültige Einträge mit und ohne Kontext', () => {
    expect(validate({ level: 'info', message: 'm' }).ok).toBe(true);
    expect(validate({ level: 'warn', message: 'm', context: { a: 1 } }).ok).toBe(true);
  });
  it('prüft Level, Länge, Kontextgröße und Zusatzfelder', () => {
    expect(code(validate({ level: 'trace', message: 'm' }))).toBe('VALIDATION_FAILED');
    expect(
      code(validate({ level: 'info', message: 'x'.repeat(IpcLimits.logMessageMaxLength + 1) })),
    ).toBe('VALIDATION_FAILED');
    expect(validate({ level: 'info', message: 'x'.repeat(IpcLimits.logMessageMaxLength) }).ok).toBe(
      true,
    );
    expect(
      code(
        validate({
          level: 'info',
          message: 'm',
          context: { big: 'x'.repeat(IpcLimits.logContextMaxBytes) },
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(code(validate({ level: 'info', message: 'm', context: 'str' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(code(validate({ level: 'info', message: 'm', extra: 1 }))).toBe('VALIDATION_FAILED');
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(code(validate({ level: 'info', message: 'm', context: circular }))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('Menüzustand (M14)', () => {
  const check = documentSendValidators['editor:menu-state'];
  const state = {
    canUndo: false,
    canRedo: false,
    undoLabelKey: null,
    redoLabelKey: null,
    hasSelection: true,
    gridVisible: true,
    snapEnabled: true,
  };

  it('nimmt Vorschlag und Tausch als wahlfreie Wahrheitswerte an', () => {
    expect(check(state).ok).toBe(true);
    expect(check({ ...state, canSuggestArticle: true, canSwapArticle: false }).ok).toBe(true);
    expect(check({ ...state, canSuggestArticle: 'ja' }).ok).toBe(false);
    expect(check({ ...state, canSwapArticle: 1 }).ok).toBe(false);
    expect(check({ ...state, canSwapArticles: true }).ok).toBe(false);
  });
});

describe('Menüzustand (M15)', () => {
  const check = documentSendValidators['editor:menu-state'];
  const state = {
    canUndo: false,
    canRedo: false,
    undoLabelKey: null,
    redoLabelKey: null,
    hasSelection: false,
    gridVisible: true,
    snapEnabled: true,
  };

  it('nimmt Seite und Ziel als wahlfreie Wahrheitswerte an', () => {
    expect(check({ ...state, hasPage: false, menuTarget: true }).ok).toBe(true);
    expect(check({ ...state, hasPage: 'nein' }).ok).toBe(false);
    expect(check({ ...state, menuTarget: 1 }).ok).toBe(false);
  });
});
