import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  DesignationParseReasons,
  ProductCodeErrorReasons,
  ProductCodeHintReasons,
  StructureCodeErrorReasons,
} from '@ecad/core';
import {
  BuiltinLayerKeys,
  DimensionOrientations,
  ErrorCodes,
  FunctionKinds,
  LineTypes,
  PageKinds,
  PageObjectKinds,
  PageOrientations,
  RuleCodes,
  RuleSeverities,
  TextHAligns,
  TextVAligns,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { AnchorKinds } from '../../renderer/ruleCheck/ruleCheckView';
import { createI18n } from './index';
import de from './locales/de.json';
import en from './locales/en.json';

function flatten(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix];
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, child]) =>
      flatten(child, prefix === '' ? key : `${prefix}.${key}`),
    );
  }
  throw new Error(`unexpected value at ${prefix}`);
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '').sort();
}

describe('i18n-Ressourcen', () => {
  it('de und en haben dieselben Schlüssel', () => {
    expect(flatten(en).sort()).toEqual(flatten(de).sort());
  });

  it('jeder ErrorCode hat errors.<CODE> in beiden Sprachen', () => {
    for (const code of ErrorCodes) {
      expect(de.errors).toHaveProperty(code);
      expect(en.errors).toHaveProperty(code);
    }
  });

  it('Platzhalter stimmen in beiden Sprachen überein', () => {
    const lookup = (tree: unknown, key: string): string =>
      key
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], tree) as string;
    for (const key of flatten(de)) {
      expect(placeholders(lookup(en, key)), key).toEqual(placeholders(lookup(de, key)));
    }
  });

  it('jeder RuleCode hat ruleCheck.<code> und ruleCheck.description.<code> in de und en', () => {
    const have = new Set(flatten(de));
    const haveEn = new Set(flatten(en));
    const required: string[] = [];
    for (const code of RuleCodes) {
      required.push(`ruleCheck.${code}`, `ruleCheck.description.${code}`);
    }
    for (const severity of RuleSeverities) {
      required.push(`ruleCheck.panel.count.${severity}`, `ruleCheck.panel.severity.${severity}`);
    }
    for (const kind of AnchorKinds) required.push(`ruleCheck.anchorKind.${kind}`);
    const missing = required.filter((key) => !have.has(key) || !haveEn.has(key));
    expect(missing).toEqual([]);
    expect(required.length).toBe(
      RuleCodes.length * 2 + RuleSeverities.length * 2 + AnchorKinds.length,
    );
  });

  it('Meldungstexte der Regelprüfung ersetzen alle Parameter (de und en)', () => {
    for (const language of ['de', 'en'] as const) {
      const i18n = createI18n(language);
      const params = {
        device: '-K1',
        connection: '13',
        count: 2,
        grid: 250,
        net: 'L1',
        otherNet: 'N',
        ends: 1,
        anchorKind: i18n.t('ruleCheck.anchorKind.symbol'),
        anchor: '-K1:13',
        potentials: 'L1, N',
        direct: 'L1',
        wires: 3,
        name: 'L1.1',
        code: 'K1',
        devices: '-K1, =A1-K1',
        description: 'x',
        numbers: '1, 2',
        number: '7',
        nets: 'L1, N',
      };
      for (const code of RuleCodes) {
        const text = i18n.t(`ruleCheck.${code}`, params);
        expect(text, `${language} ${code}`).not.toContain('{{');
        expect(text, `${language} ${code}`).not.toBe(`ruleCheck.${code}`);
      }
    }
  });

  it('übersetzt mit Parametern und wechselt die Sprache', async () => {
    const i18n = createI18n('de');
    expect(i18n.t('menu.file.save')).toBe('Speichern');
    expect(i18n.t('errors.SCHEMA_TOO_NEW', { fileVersion: 5, appVersion: 3 })).toContain('5');
    await i18n.changeLanguage('en');
    expect(i18n.t('menu.file.save')).toBe('Save');
  });

  it('alle in core, render und symbols verwendeten Schlüssel existieren in de und en', () => {
    const root = join(import.meta.dirname, '../../../../..');
    const sources: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) sources.push(full);
      }
    };
    for (const pkg of ['core', 'render', 'symbols']) walk(join(root, 'packages', pkg, 'src'));
    expect(sources.length).toBeGreaterThan(50);

    const required = new Set<string>();
    const staticKey =
      /['"`]((?:commands|commandErrors|inspector|layers\.builtin|rules|functions|deviceProperties)\.[A-Za-z0-9_.]*[A-Za-z0-9_])['"`]/g;
    const reason = /(?:fail|failResult|invalidChange)(?:<[^>]*>)?\(\s*'([a-zA-Z]+)'/g;
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(staticKey)) required.add(m[1] ?? '');
      for (const m of text.matchAll(reason)) required.add(`commandErrors.${m[1] ?? ''}`);
      if (file.endsWith('inspector/keys.ts')) {
        for (const m of text.matchAll(/^\s+'([a-zA-Z]+(?:\.[a-zA-Z]+)+)':/gm)) {
          required.add(`inspector.field.${m[1] ?? ''}`);
        }
      }
    }
    for (const kind of FunctionKinds) required.add(`functions.${kind}`);
    for (const key of BuiltinLayerKeys) required.add(`layers.builtin.${key}`);
    for (const reasonKey of new Set([
      ...DesignationParseReasons,
      ...ProductCodeErrorReasons,
      ...ProductCodeHintReasons,
      ...StructureCodeErrorReasons,
    ])) {
      required.add(`rules.designation.${reasonKey}`);
    }
    for (const kind of PageObjectKinds) required.add(`inspector.title.${kind}`);
    for (const title of ['page', 'device', 'objects', 'mixed'])
      required.add(`inspector.title.${title}`);
    const optionFamilies: Record<string, readonly string[]> = {
      lineType: LineTypes,
      role: ['main', 'secondary'],
      hAlign: TextHAligns,
      vAlign: TextVAligns,
      dimensionOrientation: DimensionOrientations,
      pageKind: PageKinds,
      pageOrientation: PageOrientations,
    };
    for (const [family, values] of Object.entries(optionFamilies)) {
      for (const value of values) required.add(`inspector.option.${family}.${value}`);
    }
    for (const key of ['unknownField', 'readOnly', 'invalidValue', 'notApplicable']) {
      required.add(`inspector.errors.${key}`);
    }
    for (const key of ['symbol.connectionName', 'symbol.textVisible']) {
      required.add(`inspector.field.${key}`);
    }

    const have = new Set(flatten(de));
    const haveEn = new Set(flatten(en));
    const missing = [...required].filter((key) => !have.has(key) || !haveEn.has(key));
    expect(missing).toEqual([]);
    expect(required.size).toBeGreaterThan(250);
  });

  it('alle im Renderer statisch verwendeten Schlüssel existieren in de und en', () => {
    const root = join(import.meta.dirname, '../../renderer');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(full);
      }
    };
    walk(root);
    const have = new Set(flatten(de));
    const haveEn = new Set(flatten(en));
    const used = new Set<string>();
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.]+)'/g)) used.add(m[1] ?? '');
    }
    const missing = [...used].filter((key) => !have.has(key) || !haveEn.has(key));
    expect(missing).toEqual([]);
    expect(used.size).toBeGreaterThan(100);
  });
});
