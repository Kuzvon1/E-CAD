import { describe, expect, it } from 'vitest';
import type { ChangeSet, EntityChange } from '../src/contracts/changes';
import type { DocumentState } from '../src/contracts/commands';
import { DefaultProjectSettings, ProjectSettingsId } from '../src/contracts/document';
import type { ProjectSettings } from '../src/contracts/document';
import { diffSnapshots } from '../src/exchange/diffSnapshots';
import { applyChangeSet, invertChangeSet } from '../src/model/changes';
import { validateChangeSet } from '../src/model/changeValidation';
import { normalizeLoadedSettings } from '../src/model/crossReferenceSettings';
import { createDocumentState, toDocumentSnapshot } from '../src/model/state';
import { validateSettings } from '../src/model/validate';
import { buildQualityChangeSet, sampleQualitySettings } from '../src/test-support/quality';
import { createSequentialIdGenerator } from '../src/test-support/ids';
import { createRng } from '../src/test-support/rng';
import { buildEmptySnapshot } from '../src/test-support/snapshot';

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const empty = must(createDocumentState(buildEmptySnapshot()));
const changes = buildQualityChangeSet(empty, createRng(3), createSequentialIdGenerator('m10'));
const full = must(applyChangeSet(empty, changes));
const snapshot = (s: DocumentState) => toDocumentSnapshot(s, '', 0);

function entity(kind: EntityChange['kind'], index = 0) {
  const found = changes.changes.filter((c) => c.kind === kind)[index];
  if (found === undefined || found.after === null) throw new Error(`fixture: ${kind}`);
  return found.after as unknown as Record<string, unknown> & { id: string };
}

/** Grund der Ablehnung, wenn eine Entität geändert bzw. neu angelegt wird. */
function reason(
  kind: EntityChange['kind'],
  patch: Record<string, unknown>,
  options: { index?: number; create?: boolean } = {},
): unknown {
  const before = entity(kind, options.index ?? 0);
  const after = {
    ...before,
    ...patch,
    ...(options.create === true ? { id: '00000000-0000-4000-8000-0000000000ff' } : {}),
  };
  const cs = {
    changes: [{ kind, id: after.id, before: options.create === true ? null : before, after }],
  } as unknown as ChangeSet;
  const r = validateChangeSet(cs, full);
  return r.ok ? 'ok' : r.error.params?.['reason'];
}

describe('M10: Zustand', () => {
  it('Schnappschuss, Neuaufbau, Undo und diffSnapshots erfassen die neuen Arten', () => {
    const s = snapshot(full);
    expect(s.customRules).toHaveLength(1);
    expect(s.ruleExceptions).toHaveLength(1);
    expect(s.revisions).toHaveLength(2);
    expect(s.translations).toHaveLength(2);
    expect(snapshot(must(createDocumentState(s)))).toEqual(s);
    expect(snapshot(must(applyChangeSet(full, invertChangeSet(changes))))).toEqual(snapshot(empty));
    const diff = must(diffSnapshots(snapshot(empty), s));
    expect(snapshot(must(applyChangeSet(empty, diff)))).toEqual(s);
    expect(diff.changes).toHaveLength(changes.changes.length);
  });

  it('getRevisionIds nach sortIndex, findTranslation: Textart vor all', () => {
    expect(full.getRevisionIds().map((id) => full.revisions.get(id)?.label)).toEqual(['A', 'B']);
    expect(empty.getRevisionIds()).toEqual([]);
    const general = entity('translation', 0) as unknown as { source: string };
    expect(full.findTranslation('page', general.source)?.scope).toBe('all');
    expect(full.findTranslation('device', 'Ein')?.scope).toBe('device');
    expect(full.findTranslation('page', 'Ein')).toBeUndefined();
    expect(full.findTranslation('all', 'unbekannt')).toBeUndefined();
  });
});

describe('M10: Prüfung der Entitäten', () => {
  it.each<[EntityChange['kind'], Record<string, unknown>, string]>([
    ['customRule', { conditions: [] }, 'tooShort'],
    ['customRule', { object: 'toString' }, 'invalidEnum'],
    [
      'customRule',
      { conditions: [{ field: 'toString', propertyKey: '', operator: 'equals', value: '' }] },
      'unknownRuleField',
    ],
    [
      'customRule',
      {
        conditions: [{ field: 'articleCount', propertyKey: '', operator: 'contains', value: '1' }],
      },
      'invalidEnum',
    ],
    [
      'customRule',
      {
        conditions: [{ field: 'articleCount', propertyKey: '', operator: 'equals', value: '1,5' }],
      },
      'invalidNumber',
    ],
    [
      'customRule',
      { conditions: [{ field: 'property', propertyKey: '', operator: 'isEmpty', value: '' }] },
      'invalidPropertyKey',
    ],
    ['customRule', { message: ' ' }, 'tooShort'],
    ['ruleException', { reason: '  ' }, 'tooShort'],
    ['ruleException', { createdOn: '23.12.2026' }, 'invalidDate'],
    ['ruleException', { code: 'future.rule' }, 'ok'],
    ['revision', { label: 'zu lang!!' }, 'tooLong'],
    ['revision', { description: 'x' }, 'revisionImmutable'],
    ['translation', { texts: {} }, 'tooShort'],
    ['translation', { texts: { english: 'x' } }, 'invalidLanguage'],
    ['translation', { texts: { en: '' } }, 'tooShort'],
    ['translation', { scope: 'wire' }, 'invalidEnum'],
  ])('%s %j -> %s', (kind, patch, expected) => {
    expect(reason(kind, patch)).toBe(expected);
  });

  it('Eindeutigkeit je Art', () => {
    const create = { create: true };
    expect(reason('customRule', {}, create)).toBe('duplicateRuleName');
    expect(reason('ruleException', {}, create)).toBe('duplicateException');
    expect(reason('revision', {}, create)).toBe('duplicateRevisionLabel');
    expect(reason('revision', { label: 'C' }, create)).toBe('duplicateSortIndex');
    expect(reason('translation', {}, create)).toBe('duplicateTranslation');
    expect(reason('translation', { scope: 'page' }, create)).toBe('ok');
  });

  it('höchstens eine nicht freigegebene Revision, und zwar die letzte', () => {
    const open = { status: 'open', stateChecksum: null, label: 'C' };
    expect(reason('revision', { ...open, sortIndex: 2 }, { create: true })).toBe(
      'openRevisionNotLast',
    );
    expect(reason('revision', { sortIndex: 5 })).toBe('revisionImmutable');
    expect(reason('revision', { status: 'released' }, { index: 1 })).toBe('checksumStatusMismatch');
    expect(
      reason('revision', { status: 'released', stateChecksum: 'a'.repeat(64) }, { index: 1 }),
    ).toBe('ok');
    // Undo der Freigabe bleibt möglich.
    expect(reason('revision', { status: 'open', stateChecksum: null })).toBe('openRevisionNotLast');
  });
});

describe('M10: Einstellungen', () => {
  const withSettings = (patch: Partial<Record<keyof ProjectSettings, unknown>>) => {
    const r = validateSettings({ ...DefaultProjectSettings, ...patch });
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };

  it('strenge Prüfung', () => {
    expect(withSettings(sampleQualitySettings)).toBe('ok');
    const rules = (r: unknown) => ({ ruleCheck: { rules: r, minTextHeight: 250 } });
    expect(withSettings(rules({ 'no.rule': { enabled: true } }))).toBe('unknownRuleCode');
    expect(withSettings(rules({ 'connection.open': {} }))).toBe('emptyRuleSetting');
    expect(withSettings(rules({ 'connection.open': { x: 1 } }))).toBe('unknownField');
    expect(withSettings({ ruleCheck: { rules: {}, minTextHeight: 49 } })).toBe('outOfRange');
    expect(withSettings({ languages: { source: 'de', targets: ['de'] } })).toBe(
      'duplicateLanguage',
    );
    expect(withSettings({ revisions: undefined })).toBe('missingField');
  });

  it('Änderung der Einstellungen wird geprüft', () => {
    const r = applyChangeSet(empty, {
      changes: [
        {
          kind: 'settings',
          id: ProjectSettingsId,
          before: empty.settings,
          after: { ...empty.settings, languages: { source: 'x', targets: [] } },
        },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it('gültige Werte bleiben beim Laden unverändert, ohne Warnung', () => {
    const raw = { ...DefaultProjectSettings, ...sampleQualitySettings };
    const loaded = normalizeLoadedSettings(raw);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.value).toBe(raw);
  });

  it('fehlende Gruppen bekommen den Standard, unbekannte Codes entfallen mit Warnung', () => {
    const { ruleCheck, revisions, languages, ...rest } = DefaultProjectSettings;
    expect([ruleCheck, revisions, languages]).not.toContain(undefined);
    expect(normalizeLoadedSettings(rest).value).toEqual(DefaultProjectSettings);
    const loaded = normalizeLoadedSettings({
      ...DefaultProjectSettings,
      ruleCheck: { rules: { 'no.rule': { enabled: false } }, minTextHeight: 250 },
    });
    expect(loaded.value.ruleCheck.rules).toEqual({});
    expect(loaded.warnings).toEqual(['settings.ruleCheck.rules.no.rule: unknownRuleCode']);
  });
});
