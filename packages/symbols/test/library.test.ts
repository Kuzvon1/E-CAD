import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FunctionDefinitions, resolveContactKind } from '@ecad/core';
import type { FunctionCategory, SymbolLibraryFile } from '@ecad/core';
import {
  builtinLibrary,
  builtinSymbolsByCategory,
  checkSymbolLibrary,
  createSymbolCatalog,
} from '../src/index';

const libraryDir = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'library');

/** Abnahmegrenze gesamt (Plan M2: mindestens 150 Symbole). */
const MIN_TOTAL = 150;

/** Mindestanzahl je Kategorie (Plan M2, Tabelle der Kategorien und des Mindestumfangs). */
const MIN_PER_CATEGORY: Readonly<Record<string, number>> = {
  general: 8,
  contacts: 14,
  switches: 12,
  pushbuttons: 9,
  coils: 12,
  protection: 16,
  motors: 9,
  transformers: 9,
  terminals: 8,
  signaling: 10,
  sensors: 16,
  plc: 12,
  passive: 10,
  'single-line': 27,
};

/**
 * Erlaubte Funktionskategorien (Tabelle `FunctionDefinitions` aus @ecad/core) je Bibliothekskategorie.
 * Positionsschalter (Kategorie switches) zählen funktional zur Sensorik, Leistungskontakte im
 * Ordner coils zu den Kontakten.
 */
const CATEGORY_FUNCTION_CATEGORIES: Readonly<Record<string, readonly FunctionCategory[]>> = {
  general: ['potential', 'other'],
  contacts: ['contact'],
  switches: ['manualSwitch', 'sensor'],
  pushbuttons: ['manualSwitch'],
  coils: ['actuator', 'contact'],
  protection: ['protection'],
  motors: ['machine'],
  transformers: ['transformer'],
  terminals: ['terminal'],
  signaling: ['signaling'],
  sensors: ['sensor'],
  plc: ['plc'],
  passive: ['passive'],
  // Jedes einpolige Symbol trägt die Hauptfunktion seines Betriebsmittels (je Symbol: singleLine.test.ts).
  'single-line': [
    'other',
    'actuator',
    'manualSwitch',
    'protection',
    'machine',
    'transformer',
    'terminal',
    'signaling',
  ],
};

describe('mitgelieferte Bibliothek', () => {
  it('besteht die Strukturprüfung', () => {
    expect(checkSymbolLibrary(builtinLibrary)).toEqual([]);
  });

  it('hat Kopfdaten und alle 14 Kategorien', () => {
    expect(builtinLibrary.libraryId).toBe('ecad.iec60617');
    expect(builtinLibrary.version).toBe('1.2.0');
    expect(builtinLibrary.connectionGrid).toBe(400);
    expect(builtinLibrary.categories).toHaveLength(14);
  });

  it('zählt Symbole je Kategorie und gesamt', () => {
    const counts = Object.fromEntries(
      Object.entries(builtinSymbolsByCategory).map(([k, v]) => [k, v.length]),
    );
    // Zur Sichtkontrolle im Testprotokoll.
    console.info(`Symbole gesamt: ${builtinLibrary.symbols.length}`, counts); // eslint-disable-line no-console
    expect(builtinLibrary.symbols.length).toBeGreaterThanOrEqual(MIN_TOTAL);
    for (const [cat, min] of Object.entries(MIN_PER_CATEGORY)) {
      expect(counts[cat] ?? 0, cat).toBeGreaterThanOrEqual(min);
    }
  });

  it('Dateien: Name = Schlüssel, Ordner = Kategorie, alle Dateien eingebunden', () => {
    const inLibrary = new Set(builtinLibrary.symbols.map((s) => `${s.categoryId}/${s.key}`));
    const onDisk = new Set<string>();
    for (const cat of builtinLibrary.categories) {
      const dir = join(libraryDir, cat.id);
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.symbol.json'))) {
        const raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
          key: string;
          categoryId: string;
        };
        expect(f, `${cat.id}/${f}`).toBe(`${raw.key}.symbol.json`);
        expect(raw.categoryId, `${cat.id}/${f}`).toBe(cat.id);
        onDisk.add(`${cat.id}/${raw.key}`);
      }
    }
    expect(onDisk).toEqual(inLibrary);
  });

  it('Datei mit sortierten Schlüsseln (diff-freundlich)', () => {
    const sorted = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(sorted)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
            )
          : v;
    for (const s of builtinLibrary.symbols) {
      const text = readFileSync(join(libraryDir, s.categoryId, `${s.key}.symbol.json`), 'utf8');
      expect(JSON.stringify(JSON.parse(text)), s.key).toBe(
        JSON.stringify(sorted(JSON.parse(text))),
      );
    }
  });

  it('Funktion passt zur Kategorie', () => {
    for (const s of builtinLibrary.symbols) {
      const allowed = CATEGORY_FUNCTION_CATEGORIES[s.categoryId];
      expect(allowed, `Kategorie ${s.categoryId}`).toBeDefined();
      const functionCategory = FunctionDefinitions[s.functionKind].category;
      expect(allowed, `${s.key}: ${s.functionKind} (${functionCategory})`).toContain(
        functionCategory,
      );
    }
  });

  it('Betriebsmittel-Symbole haben die Textplatzhalter designation und description', () => {
    for (const s of builtinLibrary.symbols) {
      const keys = s.textSlots.map((t) => t.key);
      if (!FunctionDefinitions[s.functionKind].requiresDevice) {
        expect(keys, s.key).toEqual([]);
      } else {
        expect(keys, s.key).toContain('designation');
        expect(keys, s.key).toContain('description');
      }
    }
  });

  it('Anschlüsse liegen auf dem 4-mm-Raster und jedes Gerätesymbol hat mindestens einen', () => {
    for (const s of builtinLibrary.symbols) {
      for (const c of s.connections) {
        expect(c.position.x % 400 === 0, `${s.key}/${c.id}`).toBe(true);
        expect(c.position.y % 400 === 0, `${s.key}/${c.id}`).toBe(true);
      }
      expect(s.connections.length, s.key).toBeGreaterThan(0);
    }
  });

  it('Grafik liegt im 0,5-mm-Raster (Texte ausgenommen)', () => {
    for (const s of builtinLibrary.symbols) {
      const nums: number[] = [];
      for (const g of s.graphics) {
        if (g.kind === 'line') nums.push(g.start.x, g.start.y, g.end.x, g.end.y);
        else if (g.kind === 'polyline') g.points.forEach((p) => nums.push(p.x, p.y));
        else if (g.kind === 'rectangle') nums.push(g.origin.x, g.origin.y, g.width, g.height);
        else if (g.kind === 'circle' || g.kind === 'arc')
          nums.push(g.center.x, g.center.y, g.radius);
      }
      for (const n of nums) expect(n % 50 === 0, `${s.key}: ${n}`).toBe(true);
    }
  });

  it('Suchbegriffe, Namen und Schlüssel sind eindeutig verwendbar', () => {
    const names = builtinLibrary.symbols.map((s) => s.name.de);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('Katalogsuche über die Bibliothek', () => {
  const catalog = createSymbolCatalog();
  it.each([
    ['Motor', 'motors'],
    ['Klemme', 'terminals'],
    ['Näherungsschalter', 'sensors'],
    ['Digitaleingang', 'plc'],
  ])('findet %s in %s', (query, category) => {
    const hits = catalog.search(query, { language: 'de' });
    const cats = hits.map((h) => catalog.getSymbol(h.libraryId, h.key)?.categoryId);
    expect(cats, query).toContain(category);
  });
});

describe('Strukturprüfung (negativ)', () => {
  const base = builtinLibrary.symbols.find((s) => s.key === 'contact.no');
  it('findet Fehler', () => {
    expect(base).toBeDefined();
    if (base === undefined) return;
    const broken: SymbolLibraryFile = {
      ...builtinLibrary,
      symbols: [
        base,
        base,
        {
          ...base,
          key: 'x.y',
          categoryId: 'nope',
          name: { de: '', en: 'x' },
          connections: base.connections.map((c) => ({ ...c, position: { x: 100, y: 0 } })),
          graphics: [],
        },
      ],
    };
    const problems = checkSymbolLibrary(broken).join('\n');
    expect(problems).toContain('Symbolschlüssel doppelt');
    expect(problems).toContain('Kategorie nope fehlt');
    expect(problems).toContain('Name de/en leer');
    expect(problems).toContain('nicht auf dem Raster');
    expect(problems).toContain('keine Grafik');
  });
});

describe('Fachprüfung T4b (Umsetzung T5d)', () => {
  it('keine Linie der Länge 0', () => {
    for (const s of builtinLibrary.symbols) {
      for (const g of s.graphics) {
        if (g.kind === 'line') {
          const zero = g.start.x === g.end.x && g.start.y === g.end.y;
          expect(zero, s.key).toBe(false);
        }
      }
    }
  });

  it('Öffner-Varianten tragen die Kontaktart NC (E1)', () => {
    for (const s of builtinLibrary.symbols) {
      if (s.key.endsWith('.nc') && FunctionDefinitions[s.functionKind].category === 'sensor') {
        expect(resolveContactKind(s), s.key).toBe('NC');
      }
      if (s.key.endsWith('.no') && FunctionDefinitions[s.functionKind].category === 'sensor') {
        expect(resolveContactKind(s), s.key).toBe('NO');
      }
    }
  });

  it('SPS-Kanäle zählen ab 1 (A6)', () => {
    const di8 = builtinLibrary.symbols.find((s) => s.key === 'plc.di.8');
    expect(di8?.connections.map((c) => c.defaultName)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
    ]);
  });

  it('Polarität und Drehstromanschlüsse (A1, A10)', () => {
    const names = (k: string) =>
      builtinLibrary.symbols.find((s) => s.key === k)?.connections.map((c) => c.defaultName);
    expect(names('capacitor.polarized')).toEqual(['+', '-']);
    expect(names('generator.3ph')).toEqual(['U1', 'V1', 'W1']);
  });
});

describe('SPS-Relaisausgänge', () => {
  it.each(['plc.relay', 'plc.relay.co'])(
    '%s: Anschlussnamen stehen neben der Leitung, außerhalb des Kastens',
    (key) => {
      const def = builtinLibrary.symbols.find((s) => s.key === key);
      const box = def?.graphics.find((g) => g.kind === 'rectangle');
      expect(box).toBeDefined();
      if (def === undefined || box?.kind !== 'rectangle') return;
      for (const c of def.connections) {
        expect(c.nameLabel, c.id).not.toBeNull();
        const y = c.position.y + (c.nameLabel?.offset.y ?? 0);
        // Schrifthöhe 2 mm: der Text endet vor der oberen bzw. beginnt nach der unteren Kastenkante.
        if (c.direction === 'up') expect(y + 50).toBeLessThan(box.origin.y);
        else expect(y).toBeGreaterThan(box.origin.y + box.height);
        expect(c.nameLabel?.offset.x).toBeLessThan(0);
      }
    },
  );
});

describe('SPS-Relaisausgänge: Kanaltexte', () => {
  it.each(['plc.relay', 'plc.relay.co'])(
    '%s: unter dem Kasten, 1,5 mm rechts neben dem rechten unteren Anschluss',
    (key) => {
      const def = builtinLibrary.symbols.find((s) => s.key === key);
      const box = def?.graphics.find((g) => g.kind === 'rectangle');
      if (def === undefined || box?.kind !== 'rectangle') throw new Error(key);
      const down = def.connections.filter((c) => c.direction === 'down');
      const right = Math.max(...down.map((c) => c.position.x));
      const slots = def.textSlots.filter((s) => s.source.startsWith('plc.'));
      expect(slots).toHaveLength(3);
      for (const s of slots) {
        expect(s.hAlign).toBe('left');
        expect(s.position.x).toBe(right + 150);
        expect(s.position.y - s.height / 2).toBeGreaterThan(box.origin.y + box.height);
      }
    },
  );
});
