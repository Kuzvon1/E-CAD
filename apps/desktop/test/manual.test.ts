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
import { FunctionDefinitions, formatFunctionNotation, parseFunctionNotation } from '@ecad/core';
import {
  ContactCircuits,
  ContactKinds,
  FunctionKinds,
  Shortcuts,
  type Language,
} from '@ecad/core/contracts';
import { buildMenuTemplate, type MenuActions } from '../src/main/menu';
import de from '../src/shared/i18n/locales/de.json';
import en from '../src/shared/i18n/locales/en.json';
import { notationText } from '../src/renderer/articles/notationText';
import type { MenuItemConstructorOptions } from 'electron';

const root = resolve(__dirname, '../../..');
const manualDir = join(root, 'docs/handbuch');

/** Bilder, die angekündigt fehlen dürfen; seit M12 T7 keine (Bildskript `scripts/manualImages.mjs`). */
const PendingImages: readonly string[] = [];

/** Zeilen aus FEATURES.md ohne Anwendersicht. */
const DeveloperFeatures: readonly string[] = [
  'Monorepo, TS strict, Lint, Tests, lokales CI (`pnpm run ci`)',
];

/** Zeilen aus M12: Kapitel, das sie beschreibt, und ein Begriff, der dort stehen muss. */
const DeliveryFeatures: Readonly<Record<string, readonly [chapter: string, term: string]>> = {
  'Handbuch im Programm (F1, Suche, Bilder)': ['19-einstellungen-kuerzel.md', 'Handbuch'],
  'Tastaturbedienung, Bedienhilfen, Kürzelübersicht': ['19-einstellungen-kuerzel.md', 'F6'],
  'Wiederherstellung nach Absturz': ['20-installation-stoerungen.md', 'Wiederherstellen'],
  'Absturzprotokoll und Diagnosepaket (nur lokal)': [
    '20-installation-stoerungen.md',
    'Diagnosepaket',
  ],
  'Installer Windows, `.ecad` per Doppelklick': [
    '20-installation-stoerungen.md',
    '`.ecad`-Dateien öffnen sich mit',
  ],
  'Große Projekte (500 Seiten, 76 500 Objekte)': ['21-grenzen-annahmen.md', 'Große Projekte'],
  'Schienen und Kanäle in der Stückliste': ['11-schaltschrank.md', 'Stückliste'],
};

/** Zeilen aus FEATURES.md, die das Handbuch ohne den Markennamen nennt (es liegt im Produkt). */
const FeatureNames: Readonly<Record<string, string>> = {
  'Gebäudeautomation (KNX)': 'Gebäudeautomation',
};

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

/** Zeilen der Tabelle mit dieser Kopfzeile, je Zelle der Text ohne Rand. */
function tableRows(body: string, header: string): string[][] {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`| ${header} |`));
  if (start < 0) throw new Error(`Tabelle fehlt: ${header}`);
  const rows = lines.slice(start + 2);
  const end = rows.findIndex((line) => !line.startsWith('|'));
  return rows.slice(0, end < 0 ? undefined : end).map((line) =>
    line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim()),
  );
}

const codes = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');

/** Zahl der gelesenen Funktionen; Fehler werfen. */
function functionCount(notation: string): number {
  const parsed = parseFunctionNotation(notation);
  if (!parsed.ok || parsed.functions === null) throw new Error(`nicht lesbar: ${notation}`);
  return parsed.functions.length;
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
    .map((cells) => cells[1] ?? '')
    .map((name) => FeatureNames[name] ?? name);
}

const KeyNames: Readonly<Record<Language, Readonly<Record<string, string>>>> = {
  de: {
    CmdOrCtrl: 'Strg',
    Shift: 'Umschalt',
    Return: 'Eingabe',
    Delete: 'Entf',
    Escape: 'Esc',
    Space: 'Leertaste',
    PageUp: 'Bild auf',
    PageDown: 'Bild ab',
  },
  en: {
    CmdOrCtrl: 'Ctrl',
    Return: 'Enter',
    Delete: 'Del',
    Escape: 'Esc',
    PageUp: 'Page Up',
    PageDown: 'Page Down',
  },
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
    const features = finishedFeatures().filter(
      (f) => !DeveloperFeatures.includes(f) && !(f in DeliveryFeatures),
    );
    expect(features.length).toBeGreaterThan(40);
    expect(missingCoverage(german, menuEntries('de'), features)).toEqual([]);
    for (const [feature, [chapter, term]] of Object.entries(DeliveryFeatures)) {
      expect(finishedFeatures(), feature).toContain(feature);
      expect(german.find(({ file }) => file.endsWith(chapter))?.body, feature).toContain(term);
    }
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

  describe('Kurzschreibweise der Funktionen (M14)', () => {
    const chapter = (list: readonly Chapter[], name: string): string =>
      list.find(({ file }) => file.endsWith(name))?.body ?? '';
    const articles = chapter(german, '08-artikel-stueckliste.md');

    it('liest jedes Beispiel und zählt so viele Funktionen, wie dort steht', () => {
      const rows = tableRows(articles, 'Beispiel');
      expect(rows.length).toBeGreaterThan(5);
      for (const [example = '', result = ''] of rows) {
        expect(functionCount(codes(example)[0] ?? ''), example).toBe(Number.parseInt(result, 10));
      }
    });

    it('nennt alle Wörter mit richtiger Wirkung bei mehreren Polen', () => {
      const listed = new Set<string>();
      for (const [word = '', also = '', , result = ''] of tableRows(articles, 'Wort')) {
        for (const w of [...codes(word), ...codes(also)]) {
          listed.add(w);
          const poles = codes(word)[0] === 'W' ? '11/12/14 21/22/24' : '1/2 3/4';
          expect(functionCount(`${w} ${poles}`), w).toBe(result.startsWith('je Pol') ? 2 : 1);
        }
        // Beide Spalten meinen dasselbe.
        const meanings = [...codes(word), ...codes(also)].map((w) =>
          JSON.stringify(parseFunctionNotation(`${w} ${codes(word)[0] === 'W' ? '1/2/4' : '1/2'}`)),
        );
        expect(new Set(meanings).size, word).toBe(1);
      }
      // Gegenrichtung: jedes Wort, das der Schreiber benutzt, steht in der Tabelle.
      const missing = new Set<string>();
      for (const kind of FunctionKinds.filter((k) => FunctionDefinitions[k].requiresDevice)) {
        for (const contactKind of [null, ...ContactKinds]) {
          for (const circuit of contactKind === null ? [null] : ContactCircuits) {
            const poles = [contactKind === 'CO' ? ['1', '2', '4'] : ['1', '2']];
            for (const language of ['de', 'en'] as const) {
              const text = formatFunctionNotation(
                [{ kind, contactKind, circuit, poles }],
                language,
              );
              const word = text.split(' ')[0] ?? '';
              if (!word.startsWith('@') && !listed.has(word)) missing.add(word);
            }
          }
        }
      }
      expect([...missing]).toEqual([]);
    });

    it('nennt zu falschen Einträgen genau die Meldung des Programms', () => {
      const texts = de.articles.import.notation as Readonly<Record<string, string>>;
      const t = (key: string, params: Record<string, string | number>): string =>
        (texts[key.split('.').at(-1) ?? ''] ?? '').replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
          String(params[name]),
        );
      const rows = tableRows(articles, 'Falsch');
      expect(rows.length).toBeGreaterThan(2);
      for (const [wrong = '', message = ''] of rows) {
        const parsed = parseFunctionNotation(codes(wrong)[0] ?? '');
        expect(parsed.ok, wrong).toBe(false);
        if (!parsed.ok) expect(notationText(t, parsed.error)).toBe(message);
      }
    });

    it('liest auch die Importtabelle und das englische Beispiel', () => {
      const rows = tableRows(chapter(german, '12-import-export.md'), 'Hersteller');
      expect(rows.map(([, , cell = '']) => functionCount(codes(cell)[0] ?? ''))).toEqual([
        4, 2, 3, 0,
      ]);
      const example = codes(chapter(english, '01-getting-started.md')).find((c) =>
        c.startsWith('ContactorCoil'),
      );
      expect(functionCount(example ?? '')).toBe(4);
    });
  });

  it('nennt die Meldungen zu Kontakten und Artikeln so, wie das Programm sie schreibt', () => {
    const body = german.find(({ file }) => file.endsWith('13-pruefung.md'))?.body ?? '';
    const shown = tableRows(body, 'Meldung (Beispiel)').map(([m = '']) => m.replace(/[„“]/g, ''));
    const texts = de.ruleCheck.article;
    const patterns = [
      texts.contactsExceeded,
      texts.connectionNameUnknown,
      texts.contactKindMismatch,
      texts.duplicateConnectionName,
      texts.withoutFunctions,
    ].map(
      (text) =>
        new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\{\w+\}\}/g, '.+')}$`),
    );
    expect(shown).toHaveLength(patterns.length);
    for (const [i, pattern] of patterns.entries()) expect(shown[i]).toMatch(pattern);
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
