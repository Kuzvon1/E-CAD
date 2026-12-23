/**
 * Seitenliste gegen das gezeichnete Bild (M10, Review W1 und W2): Für viele einzelne Änderungen wird jede Seite
 * vorher und nachher gezeichnet (Druck). Jede Seite mit anderem Bild steht in der Seitenliste, und keine Seite mit
 * gleichem Bild steht darin, außer ihre eigenen Daten (Seite oder Seitenobjekte) sind geändert.
 *
 * Bewusste Grenze (ADR 0060): „Blatt x von y“ zählt nicht, deshalb zeichnet der Test mit fester Blattzahl.
 */
import { describe, expect, it } from 'vitest';
import {
  EntityKinds,
  canonicalEquals,
  compareStates,
  toDocumentSnapshot,
  type DocumentSnapshot,
  type DocumentState,
  type ProjectInfo,
} from '@ecad/core';
import {
  buildEveryKindDocument,
  buildGoldenCabinetDocument,
  buildGoldenCrossReferenceDocument,
  createRng,
} from '@ecad/core/test-support';
import { createDocumentState } from '@ecad/core';
import { buildPageDisplayList, displayListToJson } from '../src/index';
import { projectInfo } from './helpers';

type Rec = Record<string, unknown>;

/** Listen des Schnappschusses (alles außer Einstellungen und Sitzungsdaten). */
const listKeys = (s: DocumentSnapshot): (keyof DocumentSnapshot)[] =>
  (Object.keys(s) as (keyof DocumentSnapshot)[]).filter(
    (k) => Array.isArray(s[k]) && k !== 'revisions' && k !== 'ruleExceptions',
  );

function stateOrNull(snapshot: DocumentSnapshot): DocumentState | null {
  const result = createDocumentState(snapshot);
  return result.ok ? result.value : null;
}

function draw(state: DocumentState, pageId: string, info: ProjectInfo): string {
  return displayListToJson(
    buildPageDisplayList(pageId, {
      state,
      projectInfo: info,
      // Feste Texte mit `labelKey` werden übersetzt, ihr Schlüssel gehört also zum Bild.
      translate: (key) => `t:${key}`,
      language: 'de',
      purpose: 'print',
      pageNumbering: { index: 1, count: 1 },
    }),
  );
}

interface Base {
  readonly name: string;
  readonly snapshot: DocumentSnapshot;
  readonly state: DocumentState;
  readonly images: ReadonlyMap<string, string>;
}

function baseOf(name: string, snapshot: DocumentSnapshot): Base {
  const state = stateOrNull(snapshot);
  if (state === null) throw new Error(`Grundlage ${name} ungültig`);
  const images = new Map([...state.pages.keys()].map((id) => [id, draw(state, id, projectInfo)]));
  return { name, snapshot, state, images };
}

const cabinet = baseOf('Schaltschrank', buildGoldenCabinetDocument());
const bases = [
  cabinet,
  baseOf('Querverweise', buildGoldenCrossReferenceDocument()),
  baseOf('alle Arten', buildEveryKindDocument()),
];

const pageData = (state: DocumentState, pageId: string): unknown => [
  state.pages.get(pageId),
  state.getPageObjectIds(pageId).map((id) => state.pageObjects.get(id)),
];

/** Abweichungen zwischen Seitenliste und Bild; `null`, wenn der neue Stand ungültig ist. */
function mismatches(
  base: Base,
  snapshot: DocumentSnapshot,
  info: ProjectInfo = projectInfo,
): string[] | null {
  const after = stateOrNull(snapshot);
  if (after === null) return null;
  const result = compareStates(base.state, after, { before: projectInfo, after: info });
  const listed = new Map(result.pages.map((p) => [p.pageId, p]));
  const out: string[] = [];
  for (const [pageId, image] of base.images) {
    if (!after.pages.has(pageId)) continue;
    const entry = listed.get(pageId);
    const differs = draw(after, pageId, info) !== image;
    const number = `Seite ${String(after.pages.get(pageId)?.number)}`;
    if (differs && entry === undefined) out.push(`${number} fehlt`);
    if (!differs && entry !== undefined) {
      const data = !canonicalEquals(pageData(base.state, pageId), pageData(after, pageId));
      if (entry.change === 'derived' || !data) out.push(`${number} zu viel (${entry.change})`);
    }
  }
  return out;
}

/** Ändert alle Einträge einer Liste, die passen. */
function edit(
  snapshot: DocumentSnapshot,
  key: keyof DocumentSnapshot,
  change: (entity: Rec, index: number) => Rec | null,
): DocumentSnapshot {
  const list = snapshot[key] as unknown as Rec[];
  return {
    ...snapshot,
    [key]: list.flatMap((e, i) => {
      const next = change(e, i);
      return next === null ? [] : [next];
    }),
  };
}

/** Jede Entität der Liste einzeln geändert: ein Fall je Entität. */
function each(
  base: Base,
  key: keyof DocumentSnapshot,
  change: (entity: Rec) => Rec | null,
): string[] {
  const list = base.snapshot[key] as unknown as Rec[];
  const out: string[] = [];
  list.forEach((entity, index) => {
    const next = change(entity);
    if (next === null || canonicalEquals(next, entity)) return;
    const found = mismatches(
      base,
      edit(base.snapshot, key, (e, i) => (i === index ? next : e)),
    );
    if (found !== null && found.length > 0) {
      out.push(`${key} #${String(index)}: ${found.join(', ')}`);
    }
  });
  return out;
}

const suffix = (field: string) => (e: Rec) => ({ ...e, [field]: `${String(e[field])}x` });

/** Projektsymbol mit anderer Grafik (z. B. nach Abgleich mit der Bibliothek). */
const redrawn = (e: Rec): Rec => {
  const definition = e['definition'] as Rec;
  return {
    ...e,
    definition: {
      ...definition,
      graphics: [
        ...(definition['graphics'] as unknown[]),
        {
          kind: 'line',
          start: { x: 0, y: 0 },
          end: { x: 400, y: 400 },
          stroke: { width: null, lineType: null },
        },
      ],
    },
  };
};

describe('Seitenliste entspricht dem gezeichneten Bild', () => {
  const targeted: readonly [string, () => string[]][] = [
    ['Symbolgrafik', () => bases.flatMap((b) => each(b, 'projectSymbols', redrawn))],
    ['Betriebsmittel umbenannt', () => each(cabinet, 'devices', suffix('productCode'))],
    ['Funktionstext', () => each(cabinet, 'devices', suffix('description'))],
    [
      'Artikelmaße',
      () =>
        each(cabinet, 'articles', (a) => ({
          ...a,
          dimensions: { width: 9_000, height: 9_000, depth: 9_000 },
        })),
    ],
    ['Artikelzuordnung entfernt', () => each(cabinet, 'articleAssignments', () => null)],
    [
      'Klemmenfolge',
      () =>
        each(cabinet, 'stripEntries', (e) => ({
          ...e,
          sortIndex: (e['sortIndex'] as number) + 25,
        })),
    ],
    ['Klemmenname', () => each(cabinet, 'stripEntries', suffix('name'))],
    ['Kabeltyp', () => each(cabinet, 'cableTypes', suffix('name'))],
    [
      'Layer Farbe',
      () => bases.flatMap((b) => each(b, 'layers', (l) => ({ ...l, color: '#123456' }))),
    ],
    [
      'Layer Druck',
      () => bases.flatMap((b) => each(b, 'layers', (l) => ({ ...l, printable: !l['printable'] }))),
    ],
    [
      'Layer Breite und Linienart',
      () =>
        bases.flatMap((b) => [
          ...each(b, 'layers', (l) => ({ ...l, lineWidth: (l['lineWidth'] as number) + 40 })),
          ...each(b, 'layers', (l) => ({ ...l, lineType: 'dotted' })),
        ]),
    ],
    ['SPS-Kanal', () => each(cabinet, 'plcChannels', suffix('tagName'))],
    ['Potenzial', () => each(cabinet, 'potentials', suffix('name'))],
    ['Strukturknoten', () => each(cabinet, 'structureNodes', suffix('code'))],
    ['Schrank', () => each(cabinet, 'cabinets', suffix('name'))],
    ['Schiene', () => each(cabinet, 'cabinetRails', suffix('name'))],
  ];

  it.each(targeted)('%s', (_, run) => {
    expect(run()).toEqual([]);
  });

  it.each([
    ['Name', { ...projectInfo, name: 'Anderer Name' }],
    ['Beschreibung', { ...projectInfo, description: 'Andere Beschreibung' }],
    ['unverändert', projectInfo],
  ])('Projektangaben: %s', (_, info) => {
    for (const base of bases) expect(mismatches(base, base.snapshot, info)).toEqual([]);
  });

  it('Projekteigenschaften', () => {
    for (const key of ['customer', 'company', 'unbenutzt']) {
      const properties = [
        ...cabinet.snapshot.properties.filter((p) => p.key !== key),
        { key, value: 'Neu' },
      ];
      expect(mismatches(cabinet, { ...cabinet.snapshot, properties }), key).toEqual([]);
    }
  });

  it('Einstellungen', () => {
    const s = cabinet.snapshot.settings;
    const variants: Partial<DocumentSnapshot['settings']>[] = [
      { designationStyle: 'dotSeparated' },
      { designation: { ...s.designation, displayMode: 'full' } },
      { designation: { ...s.designation, displayMode: 'productOnly' } },
      { designation: { ...s.designation, autoAssignOnPlace: false } },
      { wires: { ...s.wires, showWireNumbers: !s.wires.showWireNumbers } },
      { plc: { addressStyle: 'iec' } },
      { gridSize: 500 },
      { ruleCheck: { ...s.ruleCheck, minTextHeight: 100 } },
    ];
    for (const variant of variants) {
      const settings = { ...s, ...variant };
      expect(
        mismatches(cabinet, { ...cabinet.snapshot, settings }),
        JSON.stringify(variant).slice(0, 80),
      ).toEqual([]);
    }
  });

  it('Zufällige Einzeländerungen an jeder Art', () => {
    const problems: string[] = [];
    let cases = 0;
    for (const base of bases) {
      const snapshot = toDocumentSnapshot(base.state, '', 0);
      for (let seed = 0; seed < 250; seed++) {
        const rng = createRng(seed);
        const keys = listKeys(snapshot).filter((k) => (snapshot[k] as unknown[]).length > 0);
        const key = rng.pick(keys);
        const list = snapshot[key] as unknown as Rec[];
        const index = rng.int(0, list.length - 1);
        const next = rng.int(0, 7) === 0 ? null : mutate(list[index] ?? {}, rng);
        const found = mismatches(
          base,
          edit(snapshot, key, (e, i) => (i === index ? next : e)),
        );
        if (found === null) continue;
        cases++;
        if (found.length > 0) {
          problems.push(
            `${base.name} seed ${String(seed)} ${key}: ${found.join(', ')} ${JSON.stringify(diffPath(list[index], next))}`,
          );
        }
      }
    }
    expect(cases).toBeGreaterThan(300);
    expect(problems).toEqual([]);
  }, 60_000);
});

/** Ändert genau einen Wert irgendwo in der Entität (Kennungen und Arten bleiben). */
function mutate(entity: Rec, rng: ReturnType<typeof createRng>): Rec {
  const leaves: (readonly (string | number)[])[] = [];
  const walk = (value: unknown, path: readonly (string | number)[]): void => {
    if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
      return;
    }
    const last = String(path.at(-1));
    if (last === 'id' || last === 'kind' || last === 'type' || last.endsWith('Id')) return;
    if (value !== null) leaves.push(path);
  };
  walk(entity, []);
  const copy = structuredClone(entity);
  if (leaves.length === 0) return copy;
  const path = rng.pick(leaves);
  let target = copy as Record<string | number, unknown>;
  for (const part of path.slice(0, -1)) target = target[part] as Record<string | number, unknown>;
  const leaf = path.at(-1) ?? '';
  const value = target[leaf];
  if (typeof value === 'boolean') target[leaf] = !value;
  else if (typeof value === 'number') target[leaf] = value + rng.pick([100, 400, 1_000]);
  else if (typeof value === 'string') {
    target[leaf] = value.startsWith('#') ? '#654321' : `${value}x`;
  }
  return copy;
}

it('die Testgrundlagen decken jede Art mit gezeichnetem Bild ab', () => {
  expect(EntityKinds.length).toBeGreaterThan(30);
  expect(cabinet.snapshot.cabinetPlacements.length).toBeGreaterThan(10);
});

function diffPath(a: unknown, b: unknown, path = ''): string {
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].map((k) => diffPath((a as Rec)[k], (b as Rec)[k], `${path}.${k}`)).join('');
  }
  return a === b ? '' : `${path}: ${String(a)} -> ${String(b)}; `;
}
