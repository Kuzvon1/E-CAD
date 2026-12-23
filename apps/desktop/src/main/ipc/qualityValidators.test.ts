import { DefaultRuleCheckSettings, QualityIpcInvokeChannels } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { qualityRequestValidators as v } from './qualityValidators';

const checksum = 'a'.repeat(64);
const table = {
  source: 'de',
  targets: ['en'],
  rows: [
    {
      scope: 'all',
      source: 'Motor',
      texts: { en: 'Motor' },
      exported: null,
      usageCount: 1,
      row: 0,
    },
  ],
};
const translation = { table, format: 'csv', language: 'de', suggestedName: 'x' };
const file = {
  format: 'ecad-studio.rules',
  formatVersion: 1,
  settings: DefaultRuleCheckSettings,
  customRules: [],
};
const row = table.rows[0];

/** Je Kanal eine gültige und mehrere ungültige Anfragen. */
const cases: Record<keyof typeof v, { valid: unknown; invalid: unknown[] }> = {
  'revision:archive-state': {
    valid: { expectedRevision: 0 },
    invalid: [undefined, { expectedRevision: -1 }, { expectedRevision: 1.5 }],
  },
  'revision:load-state': {
    valid: { checksum },
    invalid: [undefined, { checksum: 'A'.repeat(64) }, { checksum: `${checksum}0` }],
  },
  'revision:list-states': { valid: undefined, invalid: [null, 1] },
  'translation:export': {
    valid: translation,
    invalid: [
      { ...translation, format: 'ods' },
      { ...translation, language: 'fr' },
      { ...translation, table: { ...table, targets: ['de'] } },
      { ...translation, table: { ...table, targets: ['en', 'en'] } },
      { ...translation, table: { ...table, extra: 1 } },
      { ...translation, table: { ...table, rows: [{ ...row, texts: { fr: 'x' } }] } },
      { ...translation, table: { ...table, rows: [{ ...row, scope: 'nix' }] } },
      { ...translation, table: { ...table, rows: [{ ...row, extra: 1 }] } },
    ],
  },
  'translation:import': { valid: undefined, invalid: [null, 'x'] },
  'rules:export': {
    valid: { file, suggestedName: 'x' },
    invalid: [
      { file: { ...file, extra: 1 }, suggestedName: 'x' },
      { file: { ...file, format: 'x' }, suggestedName: 'x' },
      { file },
    ],
  },
  'rules:import': { valid: undefined, invalid: [null] },
  'settings:set-user-name': {
    valid: { userName: 'Anna' },
    invalid: [{ userName: 'a'.repeat(101) }, { userName: 'a\nb' }, { userName: 1 }, undefined],
  },
};

describe('Validatoren der M10-Kanäle', () => {
  it('jeder Kanal hat einen Fall', () => {
    expect(Object.keys(cases).sort()).toEqual(Object.values(QualityIpcInvokeChannels).sort());
  });

  it.each(Object.entries(cases))('%s: gültig, ungültig, unbekanntes Feld', (channel, c) => {
    const validate = v[channel as keyof typeof v];
    expect(validate(c.valid).ok).toBe(true);
    const unknownField = { ...((c.valid as object | undefined) ?? {}), path: 'C:/x' };
    for (const payload of [...c.invalid, unknownField]) {
      expect(validate(payload), JSON.stringify(payload)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
  });

  it('kein Kanal löscht Stände (Review M10 N9)', () => {
    expect(Object.values(QualityIpcInvokeChannels)).not.toContain('revision:delete-states');
    expect(Object.keys(v)).not.toContain('revision:delete-states');
  });

  it('Name wird getrimmt, ein unpassender Dateiname ersetzt', () => {
    expect(v['settings:set-user-name']({ userName: '  Anna ' })).toEqual({
      ok: true,
      value: { userName: 'Anna' },
    });
    expect(v['translation:export']({ ...translation, suggestedName: '..\\x' })).toMatchObject({
      ok: true,
      value: { suggestedName: 'export' },
    });
  });
});
