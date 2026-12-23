import { describe, expect, it } from 'vitest';
import { checkEditAllowed } from '../src/access';
import {
  addRuleExceptions,
  createCustomRule,
  deleteCustomRules,
  deleteRuleExceptions,
  deleteTranslations,
  importRuleFile,
  setTranslations,
  updateCustomRule,
} from '../src/commands/quality';
import { setProjectProperty } from '../src/commands/project';
import type { ChangeSet } from '../src/contracts/changes';
import type { Command, DocumentState } from '../src/contracts/commands';
import type { Revision, RevisionStatus } from '../src/contracts/revision';
import { RuleFileFormat, type CustomRule, type RuleException } from '../src/contracts/ruleConfig';
import { applyChangeSet, invertChangeSet } from '../src/model/changes';
import { createDocumentState, toDocumentSnapshot } from '../src/model/state';
import { createSequentialIdGenerator } from '../src/test-support/ids';
import { buildEmptySnapshot } from '../src/test-support/snapshot';

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const generateId = createSequentialIdGenerator('m10-cmd');
const empty = must(createDocumentState(buildEmptySnapshot()));
const prepare = (state: DocumentState, command: Command): ChangeSet =>
  must(command.prepare({ state, generateId }));
const run = (state: DocumentState, command: Command): DocumentState =>
  must(applyChangeSet(state, prepare(state, command)));
const reason = (state: DocumentState, command: Command): unknown => {
  const prepared = command.prepare({ state, generateId });
  if (!prepared.ok) return prepared.error.params?.['reason'];
  const applied = applyChangeSet(state, prepared.value);
  return applied.ok ? 'ok' : applied.error.params?.['reason'];
};
const snap = (s: DocumentState) => toDocumentSnapshot(s, '', 0);

const rule: Omit<CustomRule, 'id'> = {
  name: 'Motor ohne Funktionstext',
  enabled: true,
  severity: 'error',
  object: 'device',
  combine: 'all',
  conditions: [{ field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' }],
  message: '{designation}: Funktionstext fehlt',
};
const exception: Omit<RuleException, 'id'> = {
  key: 'connection.open|x',
  code: 'connection.open',
  params: '{}',
  reason: 'Reserve',
  author: '',
  createdOn: '2026-12-23',
};

describe('Befehle: eigene Regeln und Ausnahmen', () => {
  it('anlegen, ändern, löschen; jede Änderung lässt sich zurücknehmen', () => {
    const created = run(empty, createCustomRule(rule));
    const [stored] = [...created.customRules.values()];
    if (stored === undefined) throw new Error('rule');
    expect(stored).toMatchObject(rule);
    const update = prepare(created, updateCustomRule(stored.id, { severity: 'info' }));
    const updated = must(applyChangeSet(created, update));
    expect(updated.customRules.get(stored.id)?.severity).toBe('info');
    expect(snap(must(applyChangeSet(updated, invertChangeSet(update))))).toEqual(snap(created));
    expect(prepare(created, updateCustomRule(stored.id, {})).changes).toEqual([]);
    expect(run(updated, deleteCustomRules([stored.id])).customRules.size).toBe(0);
  });

  it('Fehler: doppelter Name, ungültige Regel, unbekannter Platzhalter, unbekannte ID', () => {
    const created = run(empty, createCustomRule(rule));
    expect(reason(created, createCustomRule(rule))).toBe('duplicateRuleName');
    expect(reason(empty, createCustomRule({ ...rule, conditions: [] }))).toBe('conditions');
    expect(reason(empty, createCustomRule({ ...rule, message: '{nope}' }))).toBe('placeholder');
    expect(reason(empty, updateCustomRule('x', {}))).toBe('unknownCustomRule');
    expect(reason(empty, deleteCustomRules(['x']))).toBe('unknownCustomRule');
    expect(reason(empty, deleteRuleExceptions(['x']))).toBe('unknownRuleException');
  });

  it('Ausnahme je Befund nur einmal: eine zweite ersetzt die erste', () => {
    const first = run(empty, addRuleExceptions([exception]));
    const second = run(first, addRuleExceptions([{ ...exception, params: '{"a":1}' }]));
    expect([...second.ruleExceptions.keys()]).toEqual([...first.ruleExceptions.keys()]);
    expect([...second.ruleExceptions.values()][0]?.params).toBe('{"a":1}');
    expect(
      prepare(second, addRuleExceptions([{ ...exception, params: '{"a":1}' }])).changes,
    ).toEqual([]);
    const ids = [...second.ruleExceptions.keys()];
    expect(run(second, deleteRuleExceptions(ids)).ruleExceptions.size).toBe(0);
  });

  it('Regeldatei: Einstellungen ersetzen, gleichnamige Regel ersetzen, nichts löschen', () => {
    let state = run(empty, createCustomRule(rule));
    state = run(state, createCustomRule({ ...rule, name: 'bleibt' }));
    const before = new Map([...state.customRules.values()].map((r) => [r.name, r.id]));
    const command = importRuleFile({
      format: RuleFileFormat.id,
      formatVersion: RuleFileFormat.version,
      settings: { rules: { 'connection.open': { enabled: false } }, minTextHeight: 300 },
      customRules: [
        { ...rule, severity: 'warning' },
        { ...rule, name: 'neu' },
      ],
    });
    const changes = prepare(state, command);
    const next = must(applyChangeSet(state, changes));
    expect(next.settings.ruleCheck.minTextHeight).toBe(300);
    const rules = new Map([...next.customRules.values()].map((r) => [r.name, r]));
    expect([...rules.keys()].sort()).toEqual(['Motor ohne Funktionstext', 'bleibt', 'neu']);
    expect(rules.get(rule.name)).toMatchObject({ id: before.get(rule.name), severity: 'warning' });
    expect(snap(must(applyChangeSet(next, invertChangeSet(changes))))).toEqual(snap(state));
    expect(prepare(next, command).changes).toEqual([]);
  });
});

describe('Befehle: Wörterbuch', () => {
  const entry = (text: string, language = 'en', scope: 'all' | 'device' = 'all') => ({
    scope,
    source: 'Ein',
    language,
    text,
  });

  it('anlegen, ergänzen, Sprache entfernen, leeren Eintrag löschen; Textart getrennt von all', () => {
    const one = run(empty, setTranslations([entry('On'), entry('Marche', 'fr')]));
    expect([...one.translations.values()][0]?.texts).toEqual({ en: 'On', fr: 'Marche' });
    const two = run(one, setTranslations([entry('Start', 'en', 'device')]));
    expect(two.translations.size).toBe(2);
    expect(two.findTranslation('all', 'Ein')?.texts['en']).toBe('On');
    const three = run(two, setTranslations([entry(''), entry('', 'fr')]));
    expect([...three.translations.values()].map((t) => t.scope)).toEqual(['device']);
    expect(prepare(empty, setTranslations([entry('')])).changes).toEqual([]);
    const ids = [...three.translations.keys()];
    expect(run(three, deleteTranslations(ids)).translations.size).toBe(0);
    expect(reason(empty, deleteTranslations(['x']))).toBe('unknownTranslation');
    expect(reason(empty, setTranslations([entry('x', 'english')]))).toBe('invalidLanguage');
  });
});

describe('checkEditAllowed (Abnahme 7)', () => {
  const revision = (status: RevisionStatus, sortIndex = 0): Revision => ({
    id: `00000000-0000-4000-8000-00000000000${String(sortIndex + 1)}`,
    label: String(sortIndex + 1),
    sortIndex,
    status,
    description: '',
    createdBy: '',
    createdOn: '',
    checkedBy: '',
    checkedOn: '',
    releasedBy: '',
    releasedOn: '',
    pages: [],
    stateChecksum: status === 'released' ? 'a'.repeat(64) : null,
  });
  const withRevisions = (...list: Revision[]): DocumentState =>
    must(createDocumentState({ ...buildEmptySnapshot(), revisions: list }));
  const edit = prepare(empty, setProjectProperty('customer', 'x'));
  const exempt = prepare(empty, addRuleExceptions([exception]));
  const verdict = (state: DocumentState, cs: ChangeSet): unknown => {
    const r = checkEditAllowed(state, cs);
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };

  it.each<[string, DocumentState, string]>([
    ['ohne Revision', empty, 'ok'],
    ['offen', withRevisions(revision('open')), 'ok'],
    ['offen nach freigegeben', withRevisions(revision('released'), revision('open', 1)), 'ok'],
    ['geprüft', withRevisions(revision('checked')), 'revisionChecked'],
    ['freigegeben', withRevisions(revision('released')), 'revisionReleased'],
  ])('%s', (_name, state, expected) => {
    expect(verdict(state, edit)).toBe(expected);
    expect(verdict(state, { changes: [] })).toBe('ok');
    // Ausnahmen und Revisionen selbst bleiben immer änderbar, gemischt mit anderem nicht.
    expect(verdict(state, exempt)).toBe('ok');
    expect(verdict(state, { changes: [...exempt.changes, ...edit.changes] })).toBe(expected);
  });

  it('gilt auch für das Undo-ChangeSet; das Zurücknehmen der Freigabe bleibt möglich', () => {
    const open = withRevisions(revision('open'));
    const change = prepare(open, setProjectProperty('customer', 'x'));
    const edited = must(applyChangeSet(open, change));
    const before = edited.revisions.get(revision('open').id);
    if (before === undefined) throw new Error('revision');
    const release: ChangeSet = {
      changes: [{ kind: 'revision', id: before.id, before, after: revision('released') }],
    };
    const released = must(applyChangeSet(edited, release));
    expect(verdict(released, invertChangeSet(change))).toBe('revisionReleased');
    expect(verdict(released, invertChangeSet(release))).toBe('ok');
  });
});
