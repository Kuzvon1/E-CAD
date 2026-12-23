import type {
  DocumentState,
  ErrorParams,
  ProjectSettings,
  RuleCheckOptions,
  RuleCheckReport,
  RuleCode,
  RuleMessage,
  StructureNode,
} from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  runRuleCheck,
} from '../../../src/index';
import { buildEmptySnapshot } from '../../../src/test-support/index';
import type { Scenario } from '../../connectivity/scenario';

export { at, free, pin, Scenario } from '../../connectivity/scenario';

/** Wie `Scenario.state()`, zusätzlich mit Strukturknoten und abweichenden Einstellungen. */
export function stateOf(
  s: Scenario,
  extra: {
    readonly structureNodes?: readonly StructureNode[];
    readonly settings?: (base: ProjectSettings) => ProjectSettings;
  } = {},
): DocumentState {
  if (extra.structureNodes === undefined && extra.settings === undefined) return s.state();
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const base = buildEmptySnapshot({ sessionId: 'rule-check' });
  const r = createDocumentState({
    ...base,
    settings: extra.settings === undefined ? base.settings : extra.settings(base.settings),
    structureNodes: byId(extra.structureNodes ?? []),
    pages: byId(s.pages),
    pageObjects: byId(s.objects),
    devices: byId(s.devices),
    projectSymbols: byId([...s.symbols.values()]),
    potentials: byId(s.potentials),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/**
 * M6: `article.deviceWithoutArticle` meldet bei aktiver Projekteinstellung (Standard: an) jedes Betriebsmittel
 * ohne Artikel; die Schaltungstests (M3–M5) haben keine Artikel. Für sie ist die Regel hier ausgeschaltet, die
 * Artikelregeln haben eigene Tests (article.test.ts). Ausdrückliches `enabled` hat Vorrang.
 */
const withoutArticleRule = { 'article.deviceWithoutArticle': false } as const;

export function check(state: DocumentState, options?: RuleCheckOptions): RuleCheckReport {
  const merged: RuleCheckOptions = {
    ...options,
    enabled: { ...withoutArticleRule, ...options?.enabled },
  };
  const report = runRuleCheck(
    {
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    },
    merged,
  );
  return {
    ...report,
    messages: report.messages.map((m) => ({ ...m, params: plainParams(m.params) })),
  };
}

/** Nur die Meldungen eines Codes (Regel aktiviert, sofern `options.enabled` nichts anderes sagt). */
export function messagesOf(
  state: DocumentState,
  code: RuleCode,
  options: RuleCheckOptions = {},
): readonly RuleMessage[] {
  return check(state, {
    ...options,
    enabled: { [code]: true, ...options.enabled },
  }).messages.filter((m) => m.code === code);
}

/** Kurzform für Snapshots: Schwere, Code, Parameter. */
export const brief = (m: RuleMessage): string =>
  `${m.severity} ${m.code} ${JSON.stringify(plainParams(m.params))}`;

/** Meldungsparameter ohne den Fingerabdruck der Ausnahmen. */
export function plainParams(params: ErrorParams): ErrorParams {
  const { exceptionSeverity: _severity, exceptionFacts: _facts, ...rest } = params;
  return rest;
}
