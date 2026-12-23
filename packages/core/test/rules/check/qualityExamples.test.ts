import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, DocumentState, RuleCode } from '../../../src/index';
import { createDocumentState, RuleCodes, RuleDefinitions } from '../../../src/index';
import {
  buildGoldenArticleDocument,
  buildGoldenCabinetDocument,
  buildGoldenCrossReferenceDocument,
  buildGoldenDeviceDocument,
  buildGoldenDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  buildGoldenWiringDocument,
} from '../../../src/test-support/index';
import { CIRCUITS, circuitState } from '../../connectivity/circuitHelpers';
import { check } from './helpers';

/** Gegenprobe (M10 T2-2): Was die neuen Regeln an den Beispielprojekten melden. */

const stateFrom = (snapshot: DocumentSnapshot): DocumentState => {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

const examples: readonly (readonly [string, () => DocumentState])[] = [
  ...CIRCUITS.map((c) => [c.name, () => circuitState(c)] as const),
  ['golden', () => stateFrom(buildGoldenDocument())],
  ['devices', () => stateFrom(buildGoldenDeviceDocument())],
  ['wiring', () => stateFrom(buildGoldenWiringDocument())],
  ['cross-reference', () => stateFrom(buildGoldenCrossReferenceDocument())],
  ['terminal-cable', () => stateFrom(buildGoldenTerminalCableDocument())],
  ['article', () => stateFrom(buildGoldenArticleDocument())],
  ['plc', () => stateFrom(buildGoldenPlcDocument())],
  ['cabinet', () => stateFrom(buildGoldenCabinetDocument())],
];

const newCodes = RuleCodes.slice(RuleCodes.indexOf('device.coilWithoutContacts'));

/** Zählung je neuem Code; `all` schaltet auch die ab Werk ausgeschalteten ein. */
function findings(state: DocumentState, all: boolean): Record<string, number> {
  const enabled = Object.fromEntries(
    newCodes.map((c) => [c, all || RuleDefinitions[c].enabledByDefault]),
  ) as Partial<Record<RuleCode, boolean>>;
  const out: Record<string, number> = {};
  for (const m of check(state, { enabled }).messages) {
    if (!(newCodes as readonly string[]).includes(m.code)) continue;
    const key = `${m.severity} ${m.code}`;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

describe('neue Regeln an den Beispielprojekten', () => {
  it('mit Standardeinstellungen', () => {
    const result = Object.fromEntries(
      examples.map(([name, state]) => [name, findings(state(), false)]),
    );
    for (const counts of Object.values(result)) {
      expect(Object.keys(counts).filter((k) => k.startsWith('error'))).toEqual([]);
    }
    expect(result).toMatchSnapshot();
  });
});
