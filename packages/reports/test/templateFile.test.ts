import { describe, expect, it } from 'vitest';
import {
  ReportTemplateFileFormat,
  ReportTemplateFileVersion,
  ReportTemplateLimits,
  type AnyReportKind,
  type ReportTemplateFile,
} from '@ecad/core';
import {
  getBuiltinReportTemplate,
  ReportTemplateCapabilities,
  validateReportTemplateFile,
} from '../src/index';

const kinds = Object.keys(ReportTemplateCapabilities) as AnyReportKind[];

function fileOf(kind: AnyReportKind, patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: ReportTemplateFileFormat,
    version: ReportTemplateFileVersion,
    name: 'Meine Vorlage',
    description: 'Test',
    template: { ...getBuiltinReportTemplate(kind, 'de'), ...patch },
  };
}

const reason = (payload: unknown): string | undefined => {
  const r = validateReportTemplateFile(payload);
  return r.ok
    ? undefined
    : `${r.error.code}:${String(r.error.params?.['reason'])}:${String(r.error.params?.['field'])}`;
};

describe('validateReportTemplateFile (ADR 0036/0023)', () => {
  it('Roundtrip: Standardvorlagen aller Arten über JSON, ohne Warnungen', () => {
    for (const kind of kinds) {
      const original = fileOf(kind);
      const r = validateReportTemplateFile(JSON.parse(JSON.stringify(original)));
      expect(r.ok, kind).toBe(true);
      if (!r.ok) continue;
      expect(r.value.warnings, kind).toEqual([]);
      expect(r.value.file).toEqual(original as unknown as ReportTemplateFile);
    }
  });

  it('Format und Version streng', () => {
    expect(reason({ ...fileOf('cablePlan'), format: 'other' })).toBe(
      'INVALID_TEMPLATE_FILE:invalidFormat:file.format',
    );
    expect(reason({ ...fileOf('cablePlan'), version: 2 })).toBe(
      'INVALID_TEMPLATE_FILE:unsupportedVersion:file.version',
    );
    expect(reason({ ...fileOf('cablePlan'), version: '1' })).toContain('invalidVersion');
    expect(reason(null)).toContain('notAnObject');
    expect(reason([])).toContain('notAnObject');
    expect(reason('x')).toContain('notAnObject');
  });

  it('Name nach Muster und Grenzen', () => {
    expect(reason({ ...fileOf('cablePlan'), name: ' x' })).toContain('invalidName');
    expect(reason({ ...fileOf('cablePlan'), name: '' })).toContain('invalidName');
    expect(reason({ ...fileOf('cablePlan'), name: 'a'.repeat(65) })).toContain('invalidName');
    expect(reason({ ...fileOf('cablePlan'), name: 5 })).toContain('notAString');
    expect(
      reason({
        ...fileOf('cablePlan'),
        description: 'x'.repeat(ReportTemplateLimits.descriptionMaxLength + 1),
      }),
    ).toContain('tooLong');
  });

  it('unbekannte Felder werden entfernt und gemeldet', () => {
    const payload: Record<string, unknown> = { ...fileOf('cablePlan'), extra: 1 };
    (payload['template'] as Record<string, unknown>)['future'] = true;
    const r = validateReportTemplateFile(payload);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.warnings).toEqual([
      'Unbekanntes Feld „file.extra“ entfernt.',
      'Unbekanntes Feld „template.future“ entfernt.',
    ]);
    expect(Object.keys(r.value.file)).not.toContain('extra');
  });

  it('unbekannte Spalten-, Sortier-, Filter-, Gruppen- und Summenschlüssel: entfernt mit Warnung', () => {
    const r = validateReportTemplateFile(
      fileOf('billOfMaterials', {
        columns: [
          { key: 'position', visible: true, width: null, header: '' },
          { key: 'nope', visible: true, width: null, header: '' },
          { key: 'position', visible: false, width: null, header: '' },
          { key: 'quantity', visible: true, width: 2000, header: 'Anz.' },
        ],
        sort: [
          { column: 'devices', direction: 'asc' },
          { column: 'quantity', direction: 'desc' },
        ],
        groupBy: 'quantity',
        filters: [
          { column: 'zzz', operator: 'equals', value: 'x' },
          { column: 'manufacturer', operator: 'isEmpty', value: 'ignoriert' },
        ],
        sums: ['unitPrice', 'totalPrice', 'totalPrice'],
        options: { includeAccessories: false, bad: { a: 1 }, n: 3 },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.value.file.template;
    expect(t.columns.map((c) => c.key)).toEqual(['position', 'quantity']);
    expect(t.columns[1]).toEqual({ key: 'quantity', visible: true, width: 2000, header: 'Anz.' });
    expect(t.sort).toEqual([{ column: 'quantity', direction: 'desc' }]);
    expect(t.groupBy).toBeNull();
    expect(t.filters).toEqual([{ column: 'manufacturer', operator: 'isEmpty', value: '' }]);
    expect(t.sums).toEqual(['totalPrice']);
    expect(t.options).toEqual({ includeAccessories: false, n: 3 });
    expect(r.value.warnings).toHaveLength(7);
    expect(r.value.warnings.join('\n')).toContain('Unbekannte Spalte „nope“');
  });

  it('Strukturfehler → INVALID_TEMPLATE_FILE mit Grund und Feld', () => {
    expect(reason(fileOf('cablePlan', { reportKind: 'unknown' }))).toBe(
      'INVALID_TEMPLATE_FILE:unknownReportKind:template.reportKind',
    );
    expect(reason(fileOf('cablePlan', { columns: 'x' }))).toContain('notAnArray');
    expect(reason(fileOf('cablePlan', { columns: [{ key: 'cable', visible: 'yes' }] }))).toContain(
      'notABoolean',
    );
    expect(
      reason(
        fileOf('cablePlan', { columns: [{ key: 'cable', visible: true, width: 0, header: '' }] }),
      ),
    ).toContain('invalidWidth');
    expect(
      reason(
        fileOf('cablePlan', {
          columns: [{ key: 'cable', visible: false, width: null, header: '' }],
        }),
      ),
    ).toContain('noVisibleColumns');
    expect(reason(fileOf('cablePlan', { sort: [{ column: 'cable', direction: 'up' }] }))).toContain(
      'invalidDirection',
    );
    expect(
      reason(fileOf('cablePlan', { filters: [{ column: 'cable', operator: 'like', value: '' }] })),
    ).toContain('invalidOperator');
    expect(reason(fileOf('cablePlan', { newPagePerGroup: 'ja' }))).toContain('notABoolean');
  });

  it('Grenzen: Spalten, Sortierschlüssel, Filter, Wertlängen', () => {
    const many = (n: number, f: (i: number) => unknown): unknown[] =>
      Array.from({ length: n }, (_, i) => f(i));
    expect(
      reason(
        fileOf('cablePlan', {
          columns: many(ReportTemplateLimits.maxColumns + 1, () => ({
            key: 'cable',
            visible: true,
            width: null,
            header: '',
          })),
        }),
      ),
    ).toContain('tooMany');
    expect(
      reason(
        fileOf('cablePlan', {
          sort: many(ReportTemplateLimits.maxSortKeys + 1, () => ({
            column: 'cable',
            direction: 'asc',
          })),
        }),
      ),
    ).toContain('tooMany');
    expect(
      reason(
        fileOf('cablePlan', {
          filters: many(ReportTemplateLimits.maxFilters + 1, () => ({
            column: 'cable',
            operator: 'isEmpty',
            value: '',
          })),
        }),
      ),
    ).toContain('tooMany');
    expect(
      reason(
        fileOf('cablePlan', {
          filters: [{ column: 'cable', operator: 'equals', value: 'x'.repeat(201) }],
        }),
      ),
    ).toContain('tooLong');
    expect(
      reason(
        fileOf('cablePlan', {
          columns: [{ key: 'cable', visible: true, width: null, header: 'h'.repeat(101) }],
        }),
      ),
    ).toContain('tooLong');
  });

  it('Deckblatt: Quellen geprüft, ungültige Felder entfernt, fehlendes Layout ersetzt', () => {
    const ok = validateReportTemplateFile(
      fileOf('coverSheet', {
        coverSheet: {
          topPermille: 300,
          fields: [
            { source: 'project.name', label: '', emphasis: 'title' },
            { source: 'project.property.customer', label: 'Kunde', emphasis: 'normal' },
            { source: 'system.password', label: 'x', emphasis: 'normal' },
            { source: 'project.property.', label: 'x', emphasis: 'normal' },
          ],
        },
      }),
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.file.template.coverSheet?.fields).toHaveLength(2);
      expect(ok.value.warnings).toHaveLength(2);
    }
    const missing = validateReportTemplateFile(fileOf('coverSheet', { coverSheet: null }));
    expect(missing.ok && missing.value.file.template.coverSheet?.fields.length).toBeGreaterThan(0);
    expect(
      reason(fileOf('coverSheet', { coverSheet: { topPermille: 5000, fields: [] } })),
    ).toContain('invalidPosition');
    expect(
      reason(
        fileOf('coverSheet', {
          coverSheet: {
            topPermille: 1,
            fields: [{ source: 'project.name', label: '', emphasis: 'huge' }],
          },
        }),
      ),
    ).toContain('invalidEmphasis');
    const stray = validateReportTemplateFile(
      fileOf('cablePlan', { coverSheet: { topPermille: 1, fields: [] } }),
    );
    expect(stray.ok && stray.value.file.template.coverSheet).toBeNull();
  });

  it('Prototyp-Schlüssel in options erzeugen keinen Prototypen-Eingriff', () => {
    const raw: unknown = JSON.parse(
      '{"format":"ecad-studio.report-template","version":1,"name":"P","description":"","template":' +
        JSON.stringify(getBuiltinReportTemplate('cablePlan', 'de')).replace(
          '"options":{}',
          '"options":{"__proto__":{"x":1},"a":1}',
        ) +
        '}',
    );
    const r = validateReportTemplateFile(raw);
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
    if (r.ok) expect(r.value.file.template.options).toEqual({ a: 1 });
  });
});
