/**
 * Abnahme M10, Fehlerfälle F30–F32 (docs/plans/M10.md): Übersetzung, eigene Regel, Ausnahme.
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  listTextUsages,
  updateDevice,
  updatePage,
  updateSettings,
  updateSymbolInstance,
  deleteObjects,
} from '../../../src/index';
import type { Plant } from '../../fixtures/m10/rules/plant';
import { add, evaluate, firstObject, runCase } from './support';

/** Zielsprache `en`; jeder Text des Projekts bekommt einen Eintrag, auch feste Vorlagentexte. */
function translateEverything(p: Plant): void {
  p.run(updateSettings({ languages: { source: 'de', targets: ['en'] } }));
  const sources = new Set(listTextUsages(p.state).map((u) => u.source));
  for (const module of p.state.plcModules.values()) sources.add(module.typeLabel);
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect);
    if (typeof value !== 'object' || value === null) return;
    const o = value as { readonly kind?: unknown; readonly content?: unknown };
    if (o.kind === 'text' && typeof o.content === 'string') sources.add(o.content);
    Object.values(o).forEach(collect);
  };
  for (const template of p.state.titleBlockTemplates.values()) collect(template);
  [...sources]
    .filter((s) => s.trim() !== '')
    .forEach((source, i) => {
      add(p, 'translation', {
        id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        scope: 'all',
        source,
        texts: { en: `en ${source}` },
      });
    });
}

const RuleId = '00000000-0000-4000-9000-000000000001';
const addMotorRule = (p: Plant): void => {
  add(p, 'customRule', {
    id: RuleId,
    name: 'Motor ohne Funktionstext',
    enabled: true,
    severity: 'error',
    object: 'device',
    combine: 'all',
    conditions: [
      { field: 'functionKind', propertyKey: '', operator: 'equals', value: 'motor' },
      { field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' },
    ],
    message: '{designation}: Funktionstext fehlt',
  });
};

describe('Fehlerkatalog M10: Übersetzung, eigene Regel, Ausnahme', () => {
  it('F30 page.translationMissing: ein Seitentitel ohne Eintrag', () => {
    const r = runCase({
      code: 'page.translationMissing',
      severity: 'info',
      prepare: translateEverything,
      act: (p) => {
        p.run(updatePage(p.id('page3'), { title: 'Steuerung Abluft' }));
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'page', pageId: r.plant.id('page3') });
  });

  it('F31 custom.rule: Motor ohne Funktionstext, Schwere Fehler', () => {
    const r = runCase({
      code: 'custom.rule',
      severity: 'error',
      prepare: addMotorRule,
      act: (p) => {
        p.run(updateDevice(p.id('dev:M1'), { description: '' }));
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'device', deviceId: r.plant.id('dev:M1') });
    expect(r.message.customRule).toEqual({
      ruleId: RuleId,
      name: 'Motor ohne Funktionstext',
      text: '-M1: Funktionstext fehlt',
    });
  });

  it('F32 Ausnahme: ausgenommen, nach Umbenennen des Anschlusses wieder warning', () => {
    const exceptionId = '00000000-0000-4000-a000-000000000001';
    const r = runCase({
      code: 'connection.open',
      severity: 'warning',
      act: (p) => {
        p.run(deleteObjects([p.id('w.A2-N')]));
      },
    });
    const { plant, message } = r;
    add(plant, 'ruleException', {
      id: exceptionId,
      key: message.key,
      code: message.code,
      params: canonicalJson(message.params),
      reason: 'Reserve, bewusst offen',
      author: 'Anna Beispiel',
      createdOn: '2026-12-23',
    });

    const excepted = evaluate(plant);
    expect(excepted.report.messages.filter((m) => m.code === 'connection.open')).toEqual([]);
    expect(excepted.excepted).toEqual([{ message, exceptionId }]);
    expect(excepted.changedExceptionIds).toEqual([]);
    expect(excepted.unusedExceptionIds).toEqual([]);

    plant.run(updateSymbolInstance(plant.id('K1.coil'), { connectionNames: { c2: 'A3' } }));

    const again = evaluate(plant);
    const open = again.report.messages.filter((m) => m.code === 'connection.open');
    expect(open.map((m) => m.severity)).toEqual(['warning']);
    expect(open[0]?.key).toBe(message.key);
    expect(again.excepted).toEqual([]);
    expect(again.changedExceptionIds).toEqual([exceptionId]);
    const t = firstObject({ ...r, message: open[0] ?? message });
    expect(t.objectId).toBe(plant.id('K1.coil'));
    expect(t.connectionId).toBe('c2');
  });
});
