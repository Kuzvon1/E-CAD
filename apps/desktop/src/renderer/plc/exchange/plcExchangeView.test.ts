import { PlcImportModes, type PlcImportProblem } from '@ecad/core/contracts';
import { PlcImportProblemCodes } from '@ecad/io';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../../shared/i18n';
import { importRows, importSections, problemText, type Translate } from './plcExchangeView';

const translator = (language: 'de' | 'en'): Translate => {
  const i18n = createI18n(language);
  return (key, params) => i18n.t(key, params ?? {});
};

describe('Texte des Imports', () => {
  it.each(['de', 'en'] as const)(
    '%s: jeder Problemcode, Modus und Grund hat einen Text',
    (lang) => {
      const i18n = createI18n(lang);
      for (const code of PlcImportProblemCodes) {
        expect(i18n.exists(`plc.import.problems.${code}`), code).toBe(true);
      }
      for (const mode of PlcImportModes) expect(i18n.exists(`plc.import.modes.${mode}`)).toBe(true);
      for (const reason of [
        'notInProject',
        'unknownController',
        'invalidController',
        'channelInUse',
        'duplicateTerminal',
        'notAModule',
      ]) {
        expect(i18n.exists(`plc.import.reasons.${reason}`), reason).toBe(true);
      }
    },
  );

  it('kein Text behält einen Platzhalter, auch ohne Parameter', () => {
    for (const language of ['de', 'en'] as const) {
      const t = translator(language);
      for (const code of PlcImportProblemCodes) {
        expect(problemText(t, { row: null, code, params: {} })).not.toContain('{{');
      }
    }
  });

  const de = translator('de');
  const cases: readonly (readonly [PlcImportProblem, string])[] = [
    [
      { row: 5, code: 'unknownSignalType', params: { column: 'Signalart', value: 'XX' } },
      'Zeile 5: Unbekannte Signalart „XX“ (erlaubt: DI, DO, AI, AO).',
    ],
    [
      {
        row: null,
        code: 'invalidValue',
        params: { element: 'SPS1/A2', attribute: 'Rack', value: 'x' },
      },
      'Element SPS1/A2: Ungültiger Wert „x“ bei „Rack“.',
    ],
    [
      { row: null, code: 'invalidModel', params: { reason: 'tooMany', field: 'stations' } },
      'Eine Angabe ist unzulässig oder überschreitet eine Grenze: stations.',
    ],
    [
      { row: 7, code: 'contradictoryModule', params: { module: '=A1-A2', firstRow: 2 } },
      'Zeile 7: Widersprüchliche Angaben zur Baugruppe =A1-A2. (erste Angabe in Zeile 2)',
    ],
    [{ row: null, code: 'etwasNeues', params: {} }, 'Die Datei ist nicht lesbar.'],
  ];
  it.each(cases)('setzt Fundstelle und Werte ein: %j', (problem, text) => {
    expect(problemText(de, problem)).toBe(text);
  });

  it('fasst Kanäle derselben Baugruppe zusammen, Änderungen bleiben einzeln', () => {
    const channel = (label: string, reason: string | null = null) => ({
      action: 'add' as const,
      entity: 'channel' as const,
      label,
      changes: [],
      reason,
    });
    const changed = {
      ...channel('=A1-A2:3'),
      changes: [{ field: 'tagName', before: '', after: 'x' }],
    };
    const rows = importRows([
      channel('=A1-A2:0'),
      channel('=A1-A2:1'),
      channel('=A1-A2:2', 'channelInUse'),
      changed,
      channel('=A1-A3:0'),
    ]);
    expect(rows.map((r) => [r.item.label, r.channels])).toEqual([
      ['=A1-A2', ['0', '1']],
      ['=A1-A2', ['2']],
      ['=A1-A2:3', null],
      ['=A1-A3', ['0']],
    ]);
  });

  it('gliedert die Vorschau; Konflikte zählen zu „übersprungen“', () => {
    const item = (action: 'add' | 'update' | 'skip' | 'conflict' | 'missingInFile') => ({
      action,
      entity: 'channel' as const,
      label: action,
      changes: [],
      reason: null,
    });
    const sections = importSections({
      items: [item('conflict'), item('add'), item('missingInFile'), item('skip'), item('update')],
      unchangedCount: 0,
    });
    expect(sections.skipped.map((i) => i.label)).toEqual(['conflict', 'skip']);
    expect([sections.added, sections.updated, sections.missing].map((s) => s.length)).toEqual([
      1, 1, 1,
    ]);
  });
});
