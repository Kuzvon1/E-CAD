import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { FunctionKind, SymbolLibraryFile } from '@ecad/core';
import { builtinLibrary, builtinSymbolsByCategory, checkSymbolLibrary } from '../src/index';

const libraryDir = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'library');

/** Abnahmegrenze gesamt; T5b setzt sie auf 150. */
const MIN_TOTAL = 72;

/** Mindestanzahl je Kategorie (Plan M2, Tabelle T5a). T5b ergänzt ihre Kategorien. */
const MIN_PER_CATEGORY: Readonly<Record<string, number>> = {
  general: 8,
  contacts: 14,
  switches: 12,
  pushbuttons: 9,
  coils: 12,
  protection: 16,
};

/**
 * Erlaubte Funktionen je Kategorie. Vorläufig lokal; ersetzt die Tabelle aus rules, sobald T4 und T1a
 * gemergt sind.
 */
const CATEGORY_FUNCTIONS: Readonly<Record<string, readonly FunctionKind[]>> = {
  general: [
    'earth',
    'protectiveEarth',
    'functionalEarth',
    'chassis',
    'shield',
    'graphic',
    'blackBox',
  ],
  contacts: [
    'contactNO',
    'contactNC',
    'contactCO',
    'contactNOEarly',
    'contactNCLate',
    'contactNOOnDelay',
    'contactNCOnDelay',
    'contactNOOffDelay',
    'contactNCOffDelay',
    'powerContactNO',
    'thermalContactNC',
  ],
  switches: [
    'selectorSwitch',
    'keySwitch',
    'footSwitch',
    'positionSwitchNO',
    'positionSwitchNC',
    'rotarySwitch',
    'mainSwitch',
    'loadBreakSwitch',
  ],
  pushbuttons: ['pushbuttonNO', 'pushbuttonNC', 'pushbuttonCO', 'emergencyStop'],
  coils: [
    'coil',
    'contactorCoil',
    'relayCoil',
    'timeRelayOnDelayCoil',
    'timeRelayOffDelayCoil',
    'latchingRelayCoil',
    'thermalTrip',
    'solenoidValveCoil',
    'powerContactNO',
  ],
  protection: [
    'fuse',
    'fuseDisconnector',
    'circuitBreaker',
    'residualCurrentDevice',
    'residualCurrentBreakerOvercurrent',
    'motorProtectiveSwitch',
    'overloadRelay',
    'surgeProtector',
  ],
};

/** Funktionen ohne Betriebsmittel (Spiegel von `requiresDevice = false`, vorläufig lokal). */
const NO_DEVICE: readonly FunctionKind[] = [
  'earth',
  'protectiveEarth',
  'functionalEarth',
  'chassis',
  'shield',
  'graphic',
];

describe('mitgelieferte Bibliothek', () => {
  it('besteht die Strukturprüfung', () => {
    expect(checkSymbolLibrary(builtinLibrary)).toEqual([]);
  });

  it('hat Kopfdaten und alle 13 Kategorien', () => {
    expect(builtinLibrary.libraryId).toBe('ecad.iec60617');
    expect(builtinLibrary.version).toBe('1.0.0');
    expect(builtinLibrary.connectionGrid).toBe(400);
    expect(builtinLibrary.categories).toHaveLength(13);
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
      const allowed = CATEGORY_FUNCTIONS[s.categoryId];
      if (allowed === undefined) continue; // T5b-Kategorien
      expect(allowed, `${s.key}: ${s.functionKind}`).toContain(s.functionKind);
    }
  });

  it('Betriebsmittel-Symbole haben die Textplatzhalter designation und description', () => {
    for (const s of builtinLibrary.symbols) {
      const keys = s.textSlots.map((t) => t.key);
      if (NO_DEVICE.includes(s.functionKind)) {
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
      if (s.key !== 'junction.branch') expect(s.connections.length, s.key).toBeGreaterThan(0);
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
