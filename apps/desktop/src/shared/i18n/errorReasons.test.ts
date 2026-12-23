import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DxfImportProblems,
  DxfWarningCodes,
  LabelEntryKinds,
  LabelImportActions,
  LabelProblemCodes,
  PlcApcExportNoticeCodes,
  PlcApcImportNoticeCodes,
  PlcApcProblemCodes,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { createI18n } from './index';
import { describeError, ReasonKeys } from '../../renderer/errors';

/**
 * M9 T6: Die neuen `params.reason` entstehen zur Laufzeit; der allgemeine i18n-Test findet sie nicht.
 * Deshalb werden sie hier aus den Contracts und den Schreibern bzw. Lesern gesammelt.
 */

const packages = join(import.meta.dirname, '../../../../../packages');

function sources(directory: string): string {
  return readdirSync(join(packages, directory))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(join(packages, directory, name), 'utf8'))
    .join('\n');
}

const M9Contracts = [
  'dxf.ts',
  'projectJson.ts',
  'exchangeIpc.ts',
  'ioWorker.ts',
  'projectExport.ts',
  'labelExchange.ts',
]
  .map((name) => readFileSync(join(packages, 'core/src/contracts', name), 'utf8'))
  .join('\n');

const collect = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map((m) => m[1] ?? '');

function reasons(): Set<string> {
  const found = new Set<string>(DxfImportProblems);
  // In den Contracts stehen die Gründe in Backticks hinter „reason“ bzw. mit Format-Präfix.
  for (const r of collect(M9Contracts, /`((?:dxf|json)[A-Z][A-Za-z]+)`/g)) found.add(r);
  for (const r of collect(
    M9Contracts,
    /(?:reason`?|VALIDATION_FAILED \()[ :]*`([a-z][A-Za-z]+)`/g,
  )) {
    found.add(r);
  }
  const writers = [
    sources('io/src/dxf'),
    sources('io/src/xlsx'),
    sources('io/src/pdf'),
    sources('io/src/projectJson'),
    readFileSync(join(packages, 'io/src/validate.ts'), 'utf8')
      .match(/bookmarksTooDeep/g)
      ?.join() ?? '',
  ].join('\n');
  for (const r of collect(writers, /(?:fail(?:ed)?(?:<\w+>)?\(|return \[)\s*'([a-z][A-Za-z]+)'/g)) {
    found.add(r);
  }
  found.add('bookmarksTooDeep');
  return found;
}

/** Keine Gründe: Kanalnamen, Dateiendungen und Prüfregeln, die nur als Feldfehler vorkommen. */
const NotReasons = new Set(['dxfImport', 'jsonExport', 'jsonImport']);

describe('Fehlertexte für Import und Export', () => {
  const found = [...reasons()].filter((r) => !NotReasons.has(r));

  it('findet die Gründe aus Contracts und Schreibern', () => {
    expect(found).toEqual(
      expect.arrayContaining([
        'nothingToImport',
        'dxfDwg',
        'jsonMergeConflict',
        'jsonTooLarge',
        'exportBusy',
        'workerFailed',
        'writerFinished',
        'invalidScale',
        'invalidLayerNames',
        'tooManyCells',
        'noSheets',
        'duplicateSheetName',
        'cellTooLong',
        'writeFailed',
        'bookmarksTooDeep',
      ]),
    );
  });

  it.each(['de', 'en'] as const)('%s: jeder Grund ergibt einen eigenen Text', (language) => {
    const i18n = createI18n(language);
    const missing = found.filter((reason) => {
      const text = describeError(
        (key, params) => i18n.t(key, params ?? {}),
        (key) => i18n.exists(key),
        {
          code: 'VALIDATION_FAILED',
          messageKey: 'errors.VALIDATION_FAILED',
          params: { reason, file: 'pages/a.json' },
        },
      );
      return text === i18n.t('errors.VALIDATION_FAILED') || text.includes('{{') || text === reason;
    });
    expect(missing).toEqual([]);
  });

  it('Gründe aus Main und die Zahl der geschriebenen Dateien', () => {
    const i18n = createI18n('de');
    const text = (reason: string, params: Record<string, number> = {}): string =>
      describeError(
        (key, values) => i18n.t(key, values ?? {}),
        (key) => i18n.exists(key),
        { code: 'SAVE_FAILED', messageKey: 'errors.SAVE_FAILED', params: { reason, ...params } },
      );
    for (const reason of [
      'exportExpired',
      'exportType',
      'exportPageCount',
      'exportImage',
      'exportWrite',
      'labelsTooLarge',
      'jsonForeignFolder',
    ]) {
      expect(text(reason), reason).not.toBe(i18n.t('errors.SAVE_FAILED'));
    }
    expect(text('exportWrite', { count: 4 })).toContain('4');
    expect(text('exportWrite')).not.toContain('{{');
  });

  it('jeder Eintrag in ReasonKeys hat einen Text', () => {
    const i18n = createI18n('de');
    expect(Object.values(ReasonKeys).filter((key) => !i18n.exists(key))).toEqual([]);
  });

  it('Vorschau: Probleme, Hinweise, Arten und Abschnitte sind übersetzt', () => {
    const keys = [
      ...DxfImportProblems.map((p) => `exchange.dxf.problems.${p}`),
      ...DxfWarningCodes.map((c) => `exchange.dxf.warnings.${c}`),
      ...LabelProblemCodes.map((c) => `exchange.labels.problems.${c}`),
      ...LabelEntryKinds.map((k) => `exchange.labels.kinds.${k}`),
      ...LabelImportActions.map((a) => `exchange.labels.sections.${a}`),
    ];
    for (const language of ['de', 'en'] as const) {
      const i18n = createI18n(language);
      expect(keys.filter((key) => !i18n.exists(key, { total: 1 }))).toEqual([]);
    }
  });

  it('nennt die Dialogschlüssel für Main unter den Namen des Plans', () => {
    const i18n = createI18n('de');
    const names = [
      'exportFile',
      'exportFolder',
      'xlsx',
      'dxfImport',
      'labelsExport',
      'labelsImport',
      'jsonExport',
      'jsonImport',
    ];
    const keys = [
      ...names.map((n) => `dialog.exchange.${n}.title`),
      ...['title', 'message', 'confirm'].map((n) => `dialog.exchange.overwrite.${n}`),
      ...['pdf', 'dxf', 'svg', 'png', 'xlsx'].map((n) => `dialog.exchange.filters.${n}`),
    ];
    expect(keys.filter((key) => !i18n.exists(key))).toEqual([]);
    expect(i18n.t('dialog.exchange.overwrite.message', { count: 3 })).toContain('3');
  });
});

describe('Texte für AutomationML nach AR APC (M9 T9b)', () => {
  /** Gründe, die nur die Modellprüfung bzw. der Aufbau in core kennt, dazu alle aus dem io-Schreiber. */
  const apcReasons = [
    ...new Set([
      ...collect(
        readFileSync(join(packages, 'io/src/plc/apcWrite.ts'), 'utf8'),
        /(?:failed|new Unrepresentable)\(\s*'([a-zA-Z]+)'/g,
      ),
      'noStation',
      'missingProductCode',
      'unknownReference',
      'invalidController',
      'duplicate',
    ]),
  ];

  it('findet die Gründe des Schreibers', () => {
    expect(apcReasons).toEqual(
      expect.arrayContaining([
        'controllerWithoutSubnet',
        'tagWithoutCpu',
        'duplicateTag',
        'modulesNotGroupedByRack',
        'invalidXmlChar',
        'invalidDateTime',
        'fileTooLarge',
      ]),
    );
  });

  it.each(['de', 'en'] as const)(
    '%s: jeder Hinweis, Problemcode und Grund hat Text',
    (language) => {
      const i18n = createI18n(language);
      const keys = [
        ...PlcApcExportNoticeCodes.map((c) => `plc.apc.notices.${c}`),
        ...PlcApcImportNoticeCodes.map((c) => `plc.apc.notices.${c}`),
        ...PlcApcProblemCodes.map((c) => `plc.import.problems.${c}`),
        ...['aml', 'arApc', 'csv'].flatMap((f) => [
          `plc.export.formats.${f}.name`,
          `plc.export.formats.${f}.hint`,
        ]),
        ...['csv', 'ecadStudio', 'arApc'].map((p) => `plc.import.profiles.${p}`),
      ];
      expect(keys.filter((key) => !i18n.exists(key))).toEqual([]);
      const missing = apcReasons.filter((reason) => {
        const text = describeError(
          (key, params) => i18n.t(key, params ?? {}),
          (key) => i18n.exists(key),
          { code: 'VALIDATION_FAILED', messageKey: 'errors.VALIDATION_FAILED', params: { reason } },
        );
        return text === i18n.t('errors.VALIDATION_FAILED') || text.includes('{{');
      });
      expect(missing).toEqual([]);
      const notice = i18n.t('plc.apc.notices.cpuAssumed', { module: '-A1' });
      expect(notice).toContain('-A1');
      expect(notice).not.toContain('{{');
    },
  );
});

describe('Texte für Stände, Regeldatei und Übersetzungen (M10 T8)', () => {
  const reasons = [
    ...new Set(
      [
        '../../main/worker/stateArchive.ts',
        '../../main/quality/qualityFiles.ts',
        '../../../../../packages/core/src/rules/config/ruleFile.ts',
      ].flatMap((file) =>
        collect(
          readFileSync(join(import.meta.dirname, file), 'utf8'),
          /(?:failed|invalid)\(\s*'([a-zA-Z]+)'/g,
        ),
      ),
    ),
    'stateMissing',
    'stateInUse',
    'stateTooNew',
  ];

  it.each(['de', 'en'] as const)('%s: jeder Grund ergibt einen eigenen Text', (language) => {
    expect(reasons.length).toBeGreaterThanOrEqual(15);
    const i18n = createI18n(language);
    const missing = reasons.filter((reason) => {
      const text = describeError(
        (key, params) => i18n.t(key, params ?? {}),
        (key) => i18n.exists(key),
        {
          code: 'VALIDATION_FAILED',
          messageKey: 'errors.VALIDATION_FAILED',
          params: { reason, name: 'Regel' },
        },
      );
      return text === i18n.t('errors.VALIDATION_FAILED') || text.includes('{{');
    });
    expect(missing).toEqual([]);
  });
});
