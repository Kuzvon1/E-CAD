import { describe, expect, it } from 'vitest';
import type { ReportDefinition } from '@ecad/core';
import { createDocumentEditor, deleteModule, toDocumentSnapshot } from '@ecad/core';
import { buildGoldenPlc, createSequentialIdGenerator } from '@ecad/core/test-support';
import { defId, pageSetOf, withDefinitions } from './articles';
import { stateOf } from './foerderband';

/** M7 T9: offene SPS-Berichte, deren Baugruppen oder Teilnehmer gelöscht werden. */

const { snapshot, ids } = buildGoldenPlc();

const definition = (
  reportKind: ReportDefinition['reportKind'],
  n: number,
  filter: ReportDefinition['filter'] = {},
): ReportDefinition => ({
  id: defId(n),
  reportKind,
  section: 'back',
  sortIndex: n,
  title: '',
  templateId: null,
  filter,
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
});

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('Baugruppe löschen bei offenem Bericht', () => {
  it('Seitensatz rechnet neu, auch mit Filter auf das gelöschte Gerät; Undo stellt ihn wieder her', () => {
    const start = stateOf(snapshot);
    const a5 = start.plcModules.get(ids.modules['A5'] ?? '');
    if (a5 === undefined) throw new Error('A5 fehlt');
    const definitions = [
      definition('plcAssignmentList', 1),
      definition('plcAddressOverview', 2),
      definition('busNodeList', 3),
      definition('plcAssignmentList', 4, { deviceIds: [a5.deviceId] }),
    ];
    const withReports = withDefinitions(snapshot, definitions);
    const editor = createDocumentEditor(stateOf(withReports), {
      generateId: createSequentialIdGenerator('rep'),
      now: () => 0,
      undoLimit: 5,
    });
    const first = pageSetOf(withReports);
    const pages = (s: ReturnType<typeof pageSetOf>) =>
      [1, 2, 3, 4].map((n) => s.set.pages.get(defId(n))?.length ?? 0);
    expect(pages(first).slice(0, 3)).toEqual([4, 1, 1]);
    const text = (s: ReturnType<typeof pageSetOf>, n: number) =>
      JSON.stringify(s.set.pages.get(defId(n)) ?? []);
    expect(text(first, 2)).toContain('-A5');

    const changes = must(editor.execute(deleteModule(a5.id, { keepDevice: false }))).changes;
    const after = pageSetOf(toDocumentSnapshot(editor.getState(), 'x', 1), {
      set: first.set,
      changedKinds: new Set(changes.map((c) => c.kind)),
    });
    expect([...after.set.reused]).toEqual([]);
    expect(pages(after).slice(0, 3)).toEqual([3, 1, 1]);
    for (const n of [1, 2, 3, 4]) expect(text(after, n)).not.toContain('-A5');

    must(editor.undo());
    const restored = pageSetOf(toDocumentSnapshot(editor.getState(), 'x', 2));
    for (const n of [1, 2, 3, 4]) expect(text(restored, n)).toBe(text(first, n));
  });
});
