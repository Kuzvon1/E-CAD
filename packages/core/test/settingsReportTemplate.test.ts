import { describe, expect, it } from 'vitest';
import {
  DefaultReportSettings,
  normalizeLoadedTemplateReferences,
  type ProjectSettings,
} from '../src/index';
import { buildEmptySnapshot } from '../src/test-support/index';

const base = buildEmptySnapshot().settings;
const missing = '00000000-0000-4000-8000-00000000dead';

describe('reports.templateId ladetolerant (ADR 0010 Nachtrag / 0023)', () => {
  it('fehlende Vorlage → null mit Warnung, Eingabe unverändert', () => {
    const settings: ProjectSettings = {
      ...base,
      reports: { ...DefaultReportSettings, templateId: missing },
    };
    const r = normalizeLoadedTemplateReferences(settings, () => false);
    expect(r.value.reports.templateId).toBeNull();
    expect(r.value.reports.pageFormat).toBe(DefaultReportSettings.pageFormat);
    expect(r.warnings).toEqual(['settings.reports.templateId: unknownReference']);
    expect(settings.reports.templateId).toBe(missing);
  });

  it('vorhandene Vorlage und null bleiben unverändert (gleiches Objekt)', () => {
    const withTemplate: ProjectSettings = {
      ...base,
      reports: { ...DefaultReportSettings, templateId: missing },
    };
    const kept = normalizeLoadedTemplateReferences(withTemplate, (id) => id === missing);
    expect(kept.value).toBe(withTemplate);
    expect(kept.warnings).toEqual([]);
    const none = normalizeLoadedTemplateReferences(base, () => false);
    expect(none.value).toBe(base);
    expect(none.warnings).toEqual([]);
  });
});
