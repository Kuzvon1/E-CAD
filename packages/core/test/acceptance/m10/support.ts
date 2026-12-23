import { expect } from 'vitest';
import type {
  Command,
  EntityChange,
  EntityId,
  PageObject,
  RuleCheckEvaluation,
  RuleCode,
  RuleMessage,
  RuleSeverity,
} from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  deleteObjects,
  evaluateRules,
} from '../../../src/index';
import type { Plant } from '../../fixtures/m10/rules/plant';
import { buildPlant } from '../../fixtures/m10/rules/plant';

export function evaluate(p: Plant): RuleCheckEvaluation {
  const state = p.state;
  return evaluateRules({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
}

/** `schwere code` je Befund, sortiert. */
export const brief = (messages: readonly RuleMessage[]): string[] =>
  messages.map((m) => `${m.severity} ${m.code}`).sort();

const fingerprint = (m: RuleMessage): string =>
  `${m.severity}|${m.key}|${JSON.stringify(m.params)}`;

export interface CaseSpec {
  readonly code: RuleCode;
  readonly severity: RuleSeverity;
  /** Vorbereitung, die noch zum sauberen Projekt gehört (z. B. eigene Regel, Übersetzungen). */
  readonly prepare?: (p: Plant) => void;
  /** Genau ein fachlicher Eingriff. */
  readonly act: (p: Plant) => void;
  /** Weitere neue Befunde neben dem ersten, einzeln als `schwere code`. */
  readonly followUps?: readonly string[];
}

export interface CaseResult {
  readonly plant: Plant;
  /** Erster neuer Befund des geprüften Codes. */
  readonly message: RuleMessage;
  readonly added: readonly RuleMessage[];
}

/** Prüft Code, Schwere, „ohne Eingriff kein Befund“ und die vollständige Liste neuer Befunde. */
export function runCase(spec: CaseSpec): CaseResult {
  const plant = buildPlant();
  spec.prepare?.(plant);
  const before = evaluate(plant).report.messages;
  expect(brief(before.filter((m) => m.code === spec.code))).toEqual([]);
  const known = new Set(before.map(fingerprint));
  spec.act(plant);
  const added = evaluate(plant).report.messages.filter((m) => !known.has(fingerprint(m)));
  expect(brief(added)).toEqual([`${spec.severity} ${spec.code}`, ...(spec.followUps ?? [])].sort());
  const message = added.find((m) => m.code === spec.code && m.severity === spec.severity);
  if (message === undefined) throw new Error(`kein Befund ${spec.code}`);
  return { plant, message, added };
}

export interface ObjectTarget {
  readonly objectId: EntityId;
  readonly connectionId: string | undefined;
  readonly object: PageObject;
}

/** Erstes Ziel als Seitenobjekt (samt Prüfung, dass die Seite stimmt). */
export function firstObject(r: CaseResult): ObjectTarget {
  const t = r.message.targets[0];
  if (t?.type !== 'object') throw new Error(`erstes Ziel ist ${JSON.stringify(t)}`);
  const object = r.plant.state.pageObjects.get(t.objectId);
  if (object === undefined) throw new Error('Zielobjekt fehlt');
  expect(t.pageId).toBe(object.pageId);
  return { objectId: t.objectId, connectionId: t.connectionId, object };
}

export function potentialOf(p: Plant, object: PageObject): string | undefined {
  return object.kind === 'potentialConnector'
    ? p.state.potentials.get(object.potentialId)?.name
    : undefined;
}

/** IDs der Leitungen an den genannten Objekten. */
export function wiresAt(p: Plant, ...objectIds: readonly EntityId[]): EntityId[] {
  const ids = new Set(objectIds);
  return [...p.state.pageObjects.values()].flatMap((o) =>
    o.kind === 'wire' && [o.from, o.to].some((e) => e.type !== 'free' && ids.has(e.objectId))
      ? [o.id]
      : [],
  );
}

export const remove = (p: Plant, ...ids: readonly EntityId[]): void => {
  p.run(deleteObjects(ids));
};

/** Mehrere Befehle als ein Schritt. */
export function inOneStep(p: Plant, commands: () => readonly Command[]): void {
  const tx = p.editor.beginTransaction('commands.deleteObjects');
  if (!tx.ok) throw new Error(tx.error.detail);
  for (const c of commands()) {
    const r = tx.value.execute(c);
    if (!r.ok) throw new Error(`${c.labelKey}: ${JSON.stringify(r.error)}`);
  }
  const done = tx.value.commit();
  if (!done.ok) throw new Error(done.error.detail);
}

export function add(
  p: Plant,
  kind: EntityChange['kind'],
  after: { readonly id: EntityId } & Record<string, unknown>,
): void {
  p.change({ kind, id: after.id, before: null, after } as unknown as EntityChange);
}
