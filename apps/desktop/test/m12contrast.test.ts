import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * M12 T6, Abnahme 6 (ADR 0080): Text mindestens 4,5:1, Rahmen und Zeichen der Bedienelemente mindestens 3:1.
 * Gelesen werden die Stylesheets der Oberfläche selbst, damit neue Farben nicht ungeprüft bleiben. Die
 * Zeichenfläche (Layerfarben) ist ausgenommen.
 */

const root = resolve(import.meta.dirname, '../src/renderer');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) =>
  name.endsWith('.css'),
);

interface Rule {
  readonly file: string;
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
}

const rules: Rule[] = files.flatMap((file) => {
  const css = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    file,
    selector: (match[1] ?? '').trim(),
    declarations: new Map(
      (match[2] ?? '').split(';').flatMap((line) => {
        const at = line.indexOf(':');
        return at < 0 ? [] : [[line.slice(0, at).trim(), line.slice(at + 1).trim()] as const];
      }),
    ),
  }));
});

const hex = (value: string | undefined): string | null =>
  value?.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/)?.[0] ?? null;

function luminance(color: string): number {
  const digits = color.slice(1);
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
    const c = Number.parseInt(full.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Flächen, auf denen Text ohne eigenen Hintergrund stehen kann (Fenster, Leisten, gewählte Zeile). */
const Surfaces = ['#ffffff', '#f7f9fb', '#f0f3f6', '#e8ecf0', '#d6e6fb'];
const DefaultText = '#1f2933';

describe('Kontrast der Oberfläche', () => {
  it('liest die Stylesheets', () => {
    expect(files.length).toBeGreaterThan(8);
    expect(rules.length).toBeGreaterThan(200);
  });

  it('Text: mindestens 4,5:1 (gesperrte Elemente ausgenommen)', () => {
    const failures: string[] = [];
    for (const rule of rules) {
      const color = hex(rule.declarations.get('color'));
      if (color === null || rule.selector.includes(':disabled')) continue;
      const own = hex(
        rule.declarations.get('background') ?? rule.declarations.get('background-color'),
      );
      for (const background of own === null ? Surfaces : [own]) {
        // Weiße Schrift steht nur auf der gefüllten Schaltfläche, deren Fläche dieselbe Regel setzt.
        if (own === null && color === '#ffffff') continue;
        const ratio = contrast(color, background);
        if (ratio < 4.5) {
          failures.push(
            `${rule.file} ${rule.selector}: ${color} auf ${background} ${ratio.toFixed(2)}`,
          );
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('getönte Flächen tragen Standard- und Hinweistext', () => {
    const failures = rules.flatMap((rule) => {
      const background = hex(rule.declarations.get('background'));
      // Gefüllte Schaltflächen setzen ihre Schriftfarbe selbst; Zeichenflächen tragen keinen Text.
      if (background === null || rule.declarations.has('color') || luminance(background) < 0.5) {
        return [];
      }
      return [DefaultText, '#3e4c59']
        .filter((text) => contrast(text, background) < 4.5)
        .map((text) => `${rule.selector}: ${text} auf ${background}`);
    });
    expect(failures).toEqual([]);
  });

  it('Bedienelemente: Rahmen, Fokusrahmen und Schwerezeichen mindestens 3:1', () => {
    const failures: string[] = [];
    for (const rule of rules) {
      const control = /button|input|select|textarea|kbd|:focus|rule-severity|draft-canvas/.test(
        rule.selector,
      );
      if (!control || rule.selector.includes(':disabled')) continue;
      const values = ['border', 'border-color', 'border-left-color', 'border-left', 'outline'];
      if (rule.selector.includes('rule-severity')) values.push('background');
      for (const property of values) {
        const color = hex(rule.declarations.get(property));
        if (color === null) continue;
        const ratio = Math.min(...['#ffffff', '#f7f9fb', '#f0f3f6'].map((b) => contrast(color, b)));
        if (ratio < 3) failures.push(`${rule.selector} ${property}: ${color} ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('Bewegung wird bei prefers-reduced-motion abgeschaltet', () => {
    expect(readFileSync(join(root, 'styles.css'), 'utf8')).toContain(
      'prefers-reduced-motion: reduce',
    );
  });
});
