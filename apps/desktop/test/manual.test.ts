/**
 * Vollständigkeit des Handbuchs (ADR 0080, M12 T8): jede Menü-ID, jede fertige Funktion aus FEATURES.md und jedes
 * Kürzel kommen vor, Verweise und Bilder zeigen auf vorhandene Ziele.
 *
 * Kapitelkopf zwischen zwei `---`-Zeilen: `menu:` (IDs, durch Komma getrennt) und `features:` (je Zeile `  - Name`).
 * Anker = Überschrift kleingeschrieben, ohne Satzzeichen, Leerzeichen als `-`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Shortcuts, type Language } from '@ecad/core/contracts';
import { buildMenuTemplate, type MenuActions } from '../src/main/menu';
import de from '../src/shared/i18n/locales/de.json';
import en from '../src/shared/i18n/locales/en.json';
import type { MenuItemConstructorOptions } from 'electron';

const root = resolve(__dirname, '../../..');
const manualDir = join(root, 'docs/handbuch');

/** M12: T7 — Bilder erzeugt das Bildskript von T7; bis dahin dürfen genau diese fehlen. */
const PendingImages: readonly string[] = [
  'einstieg-oberflaeche',
  'einstieg-potenzial',
  'einstieg-selbsthaltung',
  'einstieg-pruefung',
  'projekt-seitenbaum',
  'zeichnen-grafik',
  'symbole-bibliothek',
  'leitungen-netz',
  'querverweise-kontaktspiegel',
  'klemmen-leiste',
  'artikel-import',
  'berichte-fenster',
  'sps-fenster',
  'schrank-aufbau',
  'import-dxf',
  'pruefung-meldungen',
  'revisionen-fenster',
  'uebersetzungen',
  'makros-bibliothek',
  'seitenart-fluid',
  'erweiterungen',
  'stoerung-wiederherstellung',
];

/** Zeilen aus FEATURES.md ohne Anwendersicht. */
const DeveloperFeatures: readonly string[] = [
  'Monorepo, TS strict, Lint, Tests, lokales CI (`pnpm run ci`)',
];

interface Chapter {
  readonly file: string;
  readonly menu: readonly string[];
  readonly features: readonly string[];
  readonly body: string;
}

function parseChapter(file: string, text: string): Chapter {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replaceAll('\r\n', '\n'));
  if (match === null) throw new Error(`${file}: Kapitelkopf fehlt`);
  const head = match[1] ?? '';
  const menu = (/^menu:(.*)$/m.exec(head)?.[1] ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  const features = [...head.matchAll(/^ {2}- (.+)$/gm)].map((m) => (m[1] ?? '').trim());
  return { file, menu, features, body: match[2] ?? '' };
}

function readManual(language: Language): readonly Chapter[] {
  const dir = join(manualDir, language);
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => parseChapter(join(dir, name), readFileSync(join(dir, name), 'utf8')));
}

/** Menü-IDs mit Beschriftung, so wie das Programm sie baut. */
function menuEntries(language: Language): ReadonlyMap<string, string> {
  const locale: unknown = language === 'de' ? de : en;
  const t = (key: string): string => {
    let node = locale;
    for (const part of key.split('.')) node = (node as Record<string, unknown>)[part];
    if (typeof node !== 'string') throw new Error(`Text fehlt: ${key}`);
    return node;
  };
  const actions = new Proxy({}, { get: () => () => undefined }) as MenuActions;
  const out = new Map<string, string>();
  const walk = (items: readonly MenuItemConstructorOptions[]): void => {
    for (const item of items) {
      if (item.id !== undefined) out.set(item.id, item.label ?? '');
      if (Array.isArray(item.submenu)) walk(item.submenu);
    }
  };
  walk(
    buildMenuTemplate({ t, language, hasProject: true, actions, isDev: false, platform: 'win32' }),
  );
  return out;
}

function finishedFeatures(): readonly string[] {
  return readFileSync(join(root, 'docs/FEATURES.md'), 'utf8')
    .split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => cells[4] === '☑')
    .map((cells) => cells[1] ?? '');
}

const KeyNames: Readonly<Record<Language, Readonly<Record<string, string>>>> = {
  de: {
    CmdOrCtrl: 'Strg',
    Shift: 'Umschalt',
    Return: 'Eingabe',
    Delete: 'Entf',
    Escape: 'Esc',
    Space: 'Leertaste',
  },
  en: { CmdOrCtrl: 'Ctrl', Return: 'Enter', Delete: 'Del', Escape: 'Esc' },
};
const Arrows: Readonly<Record<string, string>> = { Left: '←', Right: '→', Up: '↑', Down: '↓' };

function keyText(accelerator: string, language: Language): string {
  return accelerator
    .replace(/Plus$/, '+')
    .split(/\+(?=.)/)
    .map((part) => KeyNames[language][part] ?? Arrows[part] ?? part)
    .join('+');
}

/** Jedes Kürzel steht in einer Tabellenzeile; bei Menübefehlen zusammen mit dem Befehl. */
function missingShortcuts(chapters: readonly Chapter[], language: Language): string[] {
  const labels = menuEntries(language);
  const rows = chapters
    .flatMap((chapter) => chapter.body.split('\n'))
    .filter((l) => l.startsWith('|'));
  const problems: string[] = [];
  for (const shortcut of Shortcuts) {
    for (const accelerator of shortcut.keys) {
      const key = `\`${keyText(accelerator, language)}\``;
      const label = shortcut.scope === 'menu' ? (labels.get(shortcut.id) ?? shortcut.id) : '';
      if (!rows.some((row) => row.includes(key) && row.includes(label))) {
        problems.push(`Kürzel ${key} (${shortcut.id}) fehlt`);
      }
    }
  }
  return problems;
}

function missingCoverage(
  chapters: readonly Chapter[],
  menu: ReadonlyMap<string, string>,
  features: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const [id, label] of menu) {
    const owners = chapters.filter((chapter) => chapter.menu.includes(id));
    if (owners.length === 0) problems.push(`Menü-ID ${id} fehlt`);
    else if (!owners.some((chapter) => chapter.body.includes(label))) {
      problems.push(`Beschriftung „${label}“ (${id}) fehlt im Text`);
    }
  }
  for (const feature of features) {
    if (!chapters.some((chapter) => chapter.features.includes(feature))) {
      problems.push(`Funktion „${feature}“ fehlt`);
    }
  }
  for (const chapter of chapters) {
    for (const id of chapter.menu) {
      if (!menu.has(id)) problems.push(`${chapter.file}: unbekannte Menü-ID ${id}`);
    }
    for (const feature of chapter.features) {
      if (!features.includes(feature)) {
        problems.push(`${chapter.file}: unbekannte Funktion „${feature}“`);
      }
    }
  }
  return problems;
}

function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .trim()
    .replaceAll(' ', '-');
}

function brokenLinks(chapters: readonly Chapter[], pending: readonly string[]): string[] {
  const problems: string[] = [];
  for (const chapter of chapters) {
    for (const match of chapter.body.matchAll(/(!?)\[[^\]]*\]\(([^)]*)\)/g)) {
      const isImage = match[1] === '!';
      const [path = '', anchor] = (match[2] ?? '').split('#');
      const target = path === '' ? chapter.file : join(dirname(chapter.file), path);
      if (isImage) {
        const name = /^\.\.\/bilder\/([a-z0-9-]+)\.png$/.exec(path)?.[1];
        if (name === undefined || (!existsSync(target) && !pending.includes(name))) {
          problems.push(`${chapter.file}: Bild fehlt: ${path}`);
        }
      } else if (!existsSync(target)) {
        problems.push(`${chapter.file}: toter Verweis: ${path}`);
      } else if (anchor !== undefined) {
        const headings = [...readFileSync(target, 'utf8').matchAll(/^#+ (.+?)\r?$/gm)];
        if (!headings.some((h) => slug(h[1] ?? '') === anchor)) {
          problems.push(`${chapter.file}: toter Anker: ${path}#${anchor}`);
        }
      }
    }
  }
  return problems;
}

describe('Handbuch', () => {
  const german = readManual('de');
  const english = readManual('en');

  it('nennt jede Menü-ID mit Beschriftung und jede fertige Funktion', () => {
    const features = finishedFeatures().filter((f) => !DeveloperFeatures.includes(f));
    expect(features.length).toBeGreaterThan(40);
    expect(missingCoverage(german, menuEntries('de'), features)).toEqual([]);
  });

  it('nennt jedes Tastenkürzel, deutsch und englisch', () => {
    expect(missingShortcuts(german, 'de')).toEqual([]);
    expect(missingShortcuts(english, 'en')).toEqual([]);
  });

  it('hat keine toten Verweise und außer den angekündigten keine fehlenden Bilder', () => {
    expect(brokenLinks([...german, ...english], PendingImages)).toEqual([]);
    const text = german.map((chapter) => chapter.body).join('\n');
    expect(PendingImages.filter((name) => !text.includes(`/bilder/${name}.png`))).toEqual([]);
  });

  it('enthält weder HTML noch interne Bezeichnungen', () => {
    for (const chapter of [...german, ...english]) {
      const prose = chapter.body.replace(/`[^`]*`/g, '');
      expect(prose, chapter.file).not.toMatch(/<[a-zA-Z!/]/);
      expect(chapter.body, chapter.file).not.toMatch(/\bADR\b|Meilenstein|\.tsx?\b/);
    }
  });

  it('Gegenprobe: erfundene IDs, Funktionen, Verweise und Bilder fallen auf', () => {
    const menu = new Map([...menuEntries('de'), ['file.invented', 'Erfunden']]);
    expect(missingCoverage(german, menu, [])).toContain('Menü-ID file.invented fehlt');
    const chapter: Chapter = {
      file: join(manualDir, 'de/x.md'),
      menu: ['edit.invented'],
      features: [],
      body: '[a](fehlt.md) [b](01-einstieg.md#nirgends) ![c](../bilder/fehlt.png)',
    };
    expect(missingCoverage([chapter], new Map(), ['Neu'])).toHaveLength(2);
    expect(brokenLinks([chapter], [])).toHaveLength(3);
    expect(missingShortcuts([], 'de').length).toBeGreaterThan(30);
  });
});
