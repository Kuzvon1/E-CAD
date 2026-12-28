/**
 * M11-Gesamtabnahme: feindliche und kaputte Makrodateien (zufällig verfälschte Fixture) und Einfügen in ein
 * Projekt mit belegten Kennzeichen, anderer Struktur und Umlauten.
 */
import { describe, expect, it } from 'vitest';
import {
  createDocumentState,
  createStructureNode,
  createPage,
  evaluateRules,
  computeConnectivity,
  createDeviceDesignationFormatter,
  insertMacro,
  planMacroInsert,
  toDocumentSnapshot,
  validateMacroFile,
  type DocumentState,
} from '../../../src/index';
import { createRng, type Rng } from '../../../src/test-support/index';
import { def, must } from '../../helpers';
import fixtureText from '../../fixtures/m11/macros/motorabgang.ecadmacro.json?raw';
import { insert, motorMacro, netsOf, optionsFor, targetProject } from '../../macro/helpers';
import { buildFeeder } from '../../macro/motorFeeder';

type Json = unknown;

const clone = (value: Json): Json => JSON.parse(JSON.stringify(value ?? null)) as Json;

/** Alle Stellen (Behälter, Schlüssel) eines JSON-Baums. */
function slots(value: Json, out: [Record<string, Json>, string][] = []) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const record = value as Record<string, Json>;
      out.push([record, key]);
      slots(record[key], out);
    }
  }
  return out;
}

function mutate(rng: Rng, file: Json): void {
  const all = slots(file);
  for (let n = rng.int(1, 3); n > 0; n--) {
    const [record, key] = rng.pick(all);
    const other = rng.pick(all);
    switch (rng.int(0, 5)) {
      case 0:
        Reflect.deleteProperty(record, key);
        break;
      case 1:
        record[key] = rng.pick<Json>([
          null,
          0,
          -1,
          1e308,
          0.5,
          '',
          'x'.repeat(5000),
          [],
          {},
          true,
          '{{nix}}',
          '__proto__',
          'constructor',
          '\u0000\ud800',
        ]);
        break;
      case 2:
        // Wert einer anderen Stelle: fremde IDs, falsche Typen am falschen Ort
        record[key] = clone(other[0][other[1]]);
        break;
      case 3:
        if (Array.isArray(record[key])) {
          const list = record[key] as Json[];
          if (list.length > 0) list.push(clone(rng.pick(list)));
        } else record[key] = String(record[key]);
        break;
      case 4:
        if (Array.isArray(record[key])) (record[key] as Json[]).reverse();
        else if (typeof record[key] === 'number') record[key] = -1000 * record[key];
        break;
      default:
        record[rng.pick(['constructor', 'toString', 'hasOwnProperty', 'extra'])] = 1;
    }
  }
}

const load = (state: DocumentState) => createDocumentState(toDocumentSnapshot(state, 'p', 0));

describe('M11 Gesamtabnahme: verfälschte Makrodateien', () => {
  it('1 500 Verfälschungen: nie eine Ausnahme; was angenommen wird, ergibt ein ladbares Projekt', () => {
    let accepted = 0;
    let inserted = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const rng = createRng(120_000 + seed);
      const source = JSON.parse(fixtureText) as Json;
      mutate(rng, source);
      // Nur, was wirklich in einer JSON-Datei stehen kann
      const file = JSON.parse(JSON.stringify(source)) as Json;
      const label = `Saat ${String(seed)}`;
      const checked = validateMacroFile(file, {
        unknownFields: rng.bool(0.5) ? 'reject' : 'strip',
      });
      if (!checked.ok) continue;
      accepted++;
      const macro = checked.value.file.macro;
      const target = targetProject();
      const options = optionsFor(target, macro, 0, {
        plcTargets: {},
      });
      planMacroInsert(target.editor.getState(), macro, options);
      const before = target.editor.getState();
      const result = target.editor.execute(insertMacro(macro, options));
      if (!result.ok) {
        expect(target.editor.getState(), label).toBe(before);
        continue;
      }
      inserted++;
      expect(load(target.editor.getState()).ok, label).toBe(true);
      must(target.editor.undo());
      expect(toDocumentSnapshot(target.editor.getState(), 'p', 0), label).toEqual(
        toDocumentSnapshot(before, 'p', 0),
      );
    }
    expect(accepted).toBeGreaterThan(100);
    expect(inserted).toBeGreaterThan(100);
  });

  it('kein Objekt-Prototyp wird verändert', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const text = fixtureText.replace('"macro": {', `"macro": { "${key}": { "polluted": 1 },`);
      expect(validateMacroFile(JSON.parse(text), { unknownFields: 'strip' }).ok).toBeDefined();
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    }
  });
});

describe('M11 Gesamtabnahme: Einfügen in ein belegtes Projekt mit =/+ und Umlauten', () => {
  const findings = (state: DocumentState) =>
    evaluateRules({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    }).report.messages;

  it('viermal auf zwei Strukturen: eindeutige Kennzeichen, Netze, Undo/Redo, laden, Regeln', () => {
    const target = targetProject(8);
    const { editor } = target;
    const node = (aspect: 'function' | 'location', code: string) => {
      must(
        editor.execute(
          createStructureNode({
            aspect,
            code,
            parentId: null,
            description: 'Förderer – Übergabe ß',
          }),
        ),
      );
      return def([...editor.getState().structureNodes.values()].find((n) => n.code === code)).id;
    };
    const fn = node('function', 'FOERDER');
    const loc = node('location', 'SCHRANK1');
    must(
      editor.execute(
        createPage({
          title: 'Übergabe',
          kind: 'schematic',
          functionNodeId: fn,
          locationNodeId: loc,
        }),
      ),
    );
    const structured = def(
      [...editor.getState().pages.values()].find((p) => p.title === 'Übergabe'),
    ).id;
    const macro = motorMacro();
    const start = toDocumentSnapshot(editor.getState(), 'p', 0);

    insert(target, macro, 0);
    insert(target, macro, 1);
    insert(target, macro, 0, { targetPageId: structured });
    insert(target, macro, 1, { targetPageId: structured });
    const state = editor.getState();

    const format = createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    );
    const names = [...state.devices.values()].map((d) => format(d, { mode: 'full' }));
    expect(new Set(names).size).toBe(names.length);
    // Je Einfügen -Q, -K, -F, -M, -W und das lose SPS-Gerät -A; die Leiste -X1 je Struktur einmal
    expect(names.filter((n) => n.startsWith('=FOERDER+SCHRANK1')).length).toBeGreaterThanOrEqual(
      12,
    );
    expect(state.cables.size).toBe(4);
    for (const cable of state.cables.values()) {
      const cores = state.getCableCoreIds(cable.id);
      expect(cores).toHaveLength(4);
      for (const core of cores) expect(state.getCoreWireIds(core)).toHaveLength(1);
    }
    const continuationNames = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'continuation' ? [o.name] : [],
    );
    expect(continuationNames.filter((n) => n === '24V')).toHaveLength(4);
    for (const rm of ['RM', 'RM.2', 'RM.3', 'RM.4']) {
      expect(continuationNames.filter((n) => n === rm)).toHaveLength(2);
    }
    // Nur die Sammelnetze L1, L2, L3, N, PE und 24V sind gemeinsam: 22 eigene Netze je Abgang
    const source = netsOf(buildFeeder().editor.getState()).length;
    expect(netsOf(state).length).toBe(4 * source - 3 * 6);

    // Regelprüfung: keine Fehlerart, die der Ausschnitt selbst nicht hat
    const known = new Set(
      findings(buildFeeder().editor.getState())
        .filter((f) => f.severity === 'error')
        .map((f) => f.code),
    );
    expect(findings(state).filter((f) => f.severity === 'error' && !known.has(f.code))).toEqual([]);

    expect(load(state).ok).toBe(true);
    const end = toDocumentSnapshot(state, 'p', 0);
    for (let i = 0; i < 4; i++) must(editor.undo());
    expect(toDocumentSnapshot(editor.getState(), 'p', 0)).toEqual(start);
    for (let i = 0; i < 4; i++) must(editor.redo());
    expect(toDocumentSnapshot(editor.getState(), 'p', 0)).toEqual(end);
  });
});
