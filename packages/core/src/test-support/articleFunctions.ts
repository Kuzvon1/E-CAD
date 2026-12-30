import type { ArticleFunction } from '../contracts/articleFunctions';
import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import { resolvePotentialPaths } from '../rules/connectivityRules';

/**
 * Beispiele für die Felder aus M14 (ADR 0085, 0090), frei erfunden: jede Form von `ArticleFunction` (Kontakt, Wechsler,
 * mehrpolig, ohne Kontaktart, Schaltzeichen, Text) und die Felder `levelFunctions` und `pathContactKinds`.
 */
export const sampleFunctions: readonly ArticleFunction[] = [
  { kind: 'contactorCoil', contactKind: null, circuit: null, poles: [['A1', 'A2']] },
  {
    kind: 'powerContactNO',
    contactKind: 'NO',
    circuit: 'main',
    poles: [
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ],
    symbol: { libraryId: 'ecad.iec60617', key: 'contact.power.no' },
  },
  {
    kind: 'contactNO',
    contactKind: 'NO',
    circuit: 'auxiliary',
    poles: [['13', '14']],
    text: 'Rückmeldung; Übersicht (Ω)',
  },
  { kind: 'contactCO', contactKind: 'CO', circuit: 'auxiliary', poles: [['21', '22', '24']] },
  { kind: 'powerSupply', contactKind: null, circuit: null, poles: [['L', 'N', 'PE', '+', '-']] },
];

/**
 * Trägt die Felder aus M14 in vorhandene Entitäten ein, nach ID: erster Artikel gefüllt, zweiter leere Liste, dritter
 * bleibt ohne Angabe, dann von vorn. Dazu alle mehrstöckigen Klemmentypen (sonst der erste) und alle Symbole mit
 * ausdrücklichen Durchgängen (sonst das erste mit Durchgang, der dann ausdrücklich wird). Ohne Zufall, damit Zufallsprojekte ihre Folge behalten.
 */
export function buildArticleFunctionChanges(state: DocumentState): ChangeSet {
  const changes: EntityChange[] = [];
  const sorted = <T extends { readonly id: string }>(map: ReadonlyMap<string, T>): T[] =>
    [...map.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  sorted(state.articles).forEach((before, i) => {
    if (i % 3 === 2) return;
    const after = { ...before, functions: i % 3 === 0 ? sampleFunctions : [] };
    changes.push({ kind: 'article', id: before.id, before, after });
  });
  const types = sorted(state.terminalTypes);
  const levels = types.filter((t) => t.levelCount > 1);
  for (const before of levels.length > 0 ? levels : types.slice(0, 1)) {
    const levelFunctions = Array.from({ length: before.levelCount }, (_, i) =>
      i === 0 ? ('terminalPE' as const) : before.functionKind,
    );
    changes.push({
      kind: 'terminalType',
      id: before.id,
      before,
      after: { ...before, levelFunctions },
    });
  }
  const withPaths = sorted(state.projectSymbols).filter(
    (s) => resolvePotentialPaths(s.definition).length > 0,
  );
  const explicit = withPaths.filter((s) => s.definition.potentialPaths !== undefined);
  for (const before of explicit.length > 0 ? explicit : withPaths.slice(0, 1)) {
    const potentialPaths = resolvePotentialPaths(before.definition);
    const pathContactKinds = potentialPaths.map((_, i) =>
      i % 2 === 0 ? ('NC' as const) : ('NO' as const),
    );
    changes.push({
      kind: 'projectSymbol',
      id: before.id,
      before,
      after: {
        ...before,
        definition: { ...before.definition, potentialPaths, pathContactKinds },
      },
    });
  }
  return { changes };
}
